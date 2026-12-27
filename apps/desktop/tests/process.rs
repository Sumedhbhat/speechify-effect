use speechify_desktop::process::{GRACE, Process, start};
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
