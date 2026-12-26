use std::io::{BufRead, BufReader, Write};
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

const LOG: &str = "speechify.log";
const OLD_LOG: &str = "speechify.old.log";
const LOG_LIMIT: u64 = 1_000_000;

struct Log {
    dir: std::path::PathBuf,
    file: Option<std::fs::File>,
    written: u64,
}

impl Log {
    fn open(dir: &std::path::Path) -> Log {
        let path = dir.join(LOG);
        let written = std::fs::metadata(&path).map_or(0, |file| file.len());
        let file = std::fs::OpenOptions::new().create(true).append(true).open(&path).ok();
        Log {
            dir: dir.to_path_buf(),
            file,
            written,
        }
    }

    fn write(&mut self, line: &str) {
        use std::io::Write;
        if self.written > LOG_LIMIT {
            let _ = std::fs::rename(self.dir.join(LOG), self.dir.join(OLD_LOG));
            *self = Log::open(&self.dir);
        }
        let written = self.file.as_mut().is_some_and(|file| writeln!(file, "{line}").is_ok());
        if written {
            self.written += line.len() as u64 + 1;
        } else {
            eprintln!("{line}");
        }
    }
}

fn keep_log(stderr: std::process::ChildStderr, dir: &std::path::Path) {
    use std::io::BufRead;
    let mut log = Log::open(dir);
    for line in std::io::BufReader::new(stderr)
        .lines()
        .map_while(std::result::Result::ok)
    {
        log.write(&line);
    }
}

pub fn spawn(app: &AppHandle) -> tauri::Result<()> {
    let data = app.path().app_data_dir()?;
    let models = data.join("models");
    let mut child = command(app)?
        .env("SPEECHIFY_MODELS", models)
        .env("SPEECHIFY_DATA", &data)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let missing = |pipe| std::io::Error::other(format!("the sidecar has no {pipe}"));
    let stdout = child.stdout.take().ok_or_else(|| missing("stdout"))?;
    let stdin = child.stdin.take().ok_or_else(|| missing("stdin"))?;
    let stderr = child.stderr.take().ok_or_else(|| missing("stderr"))?;
    std::thread::spawn(move || keep_log(stderr, &data));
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
pub fn send(sidecar: State<'_, Sidecar>, line: String) -> Result<(), String> {
    let mut stdin = sidecar.stdin.lock().unwrap_or_else(PoisonError::into_inner);
    let stdin = stdin.as_mut().ok_or("the dictation program has stopped")?;
    writeln!(stdin, "{line}").map_err(|error| error.to_string())
}
