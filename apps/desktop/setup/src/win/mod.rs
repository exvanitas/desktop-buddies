//! Which way the setup goes: /S with no window; --check; the window; or, without WebView2, the NSIS
//! setup's own pages.
mod inner;
mod system;
mod window;

use crate::{built, cmdline, outcome, progress};
use std::path::PathBuf;

fn say(text: &str) {
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
    let (text, caption) = (system::wide(text), system::wide("Desktop Buddies setup"));
    unsafe {
        MessageBoxW(None, windows::core::PCWSTR(text.as_ptr()), windows::core::PCWSTR(caption.as_ptr()), MB_OK | MB_ICONERROR);
    }
}

fn command_line() -> String {
    let p = unsafe { windows::Win32::System::Environment::GetCommandLineW() };
    unsafe { p.to_string() }.unwrap_or_default()
}

pub fn main() -> u32 {
    let args = cmdline::parse(cmdline::after_program(&command_line()));
    if !built::BUILT {
        if !args.silent && args.check.is_none() {
            say("This is a development build of the setup, with nothing inside to install.");
        }
        return outcome::NOT_BUILT;
    }
    if args.silent {
        // Nothing on screen at all: the NSIS setup runs as winget and scripts have always run it.
        return inner::run_plain(&[], &args);
    }
    if let Some(file) = &args.check {
        return match window::run(&args, window::Start::Check(PathBuf::from(file)), &PathBuf::new()) {
            window::Ended::Code(code) => code,
            window::Ended::Fallback => {
                let _ = std::fs::write(file, "{\"ok\":false,\"why\":\"the window couldn't be made\"}\n");
                1
            }
        };
    }

    let dir = PathBuf::from(progress::install_dir(args.dir.as_deref(), system::last_install_dir().as_deref(), &system::local_app_data()));
    let start = if system::running(&dir.join(system::EXE)) { window::Start::Ask } else { window::Start::Install };
    let ended = if wry::webview_version().is_err() { window::Ended::Fallback } else { window::run(&args, start, &dir) };
    match ended {
        // No WebView2, or no window: the NSIS setup's own pages, which fetch WebView2 if it's missing.
        window::Ended::Fallback => inner::run_plain(&[], &args),
        window::Ended::Code(code) => {
            if code == outcome::NO_TEMP {
                say("The setup couldn't make its folder in your Temp folder, so nothing was installed.");
            }
            code
        }
    }
}
