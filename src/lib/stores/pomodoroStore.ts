import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { PomodoroFlowConfig, PomodoroOverlayMode, PomodoroState } from "$lib/types";
import { POMODORO_STATE_CHANGED_EVENT } from "$lib/utils/pomodoroEvents";
import { playAlertChime, stopAllAlertAudio } from "$lib/utils/alertSound";
import { useSettingsStore } from "$lib/stores/settingsStore";

const DURATIONS_KEY = "nalu-pomodoro-durations";
export const POMODORO_FLOW_CONFIG_KEY = "nalu-pomodoro-flow-config";
export const POMODORO_CONFIG_CHANGED_EVENT = "pomodoro-config-changed";
export const POMODORO_OVERLAY_MODE_EVENT = "pomodoro-overlay-mode";

const defaultState: PomodoroState = {
  is_running: false,
  is_break: false,
  is_long_break: false,
  remaining_seconds: 1500,
  work_duration: 1500,
  break_duration: 300,
  completed_count: 0,
  pending_transition: null,
  auto_start_countdown: null,
  waiting_seconds: 0,
};

export const defaultFlowConfig: PomodoroFlowConfig = {
  daily_enabled: false,
  daily_times: [540, 720, 840, 1080],
  fullscreen_overlay: true,
  overlay_mode: "fullscreen",
  muted: false,
  keep_overlay_during_break: true,
  auto_start_work: true,
  auto_start_work_delay: 10,
  periodic_reminder_enabled: true,
  periodic_reminder_interval: 60,
  tray_countdown: true,
  long_break_enabled: true,
  long_break_duration: 900,
};

function normalizeFlowConfig(raw?: Partial<PomodoroFlowConfig> | null): PomodoroFlowConfig {
  const merged = { ...defaultFlowConfig, ...(raw ?? {}) };
  let overlayMode = raw?.overlay_mode;
  if (overlayMode !== "fullscreen" && overlayMode !== "mini" && overlayMode !== "off") {
    overlayMode = merged.fullscreen_overlay ? "fullscreen" : "off";
  }
  return {
    ...merged,
    daily_enabled: merged.daily_enabled === true,
    daily_times:
      Array.isArray(merged.daily_times) &&
      merged.daily_times.length === 4 &&
      merged.daily_times.every((minute) => Number.isInteger(minute) && minute >= 0 && minute < 1440)
        ? merged.daily_times
        : defaultFlowConfig.daily_times,
    overlay_mode: overlayMode,
    fullscreen_overlay: overlayMode !== "off",
    muted: Boolean(merged.muted),
  };
}

