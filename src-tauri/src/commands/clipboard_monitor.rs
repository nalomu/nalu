//! Desktop clipboard capture lives outside the WebView, including while windows are hidden.
#![cfg_attr(target_os = "windows", allow(dead_code, unused_imports))]
use super::clipboard::{self, ClipboardEntry};
use serde::Serialize;
use tauri::{Emitter, Manager};

#[cfg(desktop)]
use std::sync::{Mutex, Once};
#[cfg(desktop)]
use std::time::Duration;

#[cfg(desktop)]
#[derive(Default)]
struct Control {
    enabled: bool,
    revision: u64,
}
#[cfg(desktop)]
static CONTROL: Mutex<Control> = Mutex::new(Control {
    enabled: false,
    revision: 0,
});
#[cfg(desktop)]
static START: Once = Once::new();

#[tauri::command]
pub async fn set_clipboard_monitoring(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let _ = (app, enabled);
        return Ok(());
    }

    #[cfg(all(desktop, not(target_os = "windows")))]
    {
        tauri::async_runtime::spawn_blocking(move || {
            // Serialize toggles with persistence: after disable returns, no capture can be saved.
            let mut control = CONTROL.lock().map_err(|e| e.to_string())?;
            if control.enabled != enabled {
                control.enabled = enabled;
                control.revision = control.revision.wrapping_add(1);
            }
            drop(control);
            START.call_once(|| {
                std::thread::Builder::new()
                    .name("clipboard-monitor".into())
                    .spawn(move || monitor(app))
                    .expect("start clipboard monitor thread");
            });
            Ok(())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, enabled);
        Ok(())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DiskAccess {
    #[cfg(target_os = "macos")]
    Granted,
    #[cfg(target_os = "macos")]
    Denied,
    #[cfg(target_os = "macos")]
    Unknown,
    #[cfg(not(target_os = "macos"))]
    Unsupported,
}

/// A capability probe, not a public macOS authorization-state API.
/// TCC.db is a protected system database and is unsuitable as a general file-access probe.
#[tauri::command]
pub fn check_full_disk_access(app: tauri::AppHandle) -> DiskAccess {
    #[cfg(target_os = "macos")]
    {
        let Ok(home) = app.path().home_dir() else {
            return DiskAccess::Unknown;
        };
        let mut denied = false;
        for relative in [
            "Library/Safari/History.db",
            "Library/Safari/Bookmarks.plist",
        ] {
            // Open only; never read the contents of other applications' private data.
            match std::fs::File::open(home.join(relative)) {
                Ok(_) => return DiskAccess::Granted,
                Err(e)
                    if e.kind() == std::io::ErrorKind::PermissionDenied
                        || e.raw_os_error() == Some(1) =>
                {
                    denied = true
                }
                Err(_) => {}
            }
        }
        if denied {
            DiskAccess::Denied
        } else {
            DiskAccess::Unknown
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        DiskAccess::Unsupported
    }
}

#[derive(Serialize)]
pub struct AppBundleInfo {
    pub path: String,
    pub name: String,
    pub is_bundle: bool,
}

#[cfg(desktop)]
fn resolve_app_bundle_path() -> Result<(std::path::PathBuf, bool), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    for ancestor in exe.ancestors() {
        if ancestor.extension().and_then(|s| s.to_str()) == Some("app") {
            return Ok((ancestor.to_path_buf(), true));
        }
    }
    Ok((exe, false))
}

#[tauri::command]
pub fn get_app_bundle_info() -> Result<AppBundleInfo, String> {
    #[cfg(desktop)]
    {
        let (path, is_bundle) = resolve_app_bundle_path()?;
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("Nalu.app")
            .to_string();
        Ok(AppBundleInfo {
            path: path.to_string_lossy().to_string(),
            name,
            is_bundle,
        })
    }
    #[cfg(not(desktop))]
    {
        Err("Not supported on mobile".into())
    }
}

#[tauri::command]
pub fn reveal_app_in_finder() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let (path, _) = resolve_app_bundle_path()?;
        let status = std::process::Command::new("open")
            .arg("-R")
            .arg(&path)
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Unable to reveal Nalu in Finder".into());
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
mod macos_drag {
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, ProtocolObject};
    use objc2::{MainThreadOnly, define_class};
    use objc2_app_kit::{
        NSApplication, NSDragOperation, NSDraggingContext, NSDraggingItem, NSDraggingSession,
        NSDraggingSource, NSView, NSWindow, NSWorkspace,
    };
    use objc2_foundation::{
        MainThreadMarker, NSArray, NSObject, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString,
        NSURL,
    };
    use std::cell::RefCell;

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "NaluAppDragSource"]
        pub struct NaluAppDragSource;

        unsafe impl NSObjectProtocol for NaluAppDragSource {}

        unsafe impl NSDraggingSource for NaluAppDragSource {
            #[unsafe(method(draggingSession:sourceOperationMaskForDraggingContext:))]
            fn dragging_session_source_operation_mask(
                &self,
                _session: &NSDraggingSession,
                _context: NSDraggingContext,
            ) -> NSDragOperation {
                NSDragOperation::Copy | NSDragOperation::Link | NSDragOperation::Generic
            }
        }
    );

    thread_local! {
        static DRAG_SOURCE: RefCell<Option<Retained<NaluAppDragSource>>> = const { RefCell::new(None) };
    }

    fn shared_drag_source(mtm: MainThreadMarker) -> Retained<NaluAppDragSource> {
        DRAG_SOURCE.with(|cell| {
            let mut slot = cell.borrow_mut();
            if let Some(existing) = slot.as_ref() {
                return existing.clone();
            }
            let allocated = mtm.alloc::<NaluAppDragSource>();
            let created: Retained<NaluAppDragSource> = unsafe { objc2::msg_send![allocated, init] };
            *slot = Some(created.clone());
            created
        })
    }

    pub fn begin_app_file_drag(
        window: &tauri::WebviewWindow,
        path_str: &str,
    ) -> Result<(), String> {
        let mtm = MainThreadMarker::new().ok_or("Must run on main thread")?;
        let ns_window_ptr = window.ns_window().map_err(|e| e.to_string())?;
        let ns_window = unsafe { &*(ns_window_ptr as *const NSWindow) };
        let content_view: Retained<NSView> = ns_window
            .contentView()
            .ok_or("Missing NSWindow contentView")?;

        let app = NSApplication::sharedApplication(mtm);
        let event = app
            .currentEvent()
            .ok_or("No active mouse event for drag session")?;

        let ns_path = NSString::from_str(path_str);
        let file_url = NSURL::fileURLWithPath(&ns_path);
        let dragging_item = NSDraggingItem::initWithPasteboardWriter(
            mtm.alloc(),
            ProtocolObject::from_ref(&*file_url),
        );

        let icon = NSWorkspace::sharedWorkspace().iconForFile(&ns_path);
        let icon_size = NSSize::new(56.0, 56.0);
        icon.setSize(icon_size);

        let loc_in_window = event.locationInWindow();
        let loc_in_view = content_view.convertPoint_fromView(loc_in_window, None);
        let frame = NSRect::new(
            NSPoint::new(loc_in_view.x - 28.0, loc_in_view.y - 28.0),
            icon_size,
        );
        let icon_obj: &AnyObject = &icon;
        unsafe {
            dragging_item.setDraggingFrame_contents(frame, Some(icon_obj));
        }

        let items = NSArray::from_retained_slice(&[dragging_item]);
        let source = shared_drag_source(mtm);
        let _session = content_view.beginDraggingSessionWithItems_event_source(
            &items,
            &event,
            ProtocolObject::from_ref(&*source),
        );
        Ok(())
    }
}

