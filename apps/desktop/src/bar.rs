use tauri::{AppHandle, Manager, PhysicalPosition, WebviewWindow};

pub const BAR: &str = "bar";

const BOTTOM_MARGIN: f64 = 72.0;

pub fn prepare(app: &AppHandle) {
    #[cfg(target_os = "linux")]
    if let Some(Ok(window)) = app.get_webview_window(BAR).map(|bar| bar.gtk_window()) {
        use gtk::prelude::GtkWindowExt;
        window.set_focus_on_map(false);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = app;
}

pub fn set_visible(app: &AppHandle, visible: bool) {
    let handle = app.clone();
    let change = move || match handle.get_webview_window(BAR) {
        Some(bar) if visible => show(&handle, &bar),
        Some(bar) => {
            let _ = bar.hide();
        }
        None => {}
    };
    if let Err(error) = app.run_on_main_thread(change) {
        eprintln!("speechify: could not change the bar: {error}");
    }
}

fn show(app: &AppHandle, bar: &WebviewWindow) {
    let position = bottom_centre(app);
    if let Some(position) = position {
        let _ = bar.set_position(position);
    }
    let _ = bar.show();
    let _ = bar.set_ignore_cursor_events(true);
    #[cfg(windows)]
    if let Some(position) = position {
        let _ = bar.set_position(position);
    }
}

fn bottom_centre(app: &AppHandle) -> Option<PhysicalPosition<i32>> {
    let under_cursor = app
        .cursor_position()
        .ok()
        .and_then(|cursor| app.monitor_from_point(cursor.x, cursor.y).ok().flatten());
    let monitor = under_cursor.or_else(|| app.primary_monitor().ok().flatten())?;
    let (width, height) = configured_size(app)?;
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let left = f64::from(area.position.x) + (f64::from(area.size.width) - width * scale) / 2.0;
    let top = f64::from(area.position.y) + f64::from(area.size.height) - (height + BOTTOM_MARGIN) * scale;
    Some(PhysicalPosition::new(left.round() as i32, top.round() as i32))
}

fn configured_size(app: &AppHandle) -> Option<(f64, f64)> {
    let windows = &app.config().app.windows;
    let bar = windows.iter().find(|window| window.label == BAR)?;
    Some((bar.width, bar.height))
}

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri passes the app handle by value")]
pub fn set_bar(app: AppHandle, visible: bool) {
    set_visible(&app, visible);
}
