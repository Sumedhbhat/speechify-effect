use shared_child::SharedChild;
use std::io::{BufRead, BufReader, Error, Result, Write};
use std::process::{ChildStderr, ChildStdin, ChildStdout, Command, ExitStatus, Stdio};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

const GRACE: Duration = Duration::from_secs(3);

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

#[cfg(test)]
mod tests {
    use super::{GRACE, Process, start};
    use std::process::{Command, ExitStatus};
    use std::thread::{JoinHandle, spawn};
    use std::time::{Duration, Instant};

    const PROMPT: Duration = Duration::from_secs(1);

    type Finished = (Vec<String>, Option<ExitStatus>);

    fn node(script: &str) -> (Process, JoinHandle<Finished>) {
        let (process, output, _) = start(Command::new("node").args(["-e", script])).expect("node starts");
        let (ready, is_ready) = std::sync::mpsc::channel();
        let reading = spawn(move || {
            let mut lines = Vec::new();
            let status = output.forward(|line| {
                lines.push(line);
                let _ = ready.send(());
            });
            (lines, status)
        });
        is_ready.recv().expect("node prints a line");
        (process, reading)
    }

    #[test]
    fn a_sidecar_that_ends_with_its_input_stops_cleanly_and_at_once() {
        let echo = "console.log('ready'); process.stdin.on('data', (line) => process.stdout.write(line)).on('end', () => console.log('bye'))";
        let (process, reading) = node(echo);
        process.send("hello").expect("the sidecar is listening");
        let asked = Instant::now();
        process.stop();
        assert!(asked.elapsed() < PROMPT, "took {:?}", asked.elapsed());
        let (lines, status) = reading.join().expect("reading ends");
        assert_eq!(lines, ["ready", "hello", "bye"]);
        assert!(status.is_some_and(|status| status.success()));
        assert!(process.send("too late").is_err());
    }

    #[test]
    fn a_crash_reports_its_exit_code_and_stopping_afterwards_does_not_wait() {
        let (process, reading) = node("console.log('ready'); process.exitCode = 7");
        let (_, status) = reading.join().expect("reading ends");
        assert_eq!(status.and_then(|status| status.code()), Some(7));
        let asked = Instant::now();
        process.stop();
        assert!(asked.elapsed() < PROMPT, "took {:?}", asked.elapsed());
    }

    #[test]
    fn a_hung_sidecar_is_killed_at_the_deadline_even_after_closing_its_output() {
        let hung = ["", "require('fs').closeSync(1);"].map(|close| {
            spawn(move || {
                let (process, reading) = node(&format!("console.log('ready'); {close} setInterval(() => {{}}, 1000)"));
                let asked = Instant::now();
                process.stop();
                let took = asked.elapsed();
                assert!(took >= GRACE && took < GRACE + PROMPT, "took {took:?}");
                let (_, status) = reading.join().expect("reading ends");
                assert!(status.is_some_and(|status| !status.success()));
            })
        });
        for sidecar in hung {
            sidecar.join().expect("a hung sidecar is killed");
        }
    }
}