#[tauri::command]
pub async fn start_app_file_drag(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let (path, _) = resolve_app_bundle_path()?;
        let path_str = path.to_string_lossy().to_string();
        let win_clone = window.clone();
        let (tx, rx) = tokio::sync::oneshot::channel();
        window
            .run_on_main_thread(move || {
                let res = macos_drag::begin_app_file_drag(&win_clone, &path_str);
                let _ = tx.send(res);
            })
            .map_err(|e| e.to_string())?;
        rx.await.map_err(|e| e.to_string())??;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        Ok(())
    }
}

#[cfg(target_os = "macos")]
mod macos_settings_dock {
    use core_graphics::window::{
        CGWindowListCopyWindowInfo, kCGNullWindowID, kCGWindowListExcludeDesktopElements,
        kCGWindowListOptionOnScreenOnly,
    };
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2_app_kit::NSRunningApplication;
    use objc2_foundation::{NSArray, NSDictionary, NSNumber, NSString};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::Duration;
    use tauri::{LogicalPosition, Manager};

    #[derive(Clone, Copy, PartialEq, Debug)]
    pub struct WindowRect {
        pub x: f64,
        pub y: f64,
        pub w: f64,
        pub h: f64,
    }

    static FOLLOWER_GEN: AtomicU64 = AtomicU64::new(0);

