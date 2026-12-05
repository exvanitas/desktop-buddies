//! Which way the setup goes: /S with no window; /P with the NSIS setup's own progress window; --check;
//! the window; or, without WebView2, the NSIS setup's own progress window.
mod folder;
mod inner;
mod system;
mod window;

use crate::{built, cmdline, outcome};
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

/// Desktop Buddies is open, and the window can't ask: Windows' own question, Yes to update.
fn ask_update() -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDYES, MB_ICONQUESTION, MB_YESNO};
    let text = system::wide("Desktop Buddies is open. Update it now?\n\nIt closes, updates and opens again. Your buddies and settings stay as they are.");
    let caption = system::wide("Update Desktop Buddies?");
    unsafe { MessageBoxW(None, windows::core::PCWSTR(text.as_ptr()), windows::core::PCWSTR(caption.as_ptr()), MB_YESNO | MB_ICONQUESTION) == IDYES }
}

pub fn main() -> u32 {
    // Before anything else: any DLL this process loads from here on comes from System32, never from
    // the folder the setup was started from. (Its own imports are held to System32 by the linker's
    // DependentLoadFlags, build.rs.)
    unsafe {
        let _ = windows::Win32::System::LibraryLoader::SetDefaultDllDirectories(windows::Win32::System::LibraryLoader::LOAD_LIBRARY_SEARCH_SYSTEM32);
    }
    let args = cmdline::parse_line(&command_line());
    if args.refused {
        return outcome::REFUSED;
    }
    if !built::BUILT {
        if !args.silent && !args.passive && args.check.is_none() {
            say("This is a development build of the setup, with nothing inside to install.");
        }
        return outcome::NOT_BUILT;
    }
    if args.silent || args.passive {
        // /S: nothing on screen at all. /P: the setup inside's own progress window, no questions. Either
        // way it runs as winget and scripts have always run it, with their switches as they wrote them,
        // after its own /S or /P, so a switch it wouldn't count never leaves it to show its wizard.
        let how = if args.silent { cmdline::Inner::Silent } else { cmdline::Inner::Passive };
        return inner::run_plain(how, &args, None);
    }
    if let Some(file) = &args.check {
        return match window::run(&args, window::Start::Check(PathBuf::from(file))) {
            window::Ended::Code(code) => code,
            window::Ended::Fallback => {
                let _ = std::fs::write(file, "{\"ok\":false,\"why\":\"the window couldn't be made\"}\n");
                1
            }
        };
    }

    let start = if system::app_open(&system::app_dirs(args.dir.as_deref())) { window::Start::Ask } else { window::Start::Install };
    let ended = if wry::webview_version().is_err() { window::Ended::Fallback } else { window::run(&args, start) };
    match ended {
        // No WebView2, or no window: the setup inside's own progress window (/P), so none of its wizard's
        // pages, which offer to run an older version's uninstaller first. It fetches WebView2 if it's
        // missing, into this run's own Temp folder. /R opens the app after, as the window does.
        window::Ended::Fallback => inner::run_plain(cmdline::Inner::Fallback, &args, Some(&ask_update)),
        window::Ended::Code(code) => {
            if code == outcome::NO_TEMP {
                say("The setup couldn't make its folder in your Temp folder, so nothing was installed.");
            }
            code
        }
    }
}
