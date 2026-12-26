use chrono::{Local, NaiveDate, Timelike};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
#[cfg(desktop)]
use tauri::Manager;
use tauri::{AppHandle, Emitter};

// Local minutes since midnight, in start/end pairs.
fn default_daily_times() -> [u16; 4] {
    [540, 720, 840, 1080]
}

fn default_true() -> bool {
    true
}

fn default_auto_start_delay() -> u32 {
    10
}

fn default_periodic_interval() -> u32 {
    60
}

fn default_long_break_duration() -> u32 {
    900
}

fn default_overlay_mode() -> String {
    "fullscreen".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PomodoroFlowConfig {
    #[serde(default)]
    pub daily_enabled: bool,
    #[serde(default = "default_daily_times")]
    pub daily_times: [u16; 4],
    #[serde(default = "default_true")]
    pub fullscreen_overlay: bool,
    #[serde(default)] // Absent mode must fall back to the legacy fullscreen flag.
    pub overlay_mode: String, // "fullscreen" | "mini" | "off"
    #[serde(default)]
    pub muted: bool,
    #[serde(default = "default_true")]
    pub keep_overlay_during_break: bool,
    #[serde(default = "default_true")]
    pub auto_start_work: bool,
    #[serde(default = "default_auto_start_delay")]
    pub auto_start_work_delay: u32,
    #[serde(default = "default_true")]
    pub periodic_reminder_enabled: bool,
    #[serde(default = "default_periodic_interval")]
    pub periodic_reminder_interval: u32,
    #[serde(default = "default_true")]
    pub tray_countdown: bool,
    #[serde(default = "default_true")]
    pub long_break_enabled: bool,
    #[serde(default = "default_long_break_duration")]
    pub long_break_duration: u32,
}

impl Default for PomodoroFlowConfig {
    fn default() -> Self {
        Self {
            daily_enabled: false,
            daily_times: default_daily_times(),
            fullscreen_overlay: true,
            overlay_mode: default_overlay_mode(),
            muted: false,
            keep_overlay_during_break: true,
            auto_start_work: true,
            auto_start_work_delay: 10,
            periodic_reminder_enabled: true,
            periodic_reminder_interval: 60,
            tray_countdown: true,
            long_break_enabled: true,
            long_break_duration: 900,
        }
    }
}

impl PomodoroFlowConfig {
    fn daily_period(&self, minute: u16) -> Option<usize> {
        if !self.daily_enabled {
            return None;
        }
        self.daily_times
            .as_chunks::<2>()
            .0
            .iter()
            .position(|pair| (pair[0]..pair[1]).contains(&minute))
    }

    fn sanitized(mut self) -> Self {
        let [a, b, c, d] = self.daily_times;
        if !(a < b && b <= c && c < d && d < 1440) {
            self.daily_enabled = false;
            self.daily_times = default_daily_times();
        }
        self.overlay_mode = match self.overlay_mode.as_str() {
            "fullscreen" | "mini" | "off" => self.overlay_mode,
            _ => {
                if self.fullscreen_overlay {
                    "fullscreen".to_string()
                } else {
                    "off".to_string()
                }
            }
        };
        self.fullscreen_overlay = self.overlay_mode != "off";
        self.auto_start_work_delay = self.auto_start_work_delay.clamp(3, 120);
        self.periodic_reminder_interval = self.periodic_reminder_interval.clamp(15, 600);
        self.long_break_duration = self.long_break_duration.clamp(300, 3600);
        self
    }

    fn overlay_enabled(&self) -> bool {
        self.overlay_mode != "off"
    }

    fn is_mini_overlay(&self) -> bool {
        self.overlay_mode == "mini"
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PomodoroState {
    #[serde(skip)]
    period: Option<(NaiveDate, usize)>,
    #[serde(skip)]
    scheduled: bool,
    pub is_running: bool,
    pub is_break: bool,
    pub is_long_break: bool,
    pub remaining_seconds: u32,
    pub work_duration: u32,  // default 1500 (25 min)
    pub break_duration: u32, // default 300 (5 min)
    pub completed_count: u32,
    pub pending_transition: Option<String>, // None | "work-end" | "break-end"
    pub auto_start_countdown: Option<u32>,
    pub waiting_seconds: u32,
}

static POMODORO: std::sync::LazyLock<Mutex<PomodoroState>> = std::sync::LazyLock::new(|| {
    Mutex::new(PomodoroState {
        period: None,
        scheduled: false,
        is_running: false,
        is_break: false,
        is_long_break: false,
        remaining_seconds: 1500,
        work_duration: 1500,
        break_duration: 300,
        completed_count: 0,
        pending_transition: None,
        auto_start_countdown: None,
        waiting_seconds: 0,
    })
});

static FLOW_CONFIG: std::sync::LazyLock<Mutex<PomodoroFlowConfig>> =
    std::sync::LazyLock::new(|| Mutex::new(PomodoroFlowConfig::default()));

static TIMER_TASK: std::sync::LazyLock<Mutex<Option<tauri::async_runtime::JoinHandle<()>>>> =
    std::sync::LazyLock::new(|| Mutex::new(None));

const POMODORO_STATE_CHANGED_EVENT: &str = "pomodoro-state-changed";
const POMODORO_CONFIG_CHANGED_EVENT: &str = "pomodoro-config-changed";
const POMODORO_OVERLAY_MODE_EVENT: &str = "pomodoro-overlay-mode";
const POMODORO_OVERLAY_LABEL: &str = "pomodoro-overlay";
const MAX_PERIODIC_REMINDERS: u32 = 10;
#[cfg(desktop)]
const MINI_OVERLAY_WIDTH: f64 = 368.0;
#[cfg(desktop)]
const MINI_OVERLAY_HEIGHT: f64 = 220.0;
#[cfg(desktop)]
const MINI_OVERLAY_MARGIN_RIGHT: f64 = 24.0;
#[cfg(desktop)]
const MINI_OVERLAY_MARGIN_TOP: f64 = 48.0;

fn current_config() -> PomodoroFlowConfig {
    FLOW_CONFIG.lock().map(|g| g.clone()).unwrap_or_default()
}

fn format_mm_ss(seconds: u32) -> String {
    format!("{:02}:{:02}", seconds / 60, seconds % 60)
}

fn compute_tray_title(state: &PomodoroState, config: &PomodoroFlowConfig) -> String {
    if !config.tray_countdown {
        return String::new();
    }
    if let Some(ref pending) = state.pending_transition {
        if pending == "work-end" {
            return if state.waiting_seconds >= 60 {
                format!(" 休息 +{}", format_mm_ss(state.waiting_seconds))
            } else {
                " 该休息了".to_string()
            };
        }
        if pending == "break-end" {
            if let Some(sec) = state.auto_start_countdown {
                return format!(" 专注 {}s", sec);
            }
            return " 准备专注".to_string();
        }
    }
    if state.is_running {
        let prefix = if state.is_break { "休息 " } else { "" };
        return format!(" {prefix}{}", format_mm_ss(state.remaining_seconds));
    }
    String::new()
}

fn compute_tray_tooltip(state: &PomodoroState, config: &PomodoroFlowConfig) -> String {
    let title = compute_tray_title(state, config);
    let trimmed = title.trim();
    if trimmed.is_empty() {
        "Nalu".to_string()
    } else {
        format!("Nalu · {trimmed}")
    }
}

#[cfg(desktop)]
fn update_tray_countdown(app: &AppHandle, state: &PomodoroState) {
    let config = current_config();
    let title = compute_tray_title(state, &config);
    let tooltip = compute_tray_tooltip(state, &config);
    if let Some(tray) = app.tray_by_id("main-tray") {
        #[cfg(target_os = "macos")]
        let _ = tray.set_title(if title.is_empty() { None } else { Some(title) });
        #[cfg(not(target_os = "macos"))]
        let _ = title;
        let _ = tray.set_tooltip(Some(tooltip));
    }
}

#[cfg(not(desktop))]
fn update_tray_countdown(_app: &AppHandle, _state: &PomodoroState) {}

fn emit_state(app: &AppHandle, state: &PomodoroState) {
    let _ = app.emit_to("main", POMODORO_STATE_CHANGED_EVENT, state.clone());
    let _ = app.emit_to(
        POMODORO_OVERLAY_LABEL,
        POMODORO_STATE_CHANGED_EVENT,
        state.clone(),
    );
    update_tray_countdown(app, state);
}

fn emit_tick(app: &AppHandle, remaining: u32, state: &PomodoroState) {
    let _ = app.emit_to("main", "pomodoro-tick", remaining);
    let _ = app.emit_to(POMODORO_OVERLAY_LABEL, "pomodoro-tick", remaining);
    update_tray_countdown(app, state);
}

fn cancel_background_task() {
    if let Ok(mut task) = TIMER_TASK.lock()
        && let Some(handle) = task.take()
    {
        handle.abort();
    }
}

fn set_background_task(handle: tauri::async_runtime::JoinHandle<()>) {
    if let Ok(mut task) = TIMER_TASK.lock()
        && let Some(old) = task.replace(handle)
    {
        old.abort();
    }
}

fn next_break_duration(state: &PomodoroState, config: &PomodoroFlowConfig) -> (u32, bool) {
    if config.long_break_enabled
        && state.completed_count > 0
        && state.completed_count.is_multiple_of(4)
    {
        (config.long_break_duration, true)
    } else {
        (state.break_duration, false)
    }
}

#[cfg(desktop)]
static OVERLAY_ACTIVE_MINI: Mutex<Option<bool>> = Mutex::new(None);

#[cfg(target_os = "macos")]
fn configure_macos_overlay_window(win: &tauri::WebviewWindow, focus: bool) {
    use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior};

    let win_clone = win.clone();
    if let Err(e) = win.run_on_main_thread(move || {
        if let Ok(ns_window_ptr) = win_clone.ns_window() {
            let ns_window = ns_window_ptr.cast::<NSWindow>();
            unsafe {
                let window = &*ns_window;
                // Appear above fullscreen apps and across all Spaces without switching Spaces
                window.setCollectionBehavior(
                    NSWindowCollectionBehavior::CanJoinAllSpaces
                        | NSWindowCollectionBehavior::FullScreenAuxiliary
                        | NSWindowCollectionBehavior::Stationary,
                );
                // Floating status-level (25): stays above normal & fullscreen app windows,
                // yet remains non-locking and easily dismissible with Esc or close button.
                window.setLevel(25);
                window.orderFrontRegardless();
                if focus {
                    window.makeKeyAndOrderFront(None);
                }
            }
        }
    }) {
        tracing::warn!("[pomodoro] failed to dispatch overlay NSWindow config to main thread: {e}");
    }
}

#[cfg(desktop)]
struct OverlayBounds {
    phys_x: i32,
    phys_y: i32,
    phys_w: u32,
    phys_h: u32,
    logical_x: f64,
    logical_y: f64,
    logical_w: f64,
    logical_h: f64,
}

#[cfg(desktop)]
fn compute_overlay_bounds_for_rect(
    phys_x: i32,
    phys_y: i32,
    phys_w: u32,
    phys_h: u32,
    scale: f64,
    mini: bool,
) -> OverlayBounds {
    let scale = scale.max(1.0);
    let screen_x = phys_x as f64 / scale;
    let screen_y = phys_y as f64 / scale;
    let screen_w = phys_w as f64 / scale;
    let screen_h = phys_h as f64 / scale;

    if mini {
        let logical_w = MINI_OVERLAY_WIDTH.min((screen_w - 32.0).max(280.0));
        let logical_h = MINI_OVERLAY_HEIGHT.min((screen_h - 64.0).max(180.0));
        let logical_x = screen_x + (screen_w - logical_w - MINI_OVERLAY_MARGIN_RIGHT).max(16.0);
        let logical_y = screen_y + MINI_OVERLAY_MARGIN_TOP;
        OverlayBounds {
            phys_x: (logical_x * scale).round() as i32,
            phys_y: (logical_y * scale).round() as i32,
            phys_w: (logical_w * scale).round() as u32,
            phys_h: (logical_h * scale).round() as u32,
            logical_x,
            logical_y,
            logical_w,
            logical_h,
        }
    } else {
        OverlayBounds {
            phys_x,
            phys_y,
            phys_w,
            phys_h,
            logical_x: screen_x,
            logical_y: screen_y,
            logical_w: screen_w,
            logical_h: screen_h,
        }
    }
}

#[cfg(desktop)]
fn resolve_overlay_bounds(app: &AppHandle, mini: bool) -> OverlayBounds {
    // Prefer the monitor containing the main window if available, otherwise primary monitor
    let monitor = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());

    if let Some(m) = monitor {
        compute_overlay_bounds_for_rect(
            m.position().x,
            m.position().y,
            m.size().width,
            m.size().height,
            m.scale_factor(),
            mini,
        )
    } else {
        compute_overlay_bounds_for_rect(0, 0, 1440, 900, 1.0, mini)
    }
}

#[cfg(desktop)]
fn is_overlay_currently_mini(app: &AppHandle) -> bool {
    let visible = app
        .get_webview_window(POMODORO_OVERLAY_LABEL)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    visible
        && OVERLAY_ACTIVE_MINI
            .lock()
            .ok()
            .and_then(|g| *g)
            .unwrap_or(false)
}

#[cfg(not(desktop))]
fn is_overlay_currently_mini(_app: &AppHandle) -> bool {
    false
}

#[cfg(desktop)]
pub fn show_pomodoro_overlay_impl(app: &AppHandle, mini: bool, focus: bool) -> Result<(), String> {
    let bounds = resolve_overlay_bounds(app, mini);
    let mode_label = if mini { "mini" } else { "fullscreen" };

    if let Some(existing) = app.get_webview_window(POMODORO_OVERLAY_LABEL) {
        let was_visible = existing.is_visible().unwrap_or(false);
        let prev_mini = OVERLAY_ACTIVE_MINI.lock().ok().and_then(|g| *g);
        let mode_changed = prev_mini != Some(mini);

        let _ = existing.unminimize();
        // Preserve user's dragged position when mini card is already visible in mini mode
        if !was_visible || mode_changed || !mini {
            let _ =
                existing.set_position(tauri::PhysicalPosition::new(bounds.phys_x, bounds.phys_y));
            let _ = existing.set_size(tauri::PhysicalSize::new(bounds.phys_w, bounds.phys_h));
        }
        let _ = existing.set_skip_taskbar(true);
        let _ = existing.set_always_on_top(true);
        let _ = existing.show();
        if focus {
            let _ = existing.set_focus();
        }
        #[cfg(target_os = "macos")]
        configure_macos_overlay_window(&existing, focus);
        if let Ok(mut g) = OVERLAY_ACTIVE_MINI.lock() {
            *g = Some(mini);
        }
        let _ = app.emit_to(
            POMODORO_OVERLAY_LABEL,
            POMODORO_OVERLAY_MODE_EVENT,
            mode_label,
        );
        if let Ok(state) = POMODORO.lock() {
            let _ = app.emit_to(
                POMODORO_OVERLAY_LABEL,
                POMODORO_STATE_CHANGED_EVENT,
                state.clone(),
            );
        }
        let _ = app.emit_to(
            POMODORO_OVERLAY_LABEL,
            POMODORO_CONFIG_CHANGED_EVENT,
            current_config(),
        );
        return Ok(());
    }

    let url_path = format!("index.html#/pomodoro-overlay?mode={mode_label}");
    let win = tauri::WebviewWindowBuilder::new(
        app,
        POMODORO_OVERLAY_LABEL,
        tauri::WebviewUrl::App(url_path.into()),
    )
    .title("Nalu Pomodoro")
    .position(bounds.logical_x, bounds.logical_y)
    .inner_size(bounds.logical_w, bounds.logical_h)
    .resizable(false)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .shadow(false)
    .build()
    .map_err(|e| e.to_string())?;

    let win_clone = win.clone();
    win.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = win_clone.hide();
        }
    });

    // Apply exact physical bounds after creation so Windows high-DPI / multi-monitor setups match cleanly
    let _ = win.set_position(tauri::PhysicalPosition::new(bounds.phys_x, bounds.phys_y));
    let _ = win.set_size(tauri::PhysicalSize::new(bounds.phys_w, bounds.phys_h));
    let _ = win.show();
    if focus {
        let _ = win.set_focus();
    }
    #[cfg(target_os = "macos")]
    configure_macos_overlay_window(&win, focus);
    if let Ok(mut g) = OVERLAY_ACTIVE_MINI.lock() {
        *g = Some(mini);
    }

    Ok(())
}