export const usePomodoroStore = defineStore("pomodoro", () => {
  const state = ref<PomodoroState>({ ...defaultState });
  const flowConfig = ref<PomodoroFlowConfig>({ ...defaultFlowConfig });
  const workMinutes = ref(25);
  const breakMinutes = ref(5);
  let initialization: Promise<void> | undefined;

  let unlistenTick: UnlistenFn | undefined;
  let unlistenWorkEnd: UnlistenFn | undefined;
  let unlistenBreakEnd: UnlistenFn | undefined;
  let unlistenStateChanged: UnlistenFn | undefined;
  let unlistenConfigChanged: UnlistenFn | undefined;

  const minutes = computed(() => Math.floor(state.value.remaining_seconds / 60));
  const seconds = computed(() => state.value.remaining_seconds % 60);
  const formattedTime = computed(
    () => `${String(minutes.value).padStart(2, "0")}:${String(seconds.value).padStart(2, "0")}`,
  );
  const formattedWaitingTime = computed(() => {
    const total = state.value.waiting_seconds ?? 0;
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  });
  const currentDuration = computed(() => {
    if (state.value.is_break) {
      return state.value.is_long_break
        ? flowConfig.value.long_break_duration
        : state.value.break_duration;
    }
    return state.value.work_duration;
  });
  const progress = computed(() => {
    const duration = currentDuration.value;
    return duration ? Math.min(1, Math.max(0, 1 - state.value.remaining_seconds / duration)) : 0;
  });
  const progressPercent = computed(() => Math.round(progress.value * 100));
  const isActiveSession = computed(
    () =>
      state.value.is_running ||
      state.value.remaining_seconds !== currentDuration.value ||
      Boolean(state.value.pending_transition),
  );

  function normalizeMinutes(value: unknown, fallback: number, max: number) {
    return Math.min(max, Math.max(1, Math.trunc(Number(value)) || fallback));
  }

  function loadSavedDurations() {
    try {
      const saved = localStorage.getItem(DURATIONS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        workMinutes.value = normalizeMinutes(parsed.work, 25, 120);
        breakMinutes.value = normalizeMinutes(parsed.break, 5, 60);
        return true;
      }
    } catch {}
    return false;
  }

  function saveDurations() {
    try {
      localStorage.setItem(
        DURATIONS_KEY,
        JSON.stringify({ work: workMinutes.value, break: breakMinutes.value }),
      );
    } catch {}
  }

  function loadSavedFlowConfig() {
    try {
      const saved = localStorage.getItem(POMODORO_FLOW_CONFIG_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<PomodoroFlowConfig>;
        flowConfig.value = normalizeFlowConfig(parsed);
      }
    } catch {}
  }

  function saveFlowConfigLocal() {
    try {
      localStorage.setItem(POMODORO_FLOW_CONFIG_KEY, JSON.stringify(flowConfig.value));
    } catch {}
  }

  async function syncFlowConfigToBackend() {
    try {
      const synced = await invoke<PomodoroFlowConfig | null>("pomodoro_set_config", {
        config: flowConfig.value,
      });
      if (synced && typeof synced === "object") {
        flowConfig.value = normalizeFlowConfig(synced);
        saveFlowConfigLocal();
      }
    } catch {}
  }

  async function updateFlowConfig(patch: Partial<PomodoroFlowConfig>) {
    await init();
    const nextPatch: Partial<PomodoroFlowConfig> = { ...patch };
    if (nextPatch.overlay_mode !== undefined) {
      nextPatch.fullscreen_overlay = nextPatch.overlay_mode !== "off";
    } else if (nextPatch.fullscreen_overlay !== undefined) {
      nextPatch.overlay_mode = nextPatch.fullscreen_overlay ? "fullscreen" : "off";
    }
    flowConfig.value = normalizeFlowConfig({ ...flowConfig.value, ...nextPatch });
    saveFlowConfigLocal();
    if (nextPatch.muted === true) {
      stopAllAlertAudio("pomodoro-mute");
    }
    await syncFlowConfigToBackend();
  }

  async function toggleMute() {
    const nextMuted = !flowConfig.value.muted;
    await updateFlowConfig({ muted: nextMuted });
  }

  async function setOverlayMode(mode: PomodoroOverlayMode) {
    await updateFlowConfig({ overlay_mode: mode, fullscreen_overlay: mode !== "off" });
  }

  async function readState() {
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_get_state");
      if (next && typeof next === "object") {
        state.value = { ...defaultState, ...next };
      }
    } catch {}
  }

  async function refresh() {
    await init();
    await readState();
  }

  async function refreshConfig() {
    try {
      const next = await invoke<PomodoroFlowConfig | null>("pomodoro_get_config");
      if (next && typeof next === "object") {
        flowConfig.value = normalizeFlowConfig(next);
        saveFlowConfigLocal();
      }
    } catch {}
  }

  function init() {
    // AppLayout, dashboard and timer controls must await the same restoration.
    return (initialization ??= initialize());
  }

  async function initialize() {
    const hasSavedDurations = loadSavedDurations();
    loadSavedFlowConfig();

    let isMainWindow = true;
    try {
      isMainWindow = getCurrentWindow().label === "main";
    } catch {
      isMainWindow = true;
    }

    // Main window restores persisted preferences; secondary windows only read live state.
    if (!isMainWindow) await refreshConfig();
    await readState();
    if (isMainWindow && hasSavedDurations) {
      if (
        state.value.work_duration !== workMinutes.value * 60 ||
        state.value.break_duration !== breakMinutes.value * 60
      ) {
        await writeDurationsToBackend(true);
      }
    } else {
      workMinutes.value = state.value.work_duration / 60;
      breakMinutes.value = state.value.break_duration / 60;
    }

    // Applying the schedule can start a timer immediately. Restore durations first.
    if (isMainWindow) {
      await syncFlowConfigToBackend();
      await readState();
    }

    try {
      unlistenTick = await listen<number>("pomodoro-tick", ({ payload }) => {
        if (typeof payload === "number") {
          state.value.remaining_seconds = payload;
        }
      });
      unlistenWorkEnd = await listen<number>("pomodoro-work-end", () => {
        void refresh();
      });
      unlistenBreakEnd = await listen("pomodoro-break-end", () => {
        void refresh();
      });
      unlistenStateChanged = await listen<PomodoroState>(
        POMODORO_STATE_CHANGED_EVENT,
        ({ payload }) => {
          if (payload && typeof payload === "object") {
            state.value = { ...defaultState, ...payload };
          } else {
            void refresh();
          }
        },
      );
      unlistenConfigChanged = await listen<PomodoroFlowConfig>(
        POMODORO_CONFIG_CHANGED_EVENT,
        ({ payload }) => {
          if (payload && typeof payload === "object") {
            flowConfig.value = normalizeFlowConfig(payload);
            saveFlowConfigLocal();
          }
        },
      );
    } catch {}
  }

  function dispose() {
    unlistenTick?.();
    unlistenWorkEnd?.();
    unlistenBreakEnd?.();
    unlistenStateChanged?.();
    unlistenConfigChanged?.();
    unlistenTick = undefined;
    unlistenWorkEnd = undefined;
    unlistenBreakEnd = undefined;
    unlistenStateChanged = undefined;
    unlistenConfigChanged = undefined;
    initialization = undefined;
  }

  async function start(options?: { playCue?: boolean }) {
    await init();
    const shouldPlayFocusCue =
      !flowConfig.value.muted &&
      (options?.playCue ??
        (!state.value.is_running &&
          !state.value.is_break &&
          state.value.remaining_seconds === state.value.work_duration &&
          state.value.pending_transition !== "break-end"));

    stopAllAlertAudio("pomodoro-start");
    if (shouldPlayFocusCue) {
      let isMainWindow = true;
      try {
        isMainWindow = getCurrentWindow().label === "main";
      } catch {
        isMainWindow = true;
      }
      if (isMainWindow) {
        const settings = useSettingsStore();
        playAlertChime(settings.soundSettings.pomodoroStart, settings.soundSettings.volume);
      } else {
        void emit("pomodoro-play-focus-cue").catch(() => {});
      }
    }
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_start");
      if (next && typeof next === "object") {
        state.value = { ...defaultState, ...next };
      } else {
        await refresh();
      }
    } catch {}
  }

  async function pause() {
    await init();
    stopAllAlertAudio("pomodoro-pause");
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_pause");
      if (next && typeof next === "object") state.value = { ...defaultState, ...next };
    } catch {}
  }

  async function toggle() {
    await init();
    if (state.value.is_running) {
      await pause();
    } else {
      await start();
    }
  }

  async function reset() {
    await init();
    stopAllAlertAudio("pomodoro-reset");
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_reset");
      if (next && typeof next === "object") state.value = { ...defaultState, ...next };
    } catch {}
  }

  async function skip() {
    await init();
    stopAllAlertAudio("pomodoro-skip");
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_skip");
      if (next && typeof next === "object") state.value = { ...defaultState, ...next };
    } catch {}
  }

  async function snooze(minutes: number) {
    await init();
    stopAllAlertAudio("pomodoro-snooze");
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_snooze", { minutes });
      if (next && typeof next === "object") state.value = { ...defaultState, ...next };
    } catch {}
  }

  async function dismissTransition() {
    await init();
    stopAllAlertAudio("pomodoro-dismiss");
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_dismiss_transition");
      if (next && typeof next === "object") state.value = { ...defaultState, ...next };
    } catch {}
  }

  async function showOverlay(mode?: "fullscreen" | "mini") {
    try {
      await invoke("pomodoro_show_overlay", mode ? { mode } : {});
    } catch {}
  }

  async function hideOverlay() {
    try {
      await invoke("pomodoro_hide_overlay");
    } catch {}
  }

  async function resetRounds() {
    await init();
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_reset_rounds");
      if (next && typeof next === "object") state.value = { ...defaultState, ...next };
    } catch {}
  }

  async function setDuration(work = workMinutes.value, brk = breakMinutes.value) {
    await init();
    workMinutes.value = normalizeMinutes(work, 25, 120);
    breakMinutes.value = normalizeMinutes(brk, 5, 60);
    saveDurations();
    await writeDurationsToBackend(false);
  }

  async function writeDurationsToBackend(preserveProgress: boolean) {
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_set_duration", {
        workMinutes: workMinutes.value,
        breakMinutes: breakMinutes.value,
        preserveProgress,
      });
      if (next && typeof next === "object") state.value = { ...defaultState, ...next };
    } catch {}
  }

  return {
    state,
    flowConfig,
    workMinutes,
    breakMinutes,
    minutes,
    seconds,
    formattedTime,
    formattedWaitingTime,
    progress,
    progressPercent,
    isActiveSession,
    init,
    dispose,
    refresh,
    refreshConfig,
    start,
    pause,
    toggle,
    reset,
    skip,
    snooze,
    dismissTransition,
    showOverlay,
    hideOverlay,
    resetRounds,
    setDuration,
    updateFlowConfig,
    toggleMute,
    setOverlayMode,
  };
});
