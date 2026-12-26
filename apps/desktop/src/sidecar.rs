use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

pub const LINE: &str = "sidecar://line";
pub const EXIT: &str = "sidecar://exit";

const GRACE: Duration = Duration::from_secs(3);
const POLL: Duration = Duration::from_millis(50);

pub struct Sidecar {
    stdin: Mutex<Option<ChildStdin>>,
    child: Arc<Mutex<Child>>,
}

pub fn spawn(app: &AppHandle) -> tauri::Result<()> {
    let models = app.path().app_data_dir()?.join("models");
    let mut child = Command::new(node())
        .arg(program())
        .env("SPEECHIFY_MODELS", models)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()?;
    let missing = |pipe| std::io::Error::other(format!("the sidecar has no {pipe}"));
    let stdout = child.stdout.take().ok_or_else(|| missing("stdout"))?;
    let stdin = child.stdin.take().ok_or_else(|| missing("stdin"))?;
    let child = Arc::new(Mutex::new(child));
    app.manage(Sidecar {
        stdin: Mutex::new(Some(stdin)),
        child: child.clone(),
    });
    let app = app.clone();
    std::thread::spawn(move || forward_lines(&app, stdout, &child));
    Ok(())
}

fn forward_lines(app: &AppHandle, stdout: ChildStdout, child: &Mutex<Child>) {
    let mut reader = BufReader::new(stdout);
    let mut line = Vec::new();
    while reader.read_until(b'\n', &mut line).is_ok_and(|read| read > 0) {
        let text = String::from_utf8_lossy(&line).trim_end().to_string();
        if let Err(error) = app.emit(LINE, text) {
            eprintln!("speechify: the window missed a line: {error}");
        }
        line.clear();
    }
    let _ = app.emit(EXIT, exit_code(child));
}

fn exit_code(child: &Mutex<Child>) -> Option<i32> {
    loop {
        match child.lock().unwrap_or_else(PoisonError::into_inner).try_wait() {
            Ok(Some(status)) => return status.code(),
            Ok(None) => {}
            Err(_) => return None,
        }
        std::thread::sleep(POLL);
    }
}

pub fn stop(app: &AppHandle) {
    let Some(sidecar) = app.try_state::<Sidecar>() else { return };
    sidecar.stdin.lock().unwrap_or_else(PoisonError::into_inner).take();
    let deadline = Instant::now() + GRACE;
    let mut child = sidecar.child.lock().unwrap_or_else(PoisonError::into_inner);
    while Instant::now() < deadline {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        std::thread::sleep(POLL);
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn node() -> PathBuf {
    std::env::var_os("SPEECHIFY_NODE").map_or_else(|| PathBuf::from("node"), PathBuf::from)
}

fn program() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../sidecar/src/main.ts")
}

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri passes managed state by value")]
pub fn send(sidecar: State<'_, Sidecar>, line: String) -> Result<(), String> {
    let mut stdin = sidecar.stdin.lock().unwrap_or_else(PoisonError::into_inner);
    let stdin = stdin.as_mut().ok_or("the dictation program has stopped")?;
    writeln!(stdin, "{line}").map_err(|error| error.to_string())
}
