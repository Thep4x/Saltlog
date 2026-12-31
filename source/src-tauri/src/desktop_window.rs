use crate::{app_dir, archive::replace_file, local_preferences::startup_theme};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path, sync::Mutex};
use tauri::{window::Color, AppHandle, LogicalSize, Manager, Theme, Window, WindowEvent};

pub(crate) const FILE: &str = "window-size.json";

#[derive(Clone, Copy, Deserialize, Serialize)]
struct WindowSize {
    width: f64,
    height: f64,
    #[serde(default)]
    maximized: bool,
}

#[derive(Default)]
pub(crate) struct LastWindowSize {
    size: Mutex<Option<WindowSize>>,
}

fn config(window: &Window) -> &tauri::utils::config::WindowConfig {
    window
        .config()
        .app
        .windows
        .iter()
        .find(|entry| entry.label == window.label())
        .expect("missing main window configuration")
}

fn initial_size(window: &Window) -> WindowSize {
    let config = config(window);
    WindowSize {
        width: config.width,
        height: config.height,
        maximized: false,
    }
}

fn persist(window: &Window, size: WindowSize) -> Result<(), String> {
    let path = app_dir(window.app_handle())?.join(FILE);
    replace_file(
        &path,
        &serde_json::to_string(&size).map_err(|err| err.to_string())?,
    )
    .map_err(|err| err.to_string())
}

fn theme_background(theme: &str) -> Color {
    // Keep the native background in sync with the palettes in styles.css.
    match theme {
        "dark" => Color(0x3e, 0x42, 0x4a, 255),
        "business" => Color(0xf7, 0xf9, 0xfc, 255),
        "pinkblue" => Color(0xfc, 0xf8, 0xfa, 255),
        _ => Color(0xfb, 0xfa, 0xf7, 255),
    }
}

#[cfg(windows)]
pub(crate) fn set_title_theme(
    window: &Window,
    theme: &str,
    follow_system: bool,
) -> tauri::Result<()> {
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_CAPTION_COLOR, DWMWA_COLOR_DEFAULT, DWMWA_TEXT_COLOR,
    };

    if window.label() != "main" {
        return Ok(());
    }
    let hwnd = window.hwnd()?.0;
    let colorref = |Color(red, green, blue, _)| u32::from_le_bytes([red, green, blue, 0]);
    let set_color = |attribute: i32, color: u32| {
        // DWM reads a COLORREF for the duration of this call.
        unsafe {
            DwmSetWindowAttribute(
                hwnd,
                attribute as u32,
                std::ptr::from_ref(&color).cast(),
                std::mem::size_of::<u32>() as u32,
            ) >= 0
        }
    };
    if set_color(DWMWA_CAPTION_COLOR, colorref(theme_background(theme))) {
        let text = match theme {
            "dark" => Color(0xf1, 0xf3, 0xf6, 255),
            "business" => Color(0x16, 0x22, 0x35, 255),
            "pinkblue" => Color(0x2b, 0x26, 0x38, 255),
            _ => Color(0x1f, 0x23, 0x28, 255),
        };
        if set_color(DWMWA_TEXT_COLOR, colorref(text)) {
            return Ok(());
        }
        set_color(DWMWA_CAPTION_COLOR, DWMWA_COLOR_DEFAULT);
    }
    // Custom caption colors need Windows 11. Use the native light/dark mode on older releases.
    window.set_theme(if follow_system {
        None
    } else if theme == "dark" {
        Some(Theme::Dark)
    } else {
        Some(Theme::Light)
    })
}

pub(crate) fn restore_and_show(app: &AppHandle, show_window: bool) -> tauri::Result<()> {
    let Some(webview) = app.get_webview_window("main") else {
        return Ok(());
    };
    let window = webview.as_ref().window();
    let dir = app_dir(app);
    let preference = dir.as_ref().ok().and_then(|dir| startup_theme(dir));
    let preference = preference.as_deref().unwrap_or("system");
    let theme = match preference {
        "system" if matches!(window.theme(), Ok(Theme::Dark)) => "dark",
        "system" => "light",
        theme => theme,
    };
    if let Err(err) = webview.set_background_color(Some(theme_background(theme))) {
        eprintln!("无法设置桌面窗口启动背景: {err}");
    }
    if let Err(err) = dir.and_then(|dir| restore(&window, &dir)) {
        eprintln!("无法恢复桌面窗口尺寸: {err}");
    }
    #[cfg(windows)]
    if let Err(err) = set_title_theme(&window, theme, preference == "system") {
        eprintln!("无法设置桌面窗口标题栏主题: {err}");
    }
    if show_window {
        window.show()?;
    }
    Ok(())
}