    fn dict_f64(dict: &NSDictionary<AnyObject, AnyObject>, key: &str) -> Option<f64> {
        let ns_key = NSString::from_str(key);
        let obj = dict.objectForKey(&ns_key)?;
        obj.downcast_ref::<NSNumber>().map(|n| n.doubleValue())
    }

    fn dict_i64(dict: &NSDictionary<AnyObject, AnyObject>, key: &str) -> Option<i64> {
        let ns_key = NSString::from_str(key);
        let obj = dict.objectForKey(&ns_key)?;
        obj.downcast_ref::<NSNumber>().map(|n| n.longLongValue())
    }

    pub fn find_system_settings_bounds() -> Option<WindowRect> {
        objc2::rc::autoreleasepool(|_| {
            let bundle_id = NSString::from_str("com.apple.systempreferences");
            let apps = NSRunningApplication::runningApplicationsWithBundleIdentifier(&bundle_id);
            if apps.count() == 0 {
                return None;
            }
            let pid = apps.objectAtIndex(0).processIdentifier() as i64;

            let raw_array = unsafe {
                CGWindowListCopyWindowInfo(
                    kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
                    kCGNullWindowID,
                )
            };
            if raw_array.is_null() {
                return None;
            }

            let windows: Retained<NSArray<NSDictionary<AnyObject, AnyObject>>> =
                unsafe { Retained::from_raw(raw_array as *mut _) }?;

            let mut best: Option<WindowRect> = None;
            let count = windows.count();
            for idx in 0..count {
                let info = windows.objectAtIndex(idx);
                if dict_i64(&info, "kCGWindowOwnerPID") != Some(pid) {
                    continue;
                }
                if dict_i64(&info, "kCGWindowLayer") != Some(0) {
                    continue;
                }
                let bounds_key = NSString::from_str("kCGWindowBounds");
                let Some(bounds_obj) = info.objectForKey(&bounds_key) else {
                    continue;
                };
                let Ok(bounds) = bounds_obj.downcast::<NSDictionary>() else {
                    continue;
                };
                let (Some(x), Some(y), Some(w), Some(h)) = (
                    dict_f64(&bounds, "X"),
                    dict_f64(&bounds, "Y"),
                    dict_f64(&bounds, "Width"),
                    dict_f64(&bounds, "Height"),
                ) else {
                    continue;
                };
                if w < 300.0 || h < 200.0 {
                    continue;
                }
                let candidate = WindowRect { x, y, w, h };
                if best.is_none_or(|cur| candidate.w * candidate.h > cur.w * cur.h) {
                    best = Some(candidate);
                }
            }
            best
        })
    }

    pub fn compute_docked_position(
        app: &tauri::AppHandle,
        sys: WindowRect,
        guide_w: f64,
        guide_h: f64,
    ) -> (f64, f64) {
        let gap = 12.0;
        let center_x = sys.x + sys.w / 2.0;
        let center_y = sys.y + sys.h / 2.0;

        let monitor_rect = app
            .available_monitors()
            .ok()
            .and_then(|monitors| {
                monitors
                    .into_iter()
                    .map(|m| {
                        let s = m.scale_factor();
                        WindowRect {
                            x: m.position().x as f64 / s,
                            y: m.position().y as f64 / s,
                            w: m.size().width as f64 / s,
                            h: m.size().height as f64 / s,
                        }
                    })
                    .find(|r| {
                        center_x >= r.x
                            && center_x <= r.x + r.w
                            && center_y >= r.y
                            && center_y <= r.y + r.h
                    })
            })
            .or_else(|| {
                app.primary_monitor().ok().flatten().map(|m| {
                    let s = m.scale_factor();
                    WindowRect {
                        x: m.position().x as f64 / s,
                        y: m.position().y as f64 / s,
                        w: m.size().width as f64 / s,
                        h: m.size().height as f64 / s,
                    }
                })
            });

        let mut x = sys.x + sys.w + gap;
        let mut y = sys.y + ((sys.h - guide_h) / 2.0).max(0.0);

        if let Some(m) = monitor_rect {
            let right_edge = m.x + m.w;
            let bottom_edge = m.y + m.h;
            if x + guide_w > right_edge - 8.0 {
                let left_candidate = sys.x - gap - guide_w;
                if left_candidate >= m.x + 8.0 {
                    x = left_candidate;
                } else {
                    x = (right_edge - guide_w - 8.0).max(m.x + 8.0);
                }
            }
            let min_y = m.y + 32.0;
            let max_y = (bottom_edge - guide_h - 12.0).max(min_y);
            y = y.clamp(min_y, max_y);
        }

        (x, y)
    }

