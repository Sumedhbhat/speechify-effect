use speechify_desktop::log::{LAST_LINES, LOG, keep_log};
use speechify_desktop::process::start;
use std::process::Command;

#[test]
fn a_crashing_sidecar_leaves_its_whole_log_and_hands_back_the_last_lines() {
    let dir = std::env::temp_dir().join(format!("speechify-log-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("a temporary folder");
    let count = LAST_LINES + 5;
    let crash = format!("for (let n = 0; n < {count}; n++) console.error(`line ${{n}}`); process.abort()");
    let (_process, output, stderr) = start(Command::new("node").args(["-e", &crash])).expect("node starts");
    let last = keep_log(stderr, &dir);
    let status = output.forward(|_| {}).expect("the crash is seen");
    assert!(!status.success());
    let written: Vec<String> = (0..count).map(|n| format!("line {n}")).collect();
    let kept = std::fs::read_to_string(dir.join(LOG)).expect("the log is written");
    let kept: Vec<&str> = kept.lines().collect();
    assert_eq!(kept[..count], written);
    assert!(kept.len() > count, "the crash adds its own lines after ours");
    assert_eq!(last, kept[kept.len() - LAST_LINES..]);
    let _ = std::fs::remove_dir_all(&dir);
}