#[cfg(not(desktop))]
pub fn show_pomodoro_overlay_impl(
    _app: &AppHandle,
    _mini: bool,
    _focus: bool,
) -> Result<(), String> {
    Ok(())
}

#[cfg(desktop)]
pub fn hide_pomodoro_overlay_impl(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(POMODORO_OVERLAY_LABEL) {
        let _ = win.hide();
    }
}

#[cfg(not(desktop))]
pub fn hide_pomodoro_overlay_impl(_app: &AppHandle) {}

impl PomodoroState {
    fn reset_session(&mut self) {
        self.scheduled = false;
        self.is_running = false;
        self.is_break = false;
        self.is_long_break = false;
        self.remaining_seconds = self.work_duration;
        self.pending_transition = None;
        self.auto_start_countdown = None;
        self.waiting_seconds = 0;
    }

    // Remember the period even after a manual reset, so we only start once.
    fn enter_period(&mut self, period: Option<(NaiveDate, usize)>) -> bool {
        if self.period == period {
            return false;
        }
        self.period = period;
        let stop = self.scheduled;
        if stop {
            self.reset_session();
        }
        if period.is_some()
            && !self.is_running
            && !self.is_break
            && self.pending_transition.is_none()
            && self.remaining_seconds == self.work_duration
        {
            self.scheduled = true;
            self.is_running = true;
            return true;
        }
        stop
    }
}

