use speechify_desktop::process::{Process, start};
use std::process::Command;
use tauri::{AppHandle, Emitter, Manager, State};

pub const LINE: &str = "sidecar://line";
pub const EXIT: &str = "sidecar://exit";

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
    let (process, output, stderr) = start(
        command(app)?
            .env("SPEECHIFY_MODELS", models)
            .env("SPEECHIFY_DATA", &data),
    )?;
    app.manage(process);
    std::thread::spawn(move || keep_log(stderr, &data));
    let app = app.clone();
    std::thread::spawn(move || {
        let status = output.forward(|line| {
            if let Err(error) = app.emit(LINE, line) {
                eprintln!("speechify: the window missed a line: {error}");
            }
        });
        let _ = app.emit(EXIT, status.and_then(|status| status.code()));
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
