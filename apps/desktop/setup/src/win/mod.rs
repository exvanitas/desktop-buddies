//! Which way the setup goes: /S with no window; /P with the NSIS setup's own progress window; --check;
//! the window; or, without WebView2, the NSIS setup's own progress window.
mod folder;
mod inner;
mod system;
mod window;

use crate::{built, cmdline, outcome};
use std::path::PathBuf;

fn message(text: &str, caption: &str, style: windows::Win32::UI::WindowsAndMessaging::MESSAGEBOX_STYLE) -> windows::Win32::UI::WindowsAndMessaging::MESSAGEBOX_RESULT {
    use windows::Win32::UI::WindowsAndMessaging::MessageBoxW;
    let (text, caption) = (system::wide(text), system::wide(caption));
    unsafe { MessageBoxW(None, windows::core::PCWSTR(text.as_ptr()), windows::core::PCWSTR(caption.as_ptr()), style) }
}

fn say(text: &str) {
    use windows::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_OK};
    message(text, "Desktop Buddies setup", MB_OK | MB_ICONERROR);
}

/// What the person at the setup hears of an ending with no window to say it: the few that need saying.
pub fn tell(code: u32) {
    match code {
        outcome::NO_TEMP => say("The setup couldn't make its folder in your Temp folder, so nothing was installed."),
        outcome::BUSY => say("Another Desktop Buddies setup is running. Let it finish, then try again."),
        _ => {}
    }
}

/// Desktop Buddies is open, and the window can't ask: Windows' own question, Yes to update.
pub fn ask_update() -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{IDYES, MB_ICONQUESTION, MB_YESNO};
    let text = "Desktop Buddies is open. Update it now?\n\nIt closes, updates and opens again. Your buddies and settings stay as they are.";
    message(text, "Update Desktop Buddies?", MB_YESNO | MB_ICONQUESTION) == IDYES
}

/// The command line as Windows has it, or None if it isn't valid UTF-16: refused, never read as empty.
fn command_line() -> Option<String> {
    let p = unsafe { windows::Win32::System::Environment::GetCommandLineW() };
    unsafe { p.to_string() }.ok()
}

pub fn main() -> u32 {
    // Before anything else: any DLL this process loads from here on comes from System32, never from
    // the folder the setup was started from. (Its own imports are held to System32 by the linker's
    // DependentLoadFlags, build.rs.)
    unsafe {
        let _ = windows::Win32::System::LibraryLoader::SetDefaultDllDirectories(windows::Win32::System::LibraryLoader::LOAD_LIBRARY_SEARCH_SYSTEM32);
    }
    let Some(Ok(args)) = command_line().map(|line| cmdline::parse_line(&line)) else {
        return outcome::REFUSED;
    };
    if !built::BUILT {
        if !args.silent && !args.passive && args.check.is_none() {
            say("This is a development build of the setup, with nothing inside to install.");
        }
        return outcome::NOT_BUILT;
    }
    if args.silent || args.passive {
        // /S: nothing on screen at all. /P: the NSIS setup's own progress window, no questions. It
        // closes the app if it's open, as winget and scripts have always had it.
        let how = if args.silent { cmdline::Inner::Silent } else { cmdline::Inner::Passive };
        return inner::run_plain(how, &args);
    }
    if let Some(file) = &args.check {
        return window::run(&args, window::Start::Check(PathBuf::from(file)));
    }
    if wry::webview_version().is_err() {
        // No WebView2: the NSIS setup's own progress window (/P /R), which fetches WebView2 first.
        let code = inner::run_fallback(&args);
        tell(code);
        return code;
    }
    window::run(&args, window::Start::Install)
}