fn check_daily_schedule(app: &AppHandle) {
    let state = {
        let mut state = POMODORO.lock().unwrap();
        let now = Local::now();
        let period = current_config()
            .daily_period((now.num_seconds_from_midnight() / 60) as u16)
            .map(|index| (now.date_naive(), index));
        if !state.enter_period(period) {
            return;
        }
        state.clone()
    };
    cancel_background_task();
    if !is_overlay_currently_mini(app) {
        hide_pomodoro_overlay_impl(app);
    }
    emit_state(app, &state);
    if state.is_running {
        spawn_timer_loop(app.clone());
        let _ = app.emit_to("main", "pomodoro-play-focus-cue", ());
    }
}

fn update_daily_schedule(app: &AppHandle, enabled: bool) {
    static TASK: Mutex<Option<tauri::async_runtime::JoinHandle<()>>> = Mutex::new(None);
    let mut task = TASK.lock().unwrap();
    if !enabled {
        if let Some(handle) = task.take() {
            handle.abort();
        }
    } else if task.is_none() {
        let app = app.clone();
        *task = Some(tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                check_daily_schedule(&app);
            }
        }));
    }
    drop(task);
    check_daily_schedule(app);
}

fn spawn_timer_loop(app: AppHandle) {
    let handle = tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;

            // Phase 1: check active running timer vs pending waiting/auto-start transition
            let action = {
                let mut state = POMODORO.lock().unwrap();
                let config = current_config();

                if state.is_running {
                    state.remaining_seconds = state.remaining_seconds.saturating_sub(1);
                    if state.remaining_seconds > 0 {
                        LoopAction::Tick(state.remaining_seconds, state.clone())
                    } else {
                        state.is_running = false;
                        state.waiting_seconds = 0;

                        if state.is_break {
                            // Break finished -> prepare next work session (with optional auto-start countdown)
                            state.is_break = false;
                            state.is_long_break = false;
                            state.remaining_seconds = state.work_duration;
                            state.pending_transition = Some("break-end".to_string());
                            state.auto_start_countdown = if config.auto_start_work {
                                Some(config.auto_start_work_delay)
                            } else {
                                None
                            };
                            LoopAction::BreakEnded {
                                state: state.clone(),
                                show_overlay: config.overlay_enabled(),
                                mini_overlay: config.is_mini_overlay(),
                                keep_waiting_loop: config.auto_start_work
                                    || config.periodic_reminder_enabled,
                            }
                        } else {
                            // Work finished -> prepare break session
                            state.completed_count += 1;
                            let (break_dur, is_long) = next_break_duration(&state, &config);
                            state.is_break = true;
                            state.is_long_break = is_long;
                            state.remaining_seconds = break_dur;
                            state.pending_transition = Some("work-end".to_string());
                            state.auto_start_countdown = None;
                            LoopAction::WorkEnded {
                                state: state.clone(),
                                show_overlay: config.overlay_enabled(),
                                mini_overlay: config.is_mini_overlay(),
                                keep_waiting_loop: true,
                            }
                        }
                    }
                } else if let Some(ref pending) = state.pending_transition.clone() {
                    state.waiting_seconds = state.waiting_seconds.saturating_add(1);

                    if pending == "break-end"
                        && let Some(countdown) = state.auto_start_countdown
                    {
                        let next_countdown = countdown.saturating_sub(1);
                        if next_countdown == 0 {
                            // Timeout reached -> automatically start work!
                            state.pending_transition = None;
                            state.auto_start_countdown = None;
                            state.waiting_seconds = 0;
                            state.is_break = false;
                            state.is_long_break = false;
                            if state.remaining_seconds == 0 {
                                state.remaining_seconds = state.work_duration;
                            }
                            state.is_running = true;
                            LoopAction::AutoWorkStarted(state.clone())
                        } else {
                            state.auto_start_countdown = Some(next_countdown);
                            LoopAction::WaitingUpdate {
                                state: state.clone(),
                                periodic_phase: None,
                            }
                        }
                    } else {
                        let should_remind = config.periodic_reminder_enabled
                            && config.periodic_reminder_interval > 0
                            && state.waiting_seconds > 0
                            && state
                                .waiting_seconds
                                .is_multiple_of(config.periodic_reminder_interval)
                            && (state.waiting_seconds / config.periodic_reminder_interval)
                                <= MAX_PERIODIC_REMINDERS;

                        LoopAction::WaitingUpdate {
                            state: state.clone(),
                            periodic_phase: if should_remind {
                                Some(pending.clone())
                            } else {
                                None
                            },
                        }
                    }
                } else {
                    LoopAction::Stop
                }
            };

            match action {
                LoopAction::Tick(remaining, state) => {
                    emit_tick(&app, remaining, &state);
                }
                LoopAction::WorkEnded {
                    state,
                    show_overlay,
                    mini_overlay,
                    keep_waiting_loop,
                } => {
                    emit_state(&app, &state);
                    let _ = app.emit_to("main", "pomodoro-work-end", state.completed_count);
                    if show_overlay {
                        let _ = show_pomodoro_overlay_impl(&app, mini_overlay, !mini_overlay);
                    }
                    if !keep_waiting_loop {
                        break;
                    }
                }
                LoopAction::BreakEnded {
                    state,
                    show_overlay,
                    mini_overlay,
                    keep_waiting_loop,
                } => {
                    emit_state(&app, &state);
                    let _ = app.emit_to("main", "pomodoro-break-end", state.completed_count);
                    if show_overlay {
                        let _ = show_pomodoro_overlay_impl(&app, mini_overlay, !mini_overlay);
                    }
                    if !keep_waiting_loop {
                        break;
                    }
                }
                LoopAction::WaitingUpdate {
                    state,
                    periodic_phase,
                } => {
                    emit_state(&app, &state);
                    if let Some(phase) = periodic_phase {
                        let _ = app.emit_to("main", "pomodoro-periodic-reminder", phase);
                    }
                }
                LoopAction::AutoWorkStarted(state) => {
                    if !is_overlay_currently_mini(&app) {
                        hide_pomodoro_overlay_impl(&app);
                    }
                    emit_state(&app, &state);
                    let _ =
                        app.emit_to("main", "pomodoro-auto-work-started", state.completed_count);
                }
                LoopAction::Stop => break,
            }
        }
    });

    set_background_task(handle);
}

