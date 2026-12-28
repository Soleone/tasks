//! Global hotkeys: one brings Tasks forward from any app, the other opens the floating
//! quick-capture overlay without pulling the main window forward. Hyprland keeps global keys for
//! its own binds, so there the binds launch Tasks again and the running instance handles the
//! launch (`--new-task` for quick capture).

use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub const QUICK_CAPTURE_LABEL: &str = "quick-capture";
const QUICK_CAPTURE_TITLE: &str = "Tasks Quick Capture";
const QUICK_CAPTURE_WIDTH: f64 = 620.0;
const QUICK_CAPTURE_INITIAL_HEIGHT: f64 = 120.0;
const QUICK_CAPTURE_MIN_HEIGHT: f64 = 80.0;
const QUICK_CAPTURE_MAX_HEIGHT: f64 = 560.0;

fn hyprland() -> bool {
    std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some()
}

fn hyprland_focus_title(title: &str, floating: bool) {
    if !hyprland() {
        return;
    }
    let target = format!("title:^{title}$");
    let mut command = std::process::Command::new("hyprctl");
    if floating {
        command.args([
            "--batch",
            &format!("dispatch setfloating {target}; dispatch focuswindow {target}"),
        ]);
    } else {
        command.args(["dispatch", "focuswindow", &target]);
    }
    let _ = command.spawn();
}

/// Pre-creates the hidden quick-capture overlay so the global hotkey shows it immediately.
pub fn setup_quick_capture(app: &tauri::App) -> tauri::Result<()> {
    let window = tauri::WebviewWindowBuilder::new(
        app,
        QUICK_CAPTURE_LABEL,
        WebviewUrl::App("index.html?window=quick-capture".into()),
    )
    .title(QUICK_CAPTURE_TITLE)
    .inner_size(QUICK_CAPTURE_WIDTH, QUICK_CAPTURE_INITIAL_HEIGHT)
    .resizable(false)
    .decorations(false)
    .always_on_top(true)
    .visible_on_all_workspaces(true)
    .skip_taskbar(true)
    .visible(false)
    .center()
    .build()?;

    let hide_window = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = hide_window.hide();
        }
    });
    Ok(())
}

/// Places the overlay centered horizontally and near the upper third of the monitor under the
/// cursor (falling back to the current monitor or system center).
fn position_quick_capture(app: &AppHandle, window: &tauri::WebviewWindow) {
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|cursor| {
            window.available_monitors().ok()?.into_iter().find(|m| {
                let pos = m.position();
                let size = m.size();
                cursor.x >= pos.x as f64
                    && cursor.x < (pos.x + size.width as i32) as f64
                    && cursor.y >= pos.y as f64
                    && cursor.y < (pos.y + size.height as i32) as f64
            })
        })
        .or_else(|| window.current_monitor().ok().flatten());

    if let Some(monitor) = monitor {
        let scale = monitor.scale_factor();
        let pos = monitor.position();
        let size = monitor.size();
        let width_px = (QUICK_CAPTURE_WIDTH * scale).round() as i32;
        let x = pos.x + ((size.width as i32 - width_px) / 2).max(0);
        let y = pos.y + (size.height as f64 * 0.22).round() as i32;
        let _ = window.set_position(PhysicalPosition::new(x, y));
    } else {
        let _ = window.center();
    }
}

fn present(window: &tauri::WebviewWindow) {
    #[cfg(target_os = "linux")]
    if let Ok(gtk_window) = window.gtk_window() {
        use gtk::prelude::{GtkWindowExt, WidgetExt};
        // Tao queues show(), then its focus call checks visibility before that queue runs.
        gtk_window.show_all();
        gtk_window.present();
        return;
    }

    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// Shows and focuses the floating quick-capture overlay without bringing the main window forward.
pub fn open_quick_capture(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(QUICK_CAPTURE_LABEL) {
        position_quick_capture(app, &window);
        present(&window);
        hyprland_focus_title(QUICK_CAPTURE_TITLE, true);
        let _ = app.emit_to(QUICK_CAPTURE_LABEL, "quick-capture:open", ());
    }
}

fn bring_forward(app: &AppHandle, create: bool) {
    let app = app.clone();
    let _ = app.clone().run_on_main_thread(move || {
        if create {
            open_quick_capture(&app);
            return;
        }
        if let Some(window) = app.get_webview_window("main") {
            present(&window);
        }
        // Hyprland ignores an app asking for focus by default, but obeys its own dispatcher.
        hyprland_focus_title("Tasks", false);
    });
}

/// A second launch, from a Hyprland bind or the app menu, hands over to the running instance.
pub fn second_launch(app: &AppHandle, args: Vec<String>, _cwd: String) {
    bring_forward(app, args.iter().any(|arg| arg == "--new-task"));
}

/// Hides the quick-capture overlay so focus returns to the previous app.
#[tauri::command]
pub fn quick_capture_hide(app: AppHandle) {
    if let Some(window) = app.get_webview_window(QUICK_CAPTURE_LABEL) {
        let _ = window.hide();
    }
}

/// Resizes the quick-capture overlay vertically to fit its current content.
#[tauri::command]
pub fn quick_capture_resize(app: AppHandle, height: f64) {
    if !height.is_finite() {
        return;
    }
    let clamped = height.clamp(QUICK_CAPTURE_MIN_HEIGHT, QUICK_CAPTURE_MAX_HEIGHT);
    if let Some(window) = app.get_webview_window(QUICK_CAPTURE_LABEL) {
        let _ = window.set_size(LogicalSize::new(QUICK_CAPTURE_WIDTH, clamped));
    }
}

/// Hides the overlay and brings the main Tasks window forward (e.g. when no home is open yet).
#[tauri::command]
pub fn quick_capture_open_main(app: AppHandle) {
    quick_capture_hide(app.clone());
    bring_forward(&app, false);
}

/// What Hyprland binds should run, or none when Tasks registers its own hotkeys.
#[tauri::command]
pub fn hyprland_launcher() -> Option<String> {
    if !hyprland() {
        return None;
    }
    std::env::var("APPIMAGE").ok().or_else(|| {
        std::env::current_exe()
            .ok()
            .map(|exe| exe.display().to_string())
    })
}

/// Replaces the registered hotkeys; a missing one is off.
#[tauri::command]
pub fn global_hotkeys_set(
    app: AppHandle,
    focus: Option<String>,
    create: Option<String>,
) -> Result<(), String> {
    let hotkeys = app.global_shortcut();
    hotkeys
        .unregister_all()
        .map_err(|error| error.to_string())?;
    for (hotkey, opens_capture) in [(focus, false), (create, true)] {
        let Some(hotkey) = hotkey else { continue };
        hotkeys
            .on_shortcut(hotkey.as_str(), move |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    bring_forward(app, opens_capture);
                }
            })
            .map_err(|_| hotkey)?;
    }
    Ok(())
}