    pub fn spawn_follower(app: tauri::AppHandle, guide_w: f64, guide_h: f64) {
        let generation = FOLLOWER_GEN.fetch_add(1, Ordering::SeqCst) + 1;
        std::thread::Builder::new()
            .name("permission-guide-dock".into())
            .spawn(move || {
                let mut last_sys: Option<WindowRect> = None;
                loop {
                    if FOLLOWER_GEN.load(Ordering::SeqCst) != generation {
                        return;
                    }
                    let Some(win) = app.get_webview_window("disk-access-guide") else {
                        return;
                    };
                    if let Some(sys) = find_system_settings_bounds()
                        && last_sys != Some(sys)
                    {
                        last_sys = Some(sys);
                        let (x, y) = compute_docked_position(&app, sys, guide_w, guide_h);
                        let _ = win.set_position(LogicalPosition::new(x, y));
                    }
                    std::thread::sleep(Duration::from_millis(150));
                }
            })
            .ok();
    }

    pub fn stop_follower() {
        FOLLOWER_GEN.fetch_add(1, Ordering::SeqCst);
    }
}

#[tauri::command]
pub fn open_disk_access_guide_window(
    app: tauri::AppHandle,
    mode: Option<String>,
) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let width = 340.0;
        let height = 516.0;
        let resolved_mode = match mode.as_deref() {
            Some("accessibility") => "accessibility",
            _ => "disk",
        };
        if let Some(existing) = app.get_webview_window("disk-access-guide") {
            let _ = existing.emit("permission-guide-mode", resolved_mode);
            let _ = existing.show();
            let _ = existing.set_always_on_top(true);
            let _ = existing.set_focus();
            #[cfg(target_os = "macos")]
            macos_settings_dock::spawn_follower(app.clone(), width, height);
            return Ok(());
        }

        let url_path = format!("index.html#/disk-access-guide?mode={resolved_mode}");

        let mut builder = tauri::WebviewWindowBuilder::new(
            &app,
            "disk-access-guide",
            tauri::WebviewUrl::App(url_path.into()),
        )
        .title("Nalu Permission Guide")
        .inner_size(width, height)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true);

        // Snap directly beside System Settings if already visible; otherwise place near center-right
        // and let the follower thread snap immediately once System Settings finishes opening.
        #[cfg(target_os = "macos")]
        let initial_pos = macos_settings_dock::find_system_settings_bounds()
            .map(|sys| macos_settings_dock::compute_docked_position(&app, sys, width, height));
        #[cfg(not(target_os = "macos"))]
        let initial_pos: Option<(f64, f64)> = None;

        if let Some((x, y)) = initial_pos {
            builder = builder.position(x, y);
        } else if let Ok(Some(monitor)) = app.primary_monitor() {
            let scale = monitor.scale_factor();
            let screen_w = monitor.size().width as f64 / scale;
            let screen_h = monitor.size().height as f64 / scale;
            let origin_x = monitor.position().x as f64 / scale;
            let origin_y = monitor.position().y as f64 / scale;
            let x = origin_x + (screen_w / 2.0 + 180.0).min(screen_w - width - 24.0);
            let y = origin_y + ((screen_h - height) / 2.0).max(60.0);
            builder = builder.position(x, y);
        }

        let win = builder.build().map_err(|e| e.to_string())?;
        let _ = win.show();
        let _ = win.set_focus();

        #[cfg(target_os = "macos")]
        macos_settings_dock::spawn_follower(app.clone(), width, height);
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, mode);
    }
    Ok(())
}