enum LoopAction {
    Tick(u32, PomodoroState),
    WorkEnded {
        state: PomodoroState,
        show_overlay: bool,
        mini_overlay: bool,
        keep_waiting_loop: bool,
    },
    BreakEnded {
        state: PomodoroState,
        show_overlay: bool,
        mini_overlay: bool,
        keep_waiting_loop: bool,
    },
    WaitingUpdate {
        state: PomodoroState,
        periodic_phase: Option<String>,
    },
    AutoWorkStarted(PomodoroState),
    Stop,
}

#[tauri::command]
pub fn pomodoro_get_state() -> Result<PomodoroState, String> {
    let state = POMODORO.lock().map_err(|e| e.to_string())?;
    Ok(state.clone())
}

#[tauri::command]
pub fn pomodoro_get_config() -> Result<PomodoroFlowConfig, String> {
    Ok(current_config())
}

#[tauri::command]
pub fn pomodoro_set_config(
    app: AppHandle,
    config: PomodoroFlowConfig,
) -> Result<PomodoroFlowConfig, String> {
    let clean = config.sanitized();
    {
        let mut guard = FLOW_CONFIG.lock().map_err(|e| e.to_string())?;
        *guard = clean.clone();
    }
    let _ = app.emit_to("main", POMODORO_CONFIG_CHANGED_EVENT, clean.clone());
    let _ = app.emit_to(
        POMODORO_OVERLAY_LABEL,
        POMODORO_CONFIG_CHANGED_EVENT,
        clean.clone(),
    );
    #[cfg(desktop)]
    if let Some(existing) = app.get_webview_window(POMODORO_OVERLAY_LABEL)
        && existing.is_visible().unwrap_or(false)
    {
        if !clean.overlay_enabled() {
            hide_pomodoro_overlay_impl(&app);
        } else {
            let mini = clean.is_mini_overlay();
            let prev_mini = OVERLAY_ACTIVE_MINI.lock().ok().and_then(|g| *g);
            if prev_mini != Some(mini) {
                let _ = show_pomodoro_overlay_impl(&app, mini, !mini);
            }
        }
    }
    if let Ok(state) = POMODORO.lock() {
        update_tray_countdown(&app, &state);
    }
    update_daily_schedule(&app, clean.daily_enabled);
    Ok(clean)
}

