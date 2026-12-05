#![cfg_attr(windows, windows_subsystem = "windows")]
//! The Desktop Buddies setup: one small window in the site's look that installs as it opens. Inside it
//! is the NSIS setup installer.py built and checked, byte for byte; this program checks it against the
//! SHA-256 it was built with, writes it to a fresh private folder in %TEMP%, runs it with /S, and shows
//! how it went. With /S itself it shows nothing at all. Without WebView2, it runs the NSIS setup's own
//! pages, which fetch WebView2 as they always have.
#![cfg_attr(not(windows), allow(dead_code))]

mod cmdline;
mod outcome;
mod payload;
mod progress;

/// What installer.py built in (build.rs).
mod built {
    include!(concat!(env!("OUT_DIR"), "/built.rs"));
}

#[cfg(windows)]
mod win;

#[cfg(windows)]
fn main() {
    std::process::exit(win::main() as i32)
}

#[cfg(not(windows))]
fn main() {
    eprintln!("the Desktop Buddies setup runs on Windows only");
    std::process::exit(outcome::NOT_BUILT as i32)
}