#[tauri::command]
pub fn close_disk_access_guide_window(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    macos_settings_dock::stop_follower();
    #[cfg(desktop)]
    {
        if let Some(existing) = app.get_webview_window("disk-access-guide") {
            let _ = existing.close();
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
    }
    Ok(())
}

#[tauri::command]
pub fn relaunch_app(app: tauri::AppHandle) {
    app.restart();
}

#[tauri::command]
pub fn open_full_disk_access_settings(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let status = std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Unable to open Full Disk Access settings".into());
        }
        let _ = open_disk_access_guide_window(app, Some("disk".to_string()));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
    }
    Ok(())
}

#[cfg(desktop)]
struct Capture {
    content: String,
    content_type: &'static str,
    image_bytes: Option<Vec<u8>>,
    fingerprint: String,
}

#[cfg(desktop)]
fn capture() -> Result<Option<Capture>, String> {
    let refs = clipboard::read_clipboard_file_references_impl()?;
    if !refs.is_empty() {
        // Container URLs can be unreadable while the provider offers a usable bitmap.
        // Keep ordinary files as references; use the bitmap fallback only for one image.
        if refs.len() == 1
            && refs[0].is_image
            && std::fs::File::open(&refs[0].path).is_err()
            && let Ok(mut cb) = arboard::Clipboard::new()
            && let Ok(image) = cb.get_image()
        {
            return bitmap_capture(image).map(Some);
        }
        let kind = if refs.len() == 1 && refs[0].is_image {
            "image_file"
        } else {
            "file"
        };
        let content = refs
            .into_iter()
            .map(|r| r.path)
            .collect::<Vec<_>>()
            .join("\n");
        return Ok(Some(Capture {
            fingerprint: format!("{kind}:{content}"),
            content,
            content_type: kind,
            image_bytes: None,
        }));
    }
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    match cb.get_image() {
        Ok(image) => {
            return bitmap_capture(image).map(Some);
        }
        Err(arboard::Error::ContentNotAvailable) => {}
        Err(e) => return Err(format!("read clipboard image: {e}")),
    }
    match cb.get_text() {
        Ok(content) if !content.is_empty() => {
            // Retain compatibility with applications which copy paths as plain text.
            let paths = content.lines().map(str::trim).collect::<Vec<_>>();
            let is_file = !paths.is_empty()
                && paths.iter().all(|p| {
                    (std::path::Path::new(p).is_absolute() || p.starts_with("file://"))
                        && std::path::Path::new(&clipboard::normalize_file_path(p)).exists()
                });
            let kind = if is_file { "file" } else { "text" };
            Ok(Some(Capture {
                fingerprint: format!("{kind}:{content}"),
                content,
                content_type: kind,
                image_bytes: None,
            }))
        }
        Ok(_) | Err(arboard::Error::ContentNotAvailable) => Ok(None),
        Err(e) => Err(format!("read clipboard text: {e}")),
    }
}