#[tauri::command]
pub async fn pomodoro_start(app: AppHandle) -> Result<PomodoroState, String> {
    let config = current_config();
    let started_state = {
        let mut state = POMODORO.lock().map_err(|e| e.to_string())?;
        if state.is_running {
            return Ok(state.clone());
        }
        if state.remaining_seconds == 0 {
            state.remaining_seconds = if state.is_break {
                if state.is_long_break {
                    config.long_break_duration
                } else {
                    state.break_duration
                }
            } else {
                state.work_duration
            };
        }
        state.pending_transition = None;
        state.auto_start_countdown = None;
        state.waiting_seconds = 0;
        state.is_running = true;
        state.clone()
    };

    if started_state.is_break {
        if config.overlay_enabled() && config.keep_overlay_during_break {
            let mini = config.is_mini_overlay();
            let _ = show_pomodoro_overlay_impl(&app, mini, !mini);
        } else if !is_overlay_currently_mini(&app) {
            hide_pomodoro_overlay_impl(&app);
        }
    } else if !is_overlay_currently_mini(&app) {
        hide_pomodoro_overlay_impl(&app);
    }

    emit_state(&app, &started_state);
    spawn_timer_loop(app);
    Ok(started_state)
}

#[tauri::command]
pub fn pomodoro_pause(app: AppHandle) -> Result<PomodoroState, String> {
    cancel_background_task();
    let state = {
        let mut guard = POMODORO.lock().map_err(|e| e.to_string())?;
        guard.is_running = false;
        guard.pending_transition = None;
        guard.auto_start_countdown = None;
        guard.waiting_seconds = 0;
        guard.clone()
    };
    emit_state(&app, &state);
    Ok(state)
}

