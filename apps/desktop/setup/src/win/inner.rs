//! The NSIS setup inside this exe: read and checked, written to a fresh folder in %TEMP% that only this
//! user can open, checked again from the copy that runs, run by the path Windows resolves for that very
//! copy, with its own Temp in that folder, and taken away again.
use super::folder;
use crate::{built, cmdline, outcome, payload};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::process::CommandExt as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

const FILE_SHARE_READ: u32 = 0x1;
const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;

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

/// A folder of this run's own in %TEMP%: made new, never one that was there already, only this user
/// let in, held open so it can't be renamed or removed, and taken away when it's dropped. The setup
/// goes in setup-<n>\, WebView2's data in webview\, and the setup's own Temp files straight in it.
pub struct Workdir {
    /// The folder, by the path Windows resolved for it once it was made and held.
    pub dir: PathBuf,
    held: Option<folder::Held>,
    placed: AtomicU32,
}

impl Workdir {
    pub fn new() -> Result<Workdir, u32> {
        let temp = std::env::temp_dir();
        for _ in 0..16 {
            match folder::make_private(&temp.join(format!("desktop-buddies-setup-{:016x}", random()))) {
                folder::Made::Held(h) => return Ok(Workdir { dir: h.path.clone(), held: Some(h), placed: AtomicU32::new(0) }),
                folder::Made::Taken => continue,
                folder::Made::Failed => return Err(outcome::NO_TEMP),
            }
        }
        Err(outcome::NO_TEMP)
    }

    pub fn webview(&self) -> PathBuf {
        self.dir.join("webview")
    }

    /// Writes the setup into a new setup-<n>\, then opens that copy again so nobody can change it, and
    /// checks it from that handle: what runs is what was checked. The handle, and one on its folder,
    /// stay open until it's run, and it runs by the path Windows resolves for that handle.
    pub fn place(&self, setup: &[u8]) -> Result<Placed, u32> {
        let n = self.placed.fetch_add(1, Ordering::Relaxed);
        let sub = match folder::make_private(&self.dir.join(format!("setup-{n}"))) {
            folder::Made::Held(h) => h,
            _ => return Err(outcome::NO_TEMP),
        };
        let exe = sub.path.join("desktop-buddies-setup.exe");
        {
            let mut f = OpenOptions::new().write(true).create_new(true).share_mode(0).open(&exe).map_err(|_| outcome::NO_TEMP)?;
            f.write_all(setup).map_err(|_| outcome::NO_TEMP)?;
            f.sync_all().map_err(|_| outcome::NO_TEMP)?;
        }
        let held = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(&exe)
            .map_err(|_| outcome::NO_TEMP)?;
        let len = held.metadata().map_err(|_| outcome::BAD_PAYLOAD)?.len();
        let sha = payload::sha256_of(&held).map_err(|_| outcome::BAD_PAYLOAD)?;
        if len != built::PAYLOAD_LEN || sha != built::PAYLOAD_SHA256 {
            return Err(outcome::BAD_PAYLOAD);
        }
        let exe = folder::final_path(&held).ok_or(outcome::NO_TEMP)?;
        Ok(Placed { exe, temp: self.dir.clone(), _held: held, _folder: sub })
    }
}

impl Drop for Workdir {
    fn drop(&mut self) {
        self.held = None;
        // WebView2 and an antivirus scan can hold files a moment after they're done with.
        for _ in 0..40 {
            if fs::remove_dir_all(&self.dir).is_ok() || !self.dir.exists() {
                return;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        // Still there: what's left goes at the next restart, if Windows lets this user ask, and it's
        // written down either way.
        let mut left = Vec::new();
        leftovers(&self.dir, &mut left);
        left.push(self.dir.clone());
        let scheduled = left.iter().filter(|p| folder::remove_at_restart(p)).count();
        log(&format!(
            "couldn't remove {} ({} item(s) left); {} of them set to go at the next restart{}",
            self.dir.display(),
            left.len(),
            scheduled,
            if scheduled < left.len() { ": Windows lets only an administrator ask for that, so delete the rest by hand" } else { "" }
        ));
    }
}

/// Everything under `dir`, files before the folders they're in, deepest first, not following links.
fn leftovers(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        match e.file_type() {
            Ok(t) if t.is_dir() => {
                leftovers(&p, out);
                out.push(p);
            }
            _ => out.push(p),
        }
    }
}

/// One line in %TEMP%\desktop-buddies-setup.log, for what the setup couldn't do quietly. The log is
/// opened as itself, never through a link of the same name.
fn log(line: &str) {
    let path = std::env::temp_dir().join("desktop-buddies-setup.log");
    if let Ok(mut f) = OpenOptions::new().append(true).create(true).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT).open(path) {
        let _ = writeln!(f, "{} {line}", super::system::now());
    }
}

/// The setup's checked copy, held open so it can't change before it runs, with its folder held too.
pub struct Placed {
    /// The path Windows resolved for the held copy: the one that's run.
    pub exe: PathBuf,
    /// The setup's own %TEMP% and %TMP%: the work folder, so its own files, and anything it downloads,
    /// go there and go with it.
    temp: PathBuf,
    _held: File,
    _folder: folder::Held,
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
            .env("TEMP", &self.temp)
            .env("TMP", &self.temp)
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

/// /S, /P, or a setup with no window of its own: check, place, run, clean up, and the setup's exit code.
/// With `ask`, right before it runs: if Desktop Buddies is running from that folder, ask, and No is
/// Cancelled.
pub fn run_plain(own: &[&str], args: &cmdline::Args, ask: Option<(&Path, &dyn Fn() -> bool)>) -> u32 {
    let setup = match read() {
        Ok(s) => s,
        Err(code) => return code,
    };
    let work = match Workdir::new() {
        Ok(w) => w,
        Err(code) => return code,
    };
    let result = work.place(&setup).and_then(|placed| match ask {
        Some((dir, yes)) if super::system::running(&dir.join(super::system::EXE)) && !yes() => Err(outcome::CANCELLED),
        _ => placed.run(own, args),
    });
    drop(work);
    result.unwrap_or_else(|code| code)
}