#[cfg(desktop)]
fn bitmap_capture(image: arboard::ImageData<'_>) -> Result<Capture, String> {
    let fingerprint = pixel_fingerprint(image.width, image.height, &image.bytes);
    let width = u32::try_from(image.width).map_err(|e| e.to_string())?;
    let height = u32::try_from(image.height).map_err(|e| e.to_string())?;
    let mut bytes = std::io::Cursor::new(Vec::new());
    let rgba = image::RgbaImage::from_raw(width, height, image.bytes.into_owned())
        .ok_or("Invalid clipboard image dimensions")?;
    rgba.write_to(&mut bytes, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    Ok(Capture {
        content: String::new(),
        content_type: "image",
        image_bytes: Some(bytes.into_inner()),
        fingerprint,
    })
}

#[cfg(desktop)]
fn pixel_fingerprint(width: usize, height: usize, rgba: &[u8]) -> String {
    let mut hash = blake3::Hasher::new();
    hash.update(&(width as u64).to_le_bytes());
    hash.update(&(height as u64).to_le_bytes());
    hash.update(rgba);
    hash.finalize().to_hex().to_string()
}

#[cfg(target_os = "macos")]
fn change_count() -> Option<isize> {
    Some(objc2_app_kit::NSPasteboard::generalPasteboard().changeCount())
}
#[cfg(all(desktop, not(target_os = "macos")))]
fn change_count() -> Option<isize> {
    None
}

#[cfg(desktop)]
fn monitor(app: tauri::AppHandle) {
    let mut revision = 0;
    let mut last_count = None;
    let mut last_fingerprint = String::new();
    let mut failures = 0;
    loop {
        std::thread::sleep(Duration::from_millis(200));
        let (enabled, current_revision) = match CONTROL.lock() {
            Ok(c) => (c.enabled, c.revision),
            Err(_) => return,
        };
        if !enabled {
            continue;
        }
        if revision != current_revision {
            revision = current_revision;
            last_count = None;
            last_fingerprint.clear();
            failures = 0;
        }
        // Release Objective-C autoreleased objects on every iteration of the long-lived thread.
        objc_capture_iteration(
            &app,
            revision,
            &mut last_count,
            &mut last_fingerprint,
            &mut failures,
        );
    }
}

#[cfg(desktop)]
fn objc_capture_iteration(
    app: &tauri::AppHandle,
    revision: u64,
    last_count: &mut Option<isize>,
    last_fingerprint: &mut String,
    failures: &mut u8,
) {
    #[cfg(target_os = "macos")]
    objc2::rc::autoreleasepool(|_| {
        capture_iteration(app, revision, last_count, last_fingerprint, failures)
    });
    #[cfg(not(target_os = "macos"))]
    capture_iteration(app, revision, last_count, last_fingerprint, failures);
}

#[cfg(desktop)]
fn capture_iteration(
    app: &tauri::AppHandle,
    revision: u64,
    last_count: &mut Option<isize>,
    last_fingerprint: &mut String,
    failures: &mut u8,
) {
    let count = change_count();
    if count.is_some() && count == *last_count {
        return;
    }
    let result = capture();
    #[cfg(target_os = "macos")]
    let result = match result {
        Ok(None)
            if objc2_app_kit::NSPasteboard::generalPasteboard()
                .types()
                .is_some_and(|types| !types.is_empty()) =>
        {
            Err("Clipboard provider has not supplied readable file, image or text data".to_string())
        }
        other => other,
    };
    // Do not persist mixed data if the clipboard changed between its representations.
    if count != change_count() {
        *failures = 0;
        return;
    }
    let Ok(control) = CONTROL.lock() else { return };
    if !control.enabled || control.revision != revision {
        return;
    }
    let saved = result.and_then(|snapshot| {
        let Some(snapshot) = snapshot else {
            last_fingerprint.clear();
            return Ok(());
        };
        // macOS changeCount records repeated copies too; other OSes use full-content fingerprints.
        if count.is_none() && snapshot.fingerprint == *last_fingerprint {
            return Ok(());
        }
        let content = match snapshot.image_bytes {
            Some(bytes) => clipboard::save_clipboard_image_bytes(app, &bytes)?,
            None => snapshot.content,
        };
        let entry: ClipboardEntry =
            clipboard::add_clipboard_entry(content, Some(snapshot.content_type.into()))?;
        *last_fingerprint = snapshot.fingerprint;
        app.emit("clipboard-history-changed", entry)
            .map_err(|e| e.to_string())?;
        Ok(())
    });
    match saved {
        Ok(()) => {
            *last_count = count;
            *failures = 0;
        }
        Err(e) => {
            *failures = failures.saturating_add(1);
            // Retry delayed providers/write failures, then wait for the next macOS change.
            if *failures <= 3 {
                tracing::warn!("[clipboard] capture failed (attempt {}): {}", failures, e);
            }
            if *failures >= 3 {
                *last_count = count;
                if count.is_some() {
                    *failures = 0;
                }
            }
        }
    }
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;
    #[test]
    fn same_dimensions_different_pixels_are_distinct() {
        assert_ne!(
            pixel_fingerprint(1, 1, &[0, 0, 0, 255]),
            pixel_fingerprint(1, 1, &[255, 0, 0, 255])
        );
        assert_eq!(
            pixel_fingerprint(1, 1, &[0, 0, 0, 255]),
            pixel_fingerprint(1, 1, &[0, 0, 0, 255])
        );
        assert_ne!(
            pixel_fingerprint(1, 2, &[0; 8]),
            pixel_fingerprint(2, 1, &[0; 8])
        );
    }
}
