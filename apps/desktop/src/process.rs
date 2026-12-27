use shared_child::SharedChild;
use std::io::{BufRead, BufReader, Error, Result, Write};
use std::process::{ChildStderr, ChildStdin, ChildStdout, Command, ExitStatus, Stdio};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

pub const GRACE: Duration = Duration::from_secs(3);

pub struct Process {
    stdin: Mutex<Option<ChildStdin>>,
    child: Arc<SharedChild>,
    exited: Mutex<Receiver<()>>,
}

pub struct Output {
    stdout: ChildStdout,
    child: Arc<SharedChild>,
    exited: Sender<()>,
}

pub fn start(command: &mut Command) -> Result<(Process, Output, ChildStderr)> {
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let child = Arc::new(SharedChild::spawn(command)?);
    let missing = |pipe| Error::other(format!("the sidecar has no {pipe}"));
    let stdin = child.take_stdin().ok_or_else(|| missing("stdin"))?;
    let stdout = child.take_stdout().ok_or_else(|| missing("stdout"))?;
    let stderr = child.take_stderr().ok_or_else(|| missing("stderr"))?;
    let (exited, has_exited) = channel();
    let process = Process {
        stdin: Mutex::new(Some(stdin)),
        child: child.clone(),
        exited: Mutex::new(has_exited),
    };
    Ok((process, Output { stdout, child, exited }, stderr))
}

impl Output {
    pub fn forward(self, mut on_line: impl FnMut(String)) -> Option<ExitStatus> {
        let mut reader = BufReader::new(self.stdout);
        let mut line = Vec::new();
        while reader.read_until(b'\n', &mut line).is_ok_and(|read| read > 0) {
            on_line(String::from_utf8_lossy(&line).trim_end().to_string());
            line.clear();
        }
        let status = self.child.wait().ok()?;
        let _ = self.exited.send(());
        Some(status)
    }
}

impl Process {
    pub fn send(&self, line: &str) -> std::result::Result<(), String> {
        let mut stdin = self.stdin.lock().unwrap_or_else(PoisonError::into_inner);
        let stdin = stdin.as_mut().ok_or("the dictation program has stopped")?;
        writeln!(stdin, "{line}").map_err(|error| error.to_string())
    }

    pub fn stop(&self) {
        self.stdin.lock().unwrap_or_else(PoisonError::into_inner).take();
        let exited = self.exited.lock().unwrap_or_else(PoisonError::into_inner);
        if exited.recv_timeout(GRACE).is_err() {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}