#[tauri::command]
pub fn pomodoro_reset(app: AppHandle) -> Result<PomodoroState, String> {
    cancel_background_task();
    let state = {
        let mut guard = POMODORO.lock().map_err(|e| e.to_string())?;
        guard.reset_session();
        guard.clone()
    };
    if !is_overlay_currently_mini(&app) {
        hide_pomodoro_overlay_impl(&app);
    }
    emit_state(&app, &state);
    Ok(state)
}

#[tauri::command]
pub fn pomodoro_skip(app: AppHandle) -> Result<PomodoroState, String> {
    let config = current_config();
    let was_running;
    let state = {
        let mut guard = POMODORO.lock().map_err(|e| e.to_string())?;
        was_running = guard.is_running;
        guard.pending_transition = None;
        guard.auto_start_countdown = None;
        guard.waiting_seconds = 0;
        if guard.is_break {
            guard.is_break = false;
            guard.is_long_break = false;
            guard.remaining_seconds = guard.work_duration;
        } else {
            guard.completed_count += 1;
            let (break_dur, is_long) = next_break_duration(&guard, &config);
            guard.is_break = true;
            guard.is_long_break = is_long;
            guard.remaining_seconds = break_dur;
        }
        guard.clone()
    };
    if !was_running {
        cancel_background_task();
    }
    if (!state.is_break || !state.is_running) && !is_overlay_currently_mini(&app) {
        hide_pomodoro_overlay_impl(&app);
    }
    emit_state(&app, &state);
    Ok(state)
}

/// Extend current work (from work-end) or extend break (from break-end) by `minutes`.
#[tauri::command]
pub async fn pomodoro_snooze(app: AppHandle, minutes: u32) -> Result<PomodoroState, String> {
    let snooze_secs = minutes.clamp(1, 60) * 60;
    let config = current_config();
    let state = {
        let mut guard = POMODORO.lock().map_err(|e| e.to_string())?;
        match guard.pending_transition.as_deref() {
            Some("work-end") => {
                // Undo the just-incremented round and give extra focus time
                guard.completed_count = guard.completed_count.saturating_sub(1);
                guard.is_break = false;
                guard.is_long_break = false;
            }
            Some("break-end") => {
                guard.is_break = true;
                guard.is_long_break = false;
            }
            _ => {}
        }
        guard.remaining_seconds = snooze_secs;
        guard.pending_transition = None;
        guard.auto_start_countdown = None;
        guard.waiting_seconds = 0;
        guard.is_running = true;
        guard.clone()
    };

    if state.is_break && config.overlay_enabled() && config.keep_overlay_during_break {
        let mini = config.is_mini_overlay();
        let _ = show_pomodoro_overlay_impl(&app, mini, !mini);
    } else if !is_overlay_currently_mini(&app) {
        hide_pomodoro_overlay_impl(&app);
    }

    emit_state(&app, &state);
    spawn_timer_loop(app);
    Ok(state)
}

/// Explicitly cancel pending transition (stops auto-start countdown and periodic reminders) and hide overlay.
#[tauri::command]
pub fn pomodoro_dismiss_transition(app: AppHandle) -> Result<PomodoroState, String> {
    cancel_background_task();
    let state = {
        let mut guard = POMODORO.lock().map_err(|e| e.to_string())?;
        guard.pending_transition = None;
        guard.auto_start_countdown = None;
        guard.waiting_seconds = 0;
        guard.clone()
    };
    if !is_overlay_currently_mini(&app) {
        hide_pomodoro_overlay_impl(&app);
    }
    emit_state(&app, &state);
    Ok(state)
}

