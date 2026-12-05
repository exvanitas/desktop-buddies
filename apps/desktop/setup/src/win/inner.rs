//! The NSIS setup inside this exe: read and checked, written to a fresh private folder in %TEMP%,
//! checked again from the copy that runs, run, and taken away again.
use crate::{built, cmdline, outcome, payload};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::process::CommandExt as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

const FILE_SHARE_READ: u32 = 0x1;

/// This exe's own copy of the setup, checked against the SHA-256 and length built in.
pub fn read() -> Result<Vec<u8>, u32> {
    read_from(&std::env::current_exe().map_err(|_| outcome::BAD_PAYLOAD)?).map_err(|_| outcome::BAD_PAYLOAD)
}

fn read_from(exe: &Path) -> Result<Vec<u8>, payload::Problem> {
    // Nobody may write to it while it's read; Windows already refuses to while it runs.
    let mut f = OpenOptions::new().read(true).share_mode(FILE_SHARE_READ).open(exe).map_err(|_| payload::Problem::NoHeader)?;
    let mut head = vec![0u8; 64 * 1024];
    let n = read_up_to(&mut f, &mut head).map_err(|_| payload::Problem::NoHeader)?;
    let end = payload::image_end(&head[..n])?;
    f.seek(SeekFrom::Start(end)).map_err(|_| payload::Problem::NoHeader)?;
    let mut h = [0u8; payload::HEADER_LEN as usize];
    f.read_exact(&mut h).map_err(|_| payload::Problem::NoHeader)?;
    payload::read_header(&h, built::PAYLOAD_LEN)?;
    payload::read_checked(&mut f, built::PAYLOAD_LEN, &built::PAYLOAD_SHA256)
}

fn read_up_to(f: &mut File, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut n = 0;
    while n < buf.len() {
        match f.read(&mut buf[n..])? {
            0 => break,
            k => n += k,
        }
    }
    Ok(n)
}

/// A folder of this run's own in %TEMP%: made new, never one that was there already, and taken away
/// when it's dropped. The setup goes in setup\, WebView2's data in webview\.
pub struct Workdir {
    pub dir: PathBuf,
}

impl Workdir {
    pub fn new() -> Result<Workdir, u32> {
        let temp = std::env::temp_dir();
        for _ in 0..16 {
            let dir = temp.join(format!("desktop-buddies-setup-{:016x}", random()));
            match fs::create_dir(&dir) {
                Ok(()) => return Ok(Workdir { dir }),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(_) => return Err(outcome::NO_TEMP),
            }
        }
        Err(outcome::NO_TEMP)
    }

    pub fn webview(&self) -> PathBuf {
        self.dir.join("webview")
    }

    /// Writes the setup into setup\, then opens that copy again so nobody can change it, and checks
    /// it from that handle: what runs is what was checked. The handle stays open until it's run.
    pub fn place(&self, setup: &[u8]) -> Result<Placed, u32> {
        let sub = self.dir.join("setup");
        fs::create_dir(&sub).map_err(|_| outcome::NO_TEMP)?;
        let exe = sub.join("desktop-buddies-setup.exe");
        {
            let mut f = OpenOptions::new().write(true).create_new(true).share_mode(0).open(&exe).map_err(|_| outcome::NO_TEMP)?;
            f.write_all(setup).map_err(|_| outcome::NO_TEMP)?;
            f.sync_all().map_err(|_| outcome::NO_TEMP)?;
        }
        let held = OpenOptions::new().read(true).share_mode(FILE_SHARE_READ).open(&exe).map_err(|_| outcome::NO_TEMP)?;
        let len = held.metadata().map_err(|_| outcome::BAD_PAYLOAD)?.len();
        let sha = payload::sha256_of(&held).map_err(|_| outcome::BAD_PAYLOAD)?;
        if len != built::PAYLOAD_LEN || sha != built::PAYLOAD_SHA256 {
            return Err(outcome::BAD_PAYLOAD);
        }
        Ok(Placed { exe, _held: held })
    }
}

impl Drop for Workdir {
    fn drop(&mut self) {
        // WebView2 and an antivirus scan can hold files a moment after they're done with.
        for _ in 0..40 {
            if fs::remove_dir_all(&self.dir).is_ok() || !self.dir.exists() {
                return;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
    }
}

/// The setup's checked copy, held open so it can't change before it runs.
pub struct Placed {
    pub exe: PathBuf,
    _held: File,
}

impl Placed {
    /// Runs it with this setup's own switches and the user's, waits, and returns its exit code.
    pub fn run(&self, own: &[&str], args: &cmdline::Args) -> Result<u32, u32> {
        let line = cmdline::inner_line(&self.exe.display().to_string(), own, args);
        // Command quotes the program itself; the rest goes on exactly as cmdline::inner_line wrote it.
        let rest = line.strip_prefix(&format!("\"{}\"", self.exe.display())).unwrap_or("").trim_start();
        let mut cmd = Command::new(&self.exe);
        if !rest.is_empty() {
            cmd.raw_arg(rest);
        }
        let status = cmd
            .current_dir(self.exe.parent().unwrap())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|_| outcome::NOT_STARTED)?;
        status.code().map(|c| c as u32).ok_or(outcome::NOT_STARTED)
    }
}

/// A number no other run will pick at the same moment: std's per-process random keys over the clock
/// and the process id. The folder is made with create_dir, so a clash is refused, never shared.
fn random() -> u64 {
    use std::hash::{BuildHasher, Hash, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    std::time::SystemTime::now().hash(&mut h);
    std::process::id().hash(&mut h);
    h.finish()
}

/// /S, or a setup with no window of its own: check, place, run, clean up, and the setup's exit code.
pub fn run_plain(own: &[&str], args: &cmdline::Args) -> u32 {
    let setup = match read() {
        Ok(s) => s,
        Err(code) => return code,
    };
    let work = match Workdir::new() {
        Ok(w) => w,
        Err(code) => return code,
    };
    let result = work.place(&setup).and_then(|placed| placed.run(own, args));
    drop(work);
    result.unwrap_or_else(|code| code)
}
