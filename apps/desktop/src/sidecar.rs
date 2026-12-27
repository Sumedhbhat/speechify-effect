use speechify_desktop::log::{LOG, keep_log};
use speechify_desktop::process::{Process, start};
use std::process::Command;
use std::sync::mpsc::channel;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

pub const LINE: &str = "sidecar://line";
pub const EXIT: &str = "sidecar://exit";

const LOG_DRAIN: Duration = Duration::from_secs(1);

#[derive(Default)]
pub struct Exited(Mutex<Option<serde_json::Value>>);

pub fn spawn(app: &AppHandle) -> tauri::Result<()> {
    let data = app.path().app_data_dir()?;
    let models = data.join("models");
    let (process, output, stderr) = start(
        command(app)?
            .env("SPEECHIFY_MODELS", models)
            .env("SPEECHIFY_DATA", &data),
    )?;
    app.manage(process);
    app.manage(Exited::default());
    let log = data.join(LOG);
    let (last_lines, has_last_lines) = channel();
    std::thread::spawn(move || {
        let _ = last_lines.send(keep_log(stderr, &data));
    });
    let app = app.clone();
    std::thread::spawn(move || {
        let status = output.forward(|line| {
            if let Err(error) = app.emit(LINE, line) {
                eprintln!("speechify: the window missed a line: {error}");
            }
        });
        let lines = has_last_lines.recv_timeout(LOG_DRAIN).unwrap_or_default();
        let exit = serde_json::json!({
            "status": status.map(|status| status.to_string()),
            "lines": lines,
            "log": log,
        });
        if let Some(exited) = app.try_state::<Exited>() {
            *exited.0.lock().unwrap_or_else(PoisonError::into_inner) = Some(exit.clone());
        }
        let _ = app.emit(EXIT, exit);
    });
    Ok(())
}

pub fn stop(app: &AppHandle) {
    if let Some(process) = app.try_state::<Process>() {
        process.stop();
    }
}

#[cfg(debug_assertions)]
fn command(_: &AppHandle) -> tauri::Result<Command> {
    use std::path::PathBuf;
    let node = std::env::var_os("SPEECHIFY_NODE").map_or_else(|| PathBuf::from("node"), PathBuf::from);
    let mut command = Command::new(node);
    command.arg(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../sidecar/src/main.ts"));
    Ok(command)
}

#[cfg(not(debug_assertions))]
fn command(app: &AppHandle) -> tauri::Result<Command> {
    let executable = std::env::current_exe()?;
    let beside = executable
        .parent()
        .ok_or_else(|| std::io::Error::other("the app has no folder"))?;
    let mut command = Command::new(beside.join(format!("speechify-node{}", std::env::consts::EXE_SUFFIX)));
    command
        .arg(app.path().resource_dir()?.join("sidecar").join("main.mjs"))
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_USE_ENV_PROXY")
        .env_remove("NODE_PATH");
    without_console(&mut command);
    Ok(command)
}

#[cfg(all(not(debug_assertions), windows))]
fn without_console(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(all(not(debug_assertions), not(windows)))]
fn without_console(_: &mut Command) {}

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri passes managed state by value")]
pub fn send(process: State<'_, Process>, line: String) -> Result<(), String> {
    process.send(&line)
}

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri passes managed state by value")]
pub fn sidecar_exit(exited: State<'_, Exited>) -> Option<serde_json::Value> {
    exited.0.lock().unwrap_or_else(PoisonError::into_inner).clone()
}