fn clamp_size(window: &Window, size: WindowSize) -> WindowSize {
    let cfg = config(window);
    let min_width = cfg.min_width.unwrap_or(1.0);
    let min_height = cfg.min_height.unwrap_or(1.0);
    let mut width = size.width.max(min_width);
    let mut height = size.height.max(min_height);
    if let Some(monitor) = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())
    {
        let scale = monitor.scale_factor();
        if scale.is_finite() && scale > 0.0 {
            let work = monitor.work_area().size.to_logical::<f64>(scale);
            if work.width.is_finite()
                && work.height.is_finite()
                && work.width > 0.0
                && work.height > 0.0
            {
                let (frame_w, frame_h) = match (window.outer_size(), window.inner_size()) {
                    (Ok(outer), Ok(inner)) => (
                        outer.width.saturating_sub(inner.width) as f64 / scale,
                        outer.height.saturating_sub(inner.height) as f64 / scale,
                    ),
                    _ => (0.0, 0.0),
                };
                let available_w = (work.width - frame_w).floor().max(1.0);
                let available_h = (work.height - frame_h).floor().max(1.0);
                let _ = window.set_min_size(Some(LogicalSize::new(
                    min_width.min(available_w),
                    min_height.min(available_h),
                )));
                width = width.min(available_w);
                height = height.min(available_h);
            }
        }
    }
    WindowSize {
        width,
        height,
        maximized: size.maximized,
    }
}

fn restore(window: &Window, dir: &Path) -> Result<(), String> {
    let saved = fs::read(dir.join(FILE))
        .ok()
        .and_then(|raw| serde_json::from_slice::<WindowSize>(&raw).ok())
        .filter(|s| s.width.is_finite() && s.height.is_finite() && s.width > 0.0 && s.height > 0.0);
    let size = clamp_size(window, saved.unwrap_or_else(|| initial_size(window)));
    window
        .set_size(LogicalSize::new(size.width, size.height))
        .map_err(|err| err.to_string())?;
    if config(window).center {
        window.center().map_err(|err| err.to_string())?;
    }
    if size.maximized {
        window.maximize().map_err(|err| err.to_string())?;
    }
    *window
        .state::<LastWindowSize>()
        .size
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some(size);
    Ok(())
}

pub(crate) fn track(window: &Window, event: &WindowEvent) {
    if window.label() != "main"
        || !matches!(
            event,
            WindowEvent::Resized(..) | WindowEvent::CloseRequested { .. }
        )
    {
        return;
    }
    let state = window.state::<LastWindowSize>();
    let mut last = state.size.lock().unwrap_or_else(|e| e.into_inner());
    if matches!(window.is_minimized(), Ok(false)) && matches!(window.is_fullscreen(), Ok(false)) {
        if let Ok(maximized) = window.is_maximized() {
            if maximized {
                last.get_or_insert_with(|| initial_size(window)).maximized = true;
            } else if let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) {
                if size.width > 0 && size.height > 0 && scale.is_finite() && scale > 0.0 {
                    let size = size.to_logical::<f64>(scale);
                    *last = Some(WindowSize {
                        width: size.width,
                        height: size.height,
                        maximized: false,
                    });
                }
            }
        }
    }
    let save = *last;
    drop(last);
    if matches!(event, WindowEvent::CloseRequested { .. }) {
        if let Some(size) = save {
            if let Err(err) = persist(window, size) {
                eprintln!("无法保存桌面窗口尺寸: {err}");
            }
        }
    }
}

pub(crate) fn reset(app: &AppHandle) -> Result<(), String> {
    let webview = app.get_webview_window("main").ok_or("找不到主窗口")?;
    let window = webview.as_ref().window();
    if window.is_fullscreen().map_err(|err| err.to_string())? {
        window
            .set_fullscreen(false)
            .map_err(|err| err.to_string())?;
    }
    if window.is_maximized().map_err(|err| err.to_string())? {
        window.unmaximize().map_err(|err| err.to_string())?;
    }
    let size = clamp_size(&window, initial_size(&window));
    window
        .set_size(LogicalSize::new(size.width, size.height))
        .map_err(|err| err.to_string())?;
    *window
        .state::<LastWindowSize>()
        .size
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some(size);
    window.center().map_err(|err| err.to_string())?;
    persist(&window, size)
}
