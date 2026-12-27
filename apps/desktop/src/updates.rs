use semver::Version;
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewWindow, async_runtime::Mutex};
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASED: &str = "org.sumedhbhat.speechify-effect";
const REPOSITORY: &str = "Sumedhbhat/speechify-effect";
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);
const BUSY: &str = "An update is already in progress.";
static DOWNLOAD: Mutex<Option<(Update, Vec<u8>)>> = Mutex::const_new(None);

fn may_update(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != crate::window::MAIN {
        return Err("Only the main window can manage updates.".into());
    }
    if window.config().identifier != RELEASED {
        return Err("Only a released Speechify Effect updates itself. Build this one again instead.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn release_page(window: WebviewWindow, page: Option<u32>) -> Result<String, String> {
    may_update(&window)?;
    #[expect(deprecated, reason = "Use the same ring provider as tauri-plugin-updater")]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let base = format!("https://api.github.com/repos/{REPOSITORY}/releases");
    let url = match page {
        None => format!("{base}/latest"),
        Some(number) => format!("{base}?per_page=100&page={number}"),
    };
    let response = reqwest::Client::builder()
        .user_agent("Speechify-Effect")
        .timeout(CHECK_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?
        .get(url)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if page.is_none() && response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok("[]".into());
    }
    let data = response
        .error_for_status()
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;
    Ok(if page.is_none() { format!("[{data}]") } else { data })
}

#[tauri::command]
pub async fn download_update(window: WebviewWindow, app: AppHandle, version: String) -> Result<(), String> {
    may_update(&window)?;
    let mut download = DOWNLOAD.try_lock().map_err(|_| BUSY)?;
    *download = None;
    let selected = Version::parse(&version).map_err(|e| e.to_string())?;
    let base = format!("https://github.com/{REPOSITORY}/releases/download/v{selected}/");
    let endpoint = format!("{base}update.json")
        .parse()
        .map_err(|_| "Invalid release URL")?;
    let closing = app.clone();
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|e| e.to_string())?
        .timeout(CHECK_TIMEOUT)
        .version_comparator(move |current, release| release.version == selected && selected != current)
        .on_before_exit(move || {
            crate::sidecar::stop(&closing);
            closing.cleanup_before_exit();
        })
        .build()
        .map_err(|e| e.to_string())?;
    let mut update = updater
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or("The selected release is unavailable or already installed.")?;
    if !update.download_url.as_str().starts_with(&base) {
        return Err("The installer does not belong to the selected release.".into());
    }
    update.timeout = Some(Duration::from_secs(600));
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    *download = Some((update, bytes));
    Ok(())
}

#[tauri::command]
pub async fn install_update(window: WebviewWindow, app: AppHandle, version: String) -> Result<(), String> {
    may_update(&window)?;
    let mut download = DOWNLOAD.try_lock().map_err(|_| BUSY)?;
    let (update, bytes) = download
        .take()
        .filter(|(update, _)| update.version == version)
        .ok_or("Download this version before installing.")?;
    update.install(bytes).map_err(|error| {
        if cfg!(windows) {
            format!("{error}. Restart Speechify Effect to resume dictation.")
        } else {
            error.to_string()
        }
    })?;
    app.request_restart();
    Ok(())
}