#[tauri::command]
pub async fn pomodoro_show_overlay(app: AppHandle, mode: Option<String>) -> Result<(), String> {
    let config = current_config();
    let mini = match mode.as_deref() {
        Some("mini") => true,
        Some("fullscreen") => false,
        _ => config.is_mini_overlay(),
    };
    show_pomodoro_overlay_impl(&app, mini, true)
}

#[tauri::command]
pub fn pomodoro_hide_overlay(app: AppHandle) -> Result<(), String> {
    hide_pomodoro_overlay_impl(&app);
    Ok(())
}

fn phase_duration(state: &PomodoroState, config: &PomodoroFlowConfig) -> u32 {
    if !state.is_break {
        state.work_duration
    } else if state.is_long_break {
        config.long_break_duration
    } else {
        state.break_duration
    }
}

fn apply_durations(
    state: &mut PomodoroState,
    config: &PomodoroFlowConfig,
    work_minutes: u32,
    break_minutes: u32,
    preserve_progress: bool,
) {
    let active = state.is_running
        || state.pending_transition.is_some()
        || state.remaining_seconds != phase_duration(state, config);
    state.work_duration = work_minutes.clamp(1, 120) * 60;
    state.break_duration = break_minutes.clamp(1, 60) * 60;
    if state.is_running || state.pending_transition.is_some() || (preserve_progress && active) {
        return;
    }
    state.remaining_seconds = phase_duration(state, config);
}

#[tauri::command]
pub fn pomodoro_set_duration(
    app: AppHandle,
    work_minutes: u32,
    break_minutes: u32,
    preserve_progress: Option<bool>,
) -> Result<PomodoroState, String> {
    let config = current_config();
    let mut state = POMODORO.lock().map_err(|e| e.to_string())?;
    apply_durations(
        &mut state,
        &config,
        work_minutes,
        break_minutes,
        preserve_progress.unwrap_or(false),
    );
    let state = state.clone();
    emit_state(&app, &state);
    Ok(state)
}

