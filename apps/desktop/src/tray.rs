use crate::window;
use tauri::Wry;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Result};

const SHOW: &str = "show";
const QUIT: &str = "quit";

pub fn install(app: &AppHandle) -> Result<()> {
    let menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, SHOW, "Show Speechify", true, None::<&str>)?,
            &MenuItem::with_id(app, QUIT, "Quit", true, None::<&str>)?,
        ],
    )?;
    with_icon(app, TrayIconBuilder::new())?
        .tooltip(&app.package_info().name)
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            SHOW => window::show(app),
            QUIT => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn with_icon(_: &AppHandle, builder: TrayIconBuilder<Wry>) -> Result<TrayIconBuilder<Wry>> {
    const TEMPLATE: &[u8] = include_bytes!("../icons/tray-template.png");
    Ok(builder.icon_templated(tauri::image::Image::from_bytes(TEMPLATE)?))
}

#[cfg(not(target_os = "macos"))]
fn with_icon(app: &AppHandle, builder: TrayIconBuilder<Wry>) -> Result<TrayIconBuilder<Wry>> {
    Ok(match app.default_window_icon() {
        Some(icon) => builder.icon(icon.clone()),
        None => builder,
    })
}
