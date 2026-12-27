use std::collections::VecDeque;

pub const LOG: &str = "speechify.log";
pub const LAST_LINES: usize = 20;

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

pub fn keep_log(stderr: impl std::io::Read, dir: &std::path::Path) -> Vec<String> {
    use std::io::BufRead;
    let mut log = Log::open(dir);
    let mut last = VecDeque::with_capacity(LAST_LINES);
    for line in std::io::BufReader::new(stderr)
        .lines()
        .map_while(std::result::Result::ok)
    {
        log.write(&line);
        if last.len() == LAST_LINES {
            last.pop_front();
        }
        last.push_back(line);
    }
    last.into()
}