#[tauri::command]
pub fn pomodoro_reset_rounds(app: AppHandle) -> Result<PomodoroState, String> {
    let mut state = POMODORO.lock().map_err(|e| e.to_string())?;
    state.completed_count = 0;
    let state = state.clone();
    emit_state(&app, &state);
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_state() -> PomodoroState {
        PomodoroState {
            period: None,
            scheduled: false,
            is_running: false,
            is_break: false,
            is_long_break: false,
            remaining_seconds: 1500,
            work_duration: 1500,
            break_duration: 300,
            completed_count: 0,
            pending_transition: None,
            auto_start_countdown: None,
            waiting_seconds: 0,
        }
    }

    #[test]
    fn daily_windows_are_opt_in_and_end_exclusive() {
        let mut config: PomodoroFlowConfig = serde_json::from_str("{}").unwrap();
        assert_eq!(config.daily_period(540), None);
        config.daily_enabled = true;
        for (minute, expected) in [
            (539, None),
            (540, Some(0)),
            (719, Some(0)),
            (720, None),
            (840, Some(1)),
            (1080, None),
        ] {
            assert_eq!(config.daily_period(minute), expected);
        }
        config.daily_times = [60, 120, 180, 240];
        assert_eq!(config.daily_period(190), Some(1));
        config.daily_times = [60, 190, 180, 240];
        assert!(!config.sanitized().daily_enabled);
    }

    #[test]
    fn daily_schedule_respects_manual_control_and_wake_from_sleep() {
        let day = Local::now().date_naive();
        let morning = Some((day, 0));
        let afternoon = Some((day, 1));
        let mut s = sample_state();
        assert!(s.enter_period(morning));
        assert!(s.is_running);
        s.is_running = false;
        assert!(!s.enter_period(morning));
        s.reset_session();
        assert!(!s.enter_period(morning));
        assert!(s.enter_period(afternoon));
        s.remaining_seconds = 5;
        assert!(s.enter_period(Some((day.succ_opt().unwrap(), 1))));
        assert_eq!(s.remaining_seconds, s.work_duration);
        assert!(s.enter_period(None));
        assert!(!s.is_running);
        s.is_running = true;
        assert!(!s.enter_period(morning));
        assert!(!s.enter_period(None));
        assert!(s.is_running);
    }

    #[test]
    fn tray_title_formats_running_and_pending_states() {
        let cfg = PomodoroFlowConfig::default();
        let mut s = sample_state();
        assert_eq!(compute_tray_title(&s, &cfg), "");

        s.is_running = true;
        s.remaining_seconds = 1495;
        assert_eq!(compute_tray_title(&s, &cfg), " 24:55");

        s.is_break = true;
        s.remaining_seconds = 185;
        assert_eq!(compute_tray_title(&s, &cfg), " 休息 03:05");

        s.is_running = false;
        s.pending_transition = Some("work-end".into());
        s.waiting_seconds = 15;
        assert_eq!(compute_tray_title(&s, &cfg), " 该休息了");

        s.waiting_seconds = 75;
        assert_eq!(compute_tray_title(&s, &cfg), " 休息 +01:15");

        s.pending_transition = Some("break-end".into());
        s.auto_start_countdown = Some(8);
        assert_eq!(compute_tray_title(&s, &cfg), " 专注 8s");
        assert_eq!(compute_tray_tooltip(&s, &cfg), "Nalu · 专注 8s");

        s.pending_transition = None;
        s.auto_start_countdown = None;
        assert_eq!(compute_tray_tooltip(&s, &cfg), "Nalu");
    }

    #[test]
    fn long_break_triggers_every_four_completed_rounds() {
        let cfg = PomodoroFlowConfig::default();
        let mut s = sample_state();
        s.completed_count = 3;
        assert_eq!(next_break_duration(&s, &cfg), (300, false));

        s.completed_count = 4;
        assert_eq!(next_break_duration(&s, &cfg), (900, true));
    }

    #[test]
    fn config_sanitizes_extreme_values() {
        let cfg = PomodoroFlowConfig {
            auto_start_work_delay: 1,
            periodic_reminder_interval: 5,
            long_break_duration: 60,
            ..Default::default()
        }
        .sanitized();

        assert_eq!(cfg.auto_start_work_delay, 3);
        assert_eq!(cfg.periodic_reminder_interval, 15);
        assert_eq!(cfg.long_break_duration, 300);
        assert_eq!(cfg.overlay_mode, "fullscreen");
        assert!(!cfg.muted);
    }

    #[test]
    fn overlay_mode_sanitizes_and_syncs_legacy_flag() {
        let off = PomodoroFlowConfig {
            overlay_mode: "off".into(),
            fullscreen_overlay: true,
            ..Default::default()
        }
        .sanitized();
        assert_eq!(off.overlay_mode, "off");
        assert!(!off.fullscreen_overlay);
        assert!(!off.overlay_enabled());

        let mini = PomodoroFlowConfig {
            overlay_mode: "mini".into(),
            fullscreen_overlay: false,
            muted: true,
            ..Default::default()
        }
        .sanitized();
        assert_eq!(mini.overlay_mode, "mini");
        assert!(mini.fullscreen_overlay);
        assert!(mini.is_mini_overlay());
        assert!(mini.muted);

        let fallback = PomodoroFlowConfig {
            overlay_mode: "invalid".into(),
            fullscreen_overlay: false,
            ..Default::default()
        }
        .sanitized();
        assert_eq!(fallback.overlay_mode, "off");
        assert!(!fallback.fullscreen_overlay);
    }

    #[test]
    fn legacy_overlay_mode_is_restored_before_defaults() {
        for (raw, expected) in [
            (r#"{"fullscreen_overlay":false}"#, "off"),
            (r#"{"fullscreen_overlay":true}"#, "fullscreen"),
            ("{}", "fullscreen"),
            (
                r#"{"fullscreen_overlay":false,"overlay_mode":"mini"}"#,
                "mini",
            ),
            (r#"{"fullscreen_overlay":true,"overlay_mode":"off"}"#, "off"),
        ] {
            let config: PomodoroFlowConfig = serde_json::from_str(raw).unwrap();
            let config = config.sanitized();
            assert_eq!(config.overlay_mode, expected);
            assert_eq!(config.fullscreen_overlay, expected != "off");
        }
    }

    #[test]
    fn restoring_durations_updates_idle_timer_but_preserves_live_progress() {
        let cfg = PomodoroFlowConfig::default();
        let mut idle = sample_state();
        apply_durations(&mut idle, &cfg, 42, 8, true);
        assert_eq!(idle.work_duration, 2520);
        assert_eq!(idle.break_duration, 480);
        assert_eq!(idle.remaining_seconds, 2520);

        for running in [true, false] {
            let mut live = sample_state();
            live.is_running = running;
            live.remaining_seconds = 1200;
            apply_durations(&mut live, &cfg, 42, 8, true);
            assert_eq!(live.remaining_seconds, 1200);
            assert_eq!(live.work_duration, 2520);
            assert_eq!(live.is_running, running);
        }

        let mut pending = sample_state();
        pending.pending_transition = Some("work-end".into());
        pending.remaining_seconds = 0;
        apply_durations(&mut pending, &cfg, 42, 8, true);
        assert_eq!(pending.remaining_seconds, 0);
        assert_eq!(pending.pending_transition.as_deref(), Some("work-end"));

        let mut long_break = sample_state();
        long_break.is_break = true;
        long_break.is_long_break = true;
        long_break.remaining_seconds = cfg.long_break_duration;
        apply_durations(&mut long_break, &cfg, 42, 8, true);
        assert_eq!(long_break.remaining_seconds, cfg.long_break_duration);
    }

    #[cfg(desktop)]
    #[test]
    fn mini_overlay_bounds_anchor_top_right_with_dpi_scaling() {
        let bounds = compute_overlay_bounds_for_rect(0, 0, 3840, 2160, 2.0, true);
        assert_eq!(bounds.logical_w, MINI_OVERLAY_WIDTH);
        assert_eq!(bounds.logical_h, MINI_OVERLAY_HEIGHT);
        assert_eq!(
            bounds.logical_x,
            1920.0 - MINI_OVERLAY_WIDTH - MINI_OVERLAY_MARGIN_RIGHT
        );
        assert_eq!(bounds.logical_y, MINI_OVERLAY_MARGIN_TOP);
        assert_eq!(bounds.phys_w, (MINI_OVERLAY_WIDTH * 2.0) as u32);
        assert_eq!(bounds.phys_h, (MINI_OVERLAY_HEIGHT * 2.0) as u32);
    }
}
