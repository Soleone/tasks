#[cfg(target_os = "android")]
mod android_backend;
#[cfg(target_os = "android")]
mod android_images;
#[cfg(desktop)]
mod global_hotkeys;
#[cfg(target_os = "ios")]
mod ios_files;
#[cfg(target_os = "linux")]
mod linux_launcher;

use std::io::Write;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

/// Which Tasks home to open, kept in the app's own storage beside the window's size and position.
fn pointer_path(app: &AppHandle) -> Result<PathBuf, String> {
    let config = app
        .path()
        .app_config_dir()
        .map_err(|error| error.to_string())?;
    Ok(config.join("home.json"))
}

/// The remembered Tasks home, or none on a first launch.
#[tauri::command]
fn home_pointer_read(app: AppHandle) -> Result<Option<String>, String> {
    let path = pointer_path(&app)?;
    let text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Could not read {}: {error}", path.display())),
    };
    serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|value| value.get("home")?.as_str().map(str::to_string))
        .filter(|home| !home.trim().is_empty())
        .map(Some)
        .ok_or_else(|| {
            format!(
                "{} is damaged; choose the Tasks home again.",
                path.display()
            )
        })
}

/// Remembers the Tasks home, replacing the pointer whole so a crash never leaves half of it.
#[tauri::command]
fn home_pointer_write(app: AppHandle, home: String) -> Result<(), String> {
    let path = pointer_path(&app)?;
    let folder = path.parent().ok_or("The app has no config folder.")?;
    std::fs::create_dir_all(folder).map_err(|error| error.to_string())?;
    let stage = folder.join("home.json.preparing");
    let bytes = serde_json::to_vec(&serde_json::json!({ "home": home }))
        .map_err(|error| error.to_string())?;
    let mut file = std::fs::File::create(&stage).map_err(|error| error.to_string())?;
    file.write_all(&bytes)
        .and_then(|()| file.sync_all())
        .map_err(|error| error.to_string())?;
    drop(file);
    std::fs::rename(&stage, &path).map_err(|error| error.to_string())
}

/// Shows the remembered Tasks home, or its exports folder, in the file manager; no other path
/// can be opened this way.
#[cfg(desktop)]
#[tauri::command]
fn home_reveal(app: AppHandle, exports: bool) -> Result<(), String> {
    let home = home_pointer_read(app)?.ok_or("No Tasks home is open.")?;
    let folder = if exports {
        PathBuf::from(&home).join("exports").display().to_string()
    } else {
        home
    };
    #[cfg(target_os = "windows")]
    let opener = "explorer";
    #[cfg(target_os = "macos")]
    let opener = "open";
    #[cfg(target_os = "linux")]
    let opener = "xdg-open";
    std::process::Command::new(opener)
        .arg(&folder)
        .spawn()
        .map(drop)
        .map_err(|error| format!("Could not open {folder}: {error}"))
}

/// Hands a web link from a task's notes to the system browser. Notes can come from agents and
/// other devices, so nothing but a plain http(s) address is passed on.
#[cfg(desktop)]
#[tauri::command]
fn link_open(url: String) -> Result<(), String> {
    let web = url.starts_with("https://") || url.starts_with("http://");
    if !web || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Only web links can be opened.".into());
    }
    #[cfg(target_os = "windows")]
    let mut opener = {
        // Not explorer: it opens Documents for some addresses with a query.
        let mut opener = std::process::Command::new("rundll32");
        opener.arg("url.dll,FileProtocolHandler");
        opener
    };
    #[cfg(target_os = "macos")]
    let mut opener = std::process::Command::new("open");
    #[cfg(target_os = "linux")]
    let mut opener = std::process::Command::new("xdg-open");
    opener
        .arg(&url)
        .spawn()
        .map(drop)
        .map_err(|error| format!("Could not open {url}: {error}"))
}

/// Where agents find the CLI: the copy the app runs as its backend, or the one an AppImage keeps
/// outside itself.
#[cfg(desktop)]
#[tauri::command]
fn cli_path() -> Option<String> {
    #[cfg(target_os = "linux")]
    {
        if let Some(path) = linux_launcher::cli_outside_appimage() {
            return Some(path.display().to_string());
        }
    }
    let name = if cfg!(windows) {
        "tasks-cli.exe"
    } else {
        "tasks-cli"
    };
    let path = std::env::current_exe().ok()?.with_file_name(name);
    path.exists().then(|| path.display().to_string())
}

