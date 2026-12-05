//! The NSIS setup inside this exe: read and checked, written to a fresh folder in %TEMP% that only this
//! user can open, checked again from the copy that runs, run by the path Windows resolves for that very
//! copy, with its own Temp in that folder, and taken away again. What it did, it says in its report in
//! that folder (report.rs).
use super::folder;
use crate::{built, cmdline, outcome, payload, report};
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::process::CommandExt as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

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
/// let in, held open so it can't be renamed or removed, and taken away when it's closed or dropped.
/// The setup goes in setup-<n>\, WebView2's data in webview\, and the setup's own Temp files and its
/// report straight in it.
pub struct Workdir {
    /// The folder, by the path Windows resolved for it once it was made and held.
    pub dir: PathBuf,
    held: Mutex<Option<folder::Held>>,
    placed: AtomicU32,
}

impl Workdir {
    pub fn new() -> Result<Workdir, u32> {
        let temp = std::env::temp_dir();
        for _ in 0..16 {
            match folder::make_private(&temp.join(format!("desktop-buddies-setup-{:016x}", random()))) {
                folder::Made::Held(h) => return Ok(Workdir { dir: h.path.clone(), held: Mutex::new(Some(h)), placed: AtomicU32::new(0) }),
                folder::Made::Taken => continue,
                folder::Made::Failed => return Err(outcome::NO_TEMP),
            }
        }
        Err(outcome::NO_TEMP)
    }

    pub fn webview(&self) -> PathBuf {
        self.dir.join("webview")
    }

    fn report_path(&self) -> PathBuf {
        self.dir.join(report::FILE)
    }

    /// The report, empty, for the NSIS setup to write: it writes one only into a file that's there.
    fn fresh_report(&self) {
        let _ = OpenOptions::new().write(true).create(true).truncate(true).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT).open(self.report_path());
    }

    /// What the NSIS setup has said so far.
    pub fn report(&self) -> report::Report {
        report::parse(&std::fs::read(self.report_path()).unwrap_or_default())
    }

    /// Lets go of the folder and takes it away, with all in it. Once only: after that, it does nothing.
    pub fn close(&self) {
        let held = self.held.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(held) = held {
            drop(held);
            folder::take_away(&self.dir);
        }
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
        self.close();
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
    /// Runs it with the switches for the way it runs and what the user asked for (`close`: whether it
    /// may close the app), waits, and returns its exit code.
    fn run(&self, how: cmdline::Inner, args: &cmdline::Args, close: bool) -> Result<u32, u32> {
        let line = cmdline::inner_line(&self.exe.display().to_string(), how, args, close);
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

/// Places a fresh copy of the setup in the work folder, with an empty report, and runs it.
pub fn run_in(work: &Workdir, setup: &[u8], how: cmdline::Inner, args: &cmdline::Args, close: bool) -> u32 {
    work.fresh_report();
    match work.place(setup) {
        Ok(placed) => placed.run(how, args, close).unwrap_or_else(|code| code),
        Err(code) => code,
    }
}

/// /S or /P: check, place, run, clean up, and the setup's exit code. It closes the app if it's open, as
/// winget and scripts have always had it.
pub fn run_plain(how: cmdline::Inner, args: &cmdline::Args) -> u32 {
    let setup = match read() {
        Ok(s) => s,
        Err(code) => return code,
    };
    let work = match Workdir::new() {
        Ok(w) => w,
        Err(code) => return code,
    };
    let code = run_in(&work, &setup, how, args, true);
    work.close();
    code
}

/// The fallback, with no window: /P /R, and if the NSIS setup finds the app open, Windows' own box asks
/// first; Yes runs it again, letting it close the app.
pub fn run_asking(work: &Workdir, setup: &[u8], args: &cmdline::Args) -> u32 {
    match run_in(work, setup, cmdline::Inner::Fallback, args, false) {
        outcome::APP_OPEN if super::ask_update() => run_in(work, setup, cmdline::Inner::Fallback, args, true),
        outcome::APP_OPEN => outcome::CANCELLED,
        code => code,
    }
}

/// The fallback, in a work folder of its own.
pub fn run_fallback(args: &cmdline::Args) -> u32 {
    let setup = match read() {
        Ok(s) => s,
        Err(code) => return code,
    };
    let work = match Workdir::new() {
        Ok(w) => w,
        Err(code) => return code,
    };
    let code = run_asking(&work, &setup, args);
    work.close();
    code
}
