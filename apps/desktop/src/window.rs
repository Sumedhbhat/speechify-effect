use tauri::{AppHandle, Manager, WebviewWindow, Window, WindowEvent};

pub const MAIN: &str = "main";

pub fn name_windows(app: &AppHandle) -> tauri::Result<()> {
    let name = &app.package_info().name;
    for (label, title) in [(MAIN, name.clone()), (crate::bar::BAR, format!("{name} bar"))] {
        if let Some(window) = app.get_webview_window(label) {
            window.set_title(&title)?;
        }
    }
    Ok(())
}

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn hide_main_instead_of_closing(window: &Window, event: &WindowEvent) {
    if let (MAIN, WindowEvent::CloseRequested { api, .. }) = (window.label(), event) {
        api.prevent_close();
        let _ = window.hide();
    }
}

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri passes the window by value")]
pub fn show_window(window: WebviewWindow) -> Result<(), String> {
    if window.label() != MAIN {
        return Err("Only the main window can bring itself forward.".into());
    }
    show(window.app_handle());
    Ok(())
}

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri passes the window by value")]
pub fn open_permission_settings(window: WebviewWindow, permission: &str) -> Result<(), String> {
    if window.label() != MAIN {
        return Err("Only the main window can open System Settings.".into());
    }
    let pane = match permission {
        "Accessibility" => "Privacy_Accessibility",
        "Microphone" => "Privacy_Microphone",
        _ => return Err(format!("Speechify does not ask for {permission} permission.")),
    };
    open_settings(&format!(
        "x-apple.systempreferences:com.apple.preference.security?{pane}"
    ))
}

#[cfg(target_os = "macos")]
fn open_settings(page: &str) -> Result<(), String> {
    let status = std::process::Command::new("/usr/bin/open")
        .arg(page)
        .status()
        .map_err(|error| error.to_string())?;
    if status.success() { Ok(()) } else { Err(format!("open stopped with {status}")) }
}

#[cfg(not(target_os = "macos"))]
fn open_settings(_: &str) -> Result<(), String> {
    Err("Only macOS asks for this permission.".into())
}