// WebKitGTK can deliver a paste event without the image data on the system clipboard.
#[cfg(target_os = "linux")]
#[tauri::command]
fn clipboard_image() -> Result<tauri::ipc::Response, String> {
    let clipboard = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
    let bytes = match clipboard.wait_for_image() {
        Some(image) => image
            .save_to_bufferv("png", &[])
            .map_err(|error| error.to_string())?,
        None => Vec::new(),
    };
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    #[cfg(desktop)]
    let builder = builder
        // First, so a second launch hands over before anything else starts.
        .plugin(tauri_plugin_single_instance::init(
            global_hotkeys::second_launch,
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Not decorations or visibility: Linux drops decorations in setup and the window always shows.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&[global_hotkeys::QUICK_CAPTURE_LABEL])
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::POSITION
                        | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                )
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            home_pointer_read,
            home_pointer_write,
            home_reveal,
            cli_path,
            link_open,
            #[cfg(target_os = "linux")]
            clipboard_image,
            global_hotkeys::global_hotkeys_set,
            global_hotkeys::hyprland_launcher,
            global_hotkeys::quick_capture_hide,
            global_hotkeys::quick_capture_resize,
            global_hotkeys::quick_capture_open_main
        ]);

    #[cfg(target_os = "android")]
    let builder = builder
        .manage(android_backend::Backends::default())
        .plugin(android_images::init())
        .invoke_handler(tauri::generate_handler![
            home_pointer_read,
            home_pointer_write,
            android_backend::backend_start,
            android_backend::backend_write,
            android_backend::backend_kill,
            android_images::image_pick,
            android_images::capture_take,
            android_images::image_share,
        ]);

    #[cfg(target_os = "ios")]
    let builder = builder
        .register_uri_scheme_protocol("tasksfs", |context, request| {
            let (status, body) = match context.app_handle().path().document_dir() {
                Ok(documents) => ios_files::serve(&documents, request.body()),
                Err(error) => (500, error.to_string().into_bytes()),
            };
            tauri::http::Response::builder()
                .status(status)
                // The page's worker asks from the app's own scheme, another origin.
                .header("Access-Control-Allow-Origin", "*")
                .body(body)
                .unwrap()
        })
        .invoke_handler(tauri::generate_handler![
            home_pointer_read,
            home_pointer_write
        ]);

    let context = tauri::generate_context!();
    #[cfg(desktop)]
    let mut context = context;
    #[cfg(desktop)]
    let quick_capture_launch = std::env::args_os().any(|arg| arg == "--new-task");
    #[cfg(desktop)]
    if quick_capture_launch {
        if let Some(main) = context
            .config_mut()
            .app
            .windows
            .iter_mut()
            .find(|window| window.label == "main")
        {
            main.visible = false;
        }
    }

    builder
        .setup(move |app| {
            #[cfg(target_os = "linux")]
            app.get_webview_window("main")
                .expect("main window should exist")
                .set_decorations(false)?;
            #[cfg(target_os = "linux")]
            linux_launcher::register(app.package_info().version.to_string());

            #[cfg(desktop)]
            {
                global_hotkeys::setup_quick_capture(app)?;
                if quick_capture_launch {
                    global_hotkeys::open_quick_capture(app.handle());
                }
                // Closing the main window exits the app even while the hidden overlay exists.
                let app_handle = app.handle().clone();
                app.get_webview_window("main")
                    .expect("main window should exist")
                    .on_window_event(move |event| {
                        if let tauri::WindowEvent::Destroyed = event {
                            app_handle.exit(0);
                        }
                    });
            }

            #[cfg(debug_assertions)]
            if let Some(window) = app
                .get_webview_window("main")
                .filter(|window| window.is_visible().unwrap_or(false))
            {
                window.open_devtools();
            }

            let _ = app;
            Ok(())
        })
        .run(context)
        .expect("error while running Tasks");
}
