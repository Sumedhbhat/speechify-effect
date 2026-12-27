#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bar;
mod process;
mod sidecar;
mod tray;
mod updates;
mod window;

use tauri::{AppHandle, RunEvent};

fn main() {
    let context = tauri::generate_context!();
    if std::env::args_os().any(|argument| argument == "--version") {
        println!("speechify {}", context.package_info().version);
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| window::show(app)))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            sidecar::send,
            sidecar::sidecar_exit,
            bar::set_bar,
            updates::release_page,
            updates::download_update,
            updates::install_update,
            window::open_permission_settings,
            window::show_window
        ])
        .on_window_event(window::hide_main_instead_of_closing)
        .setup(|app| {
            window::name_windows(app.handle())?;
            tray::install(app.handle())?;
            bar::prepare(app.handle());
            if let Err(error) = sidecar::spawn(app.handle()) {
                eprintln!("speechify: could not start the dictation program: {error}");
            }
            Ok(())
        })
        .build(context)
        .expect("Speechify could not start its window")
        .run(|app, event| on_run_event(app, &event));
}

fn on_run_event(app: &AppHandle, event: &RunEvent) {
    match event {
        RunEvent::Exit => sidecar::stop(app),
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => window::show(app),
        _ => {}
    }
}
