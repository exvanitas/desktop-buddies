//! What an exit code means, for the window and for whoever ran the setup. The setup's exit code is the
//! NSIS setup's own, passed through: NSIS's 0, 1 and 2, and the codes of its own our script gives
//! (apps/desktop/setup/installer.nsi, 20 and up). This program's own failures have codes of their own,
//! 10 to 14, which the NSIS setup never uses.

/// The NSIS setup finished.
pub const DONE: u32 = 0;
/// The NSIS setup was cancelled, or the person said Not now.
pub const CANCELLED: u32 = 1;
/// The NSIS setup stopped itself, for a reason of NSIS's own.
pub const STOPPED: u32 = 2;
/// The setup inside this exe is missing, cut short or not the one built in.
pub const BAD_PAYLOAD: u32 = 10;
/// The private folder for the setup couldn't be made, or the setup couldn't be written to it.
pub const NO_TEMP: u32 = 11;
/// The setup couldn't be started, or waited for.
pub const NOT_STARTED: u32 = 12;
/// This exe was built without a setup inside: a development build.
pub const NOT_BUILT: u32 = 13;
/// The command line wasn't one this setup takes: nothing ran.
pub const REFUSED: u32 = 14;

/// The NSIS setup's own: run without /S or /P, which this program never does. (Named for the tests.)
#[allow(dead_code)]
pub const NEEDS_QUIET: u32 = 20;
/// Another install or uninstall of Desktop Buddies is running for this user.
pub const BUSY: u32 = 21;
/// Desktop Buddies is open, and /NOCLOSE said not to close it: nothing was changed. The window asks.
pub const APP_OPEN: u32 = 22;
/// Desktop Buddies is open and wouldn't close.
pub const NOT_CLOSED: u32 = 23;
/// A file couldn't be written (or, uninstalling, removed).
pub const FILES: u32 = 24;
/// The uninstaller couldn't be written.
pub const UNINSTALLER: u32 = 25;
/// Installed apps' entry, or the folder for the next install, couldn't be written (or removed).
pub const REGISTRY: u32 = 26;
/// WebView2 was missing and couldn't be installed.
pub const WEBVIEW2: u32 = 27;
/// The Start menu entry, or the app's id on it, couldn't be made.
pub const SHORTCUT: u32 = 28;
/// The folder given has someone else's files in it: nothing was written.
pub const FOLDER: u32 = 29;

/// How the window shows an ending.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    Done,
    Cancelled,
    Stopped,
    BadPayload,
    NoTemp,
    NotStarted,
    Busy,
    NotClosed,
    Files,
    NotRegistered,
    WebView2,
    Shortcut,
    Folder,
    Other(u32),
}

pub fn from_code(code: u32) -> Outcome {
    match code {
        DONE => Outcome::Done,
        CANCELLED => Outcome::Cancelled,
        STOPPED => Outcome::Stopped,
        BAD_PAYLOAD => Outcome::BadPayload,
        NO_TEMP => Outcome::NoTemp,
        NOT_STARTED => Outcome::NotStarted,
        BUSY => Outcome::Busy,
        APP_OPEN | NOT_CLOSED => Outcome::NotClosed,
        FILES => Outcome::Files,
        UNINSTALLER | REGISTRY => Outcome::NotRegistered,
        WEBVIEW2 => Outcome::WebView2,
        SHORTCUT => Outcome::Shortcut,
        FOLDER => Outcome::Folder,
        other => Outcome::Other(other),
    }
}

impl Outcome {
    /// The name the page knows it by (ui/words.ts has its words).
    pub fn key(&self) -> &'static str {
        match self {
            Outcome::Done => "done",
            Outcome::Cancelled => "cancelled",
            Outcome::Stopped => "stopped",
            Outcome::BadPayload => "bad-payload",
            Outcome::NoTemp => "no-temp",
            Outcome::NotStarted => "not-started",
            Outcome::Busy => "busy",
            Outcome::NotClosed => "not-closed",
            Outcome::Files => "files",
            Outcome::NotRegistered => "not-registered",
            Outcome::WebView2 => "webview2",
            Outcome::Shortcut => "shortcut",
            Outcome::Folder => "folder",
            Outcome::Other(_) => "other",
        }
    }
}

/// How it ended, in a few words for Windows' own message box: what the setup says when its page has
/// stopped (ui/words.ts has the page's own, longer words).
pub fn plain_words(code: u32, opened: bool) -> String {
    match from_code(code) {
        Outcome::Done if opened => "Desktop Buddies is installed and opening.".into(),
        Outcome::Done => "Desktop Buddies is installed. Open it from the Start menu.".into(),
        Outcome::Cancelled => "The setup stopped before it finished. Run it again to install Desktop Buddies.".into(),
        Outcome::BadPayload => "This setup is damaged, so nothing was installed. Download it again.".into(),
        Outcome::NoTemp => "The setup couldn't write to your Temp folder, so nothing was installed.".into(),
        Outcome::NotStarted => "Windows didn't let the setup run its installer, so nothing was installed.".into(),
        Outcome::Busy => "Another Desktop Buddies setup is running. Let it finish, then try again.".into(),
        Outcome::NotClosed => "Desktop Buddies is still open and wouldn't close. Quit it from the tray and run the setup again.".into(),
        Outcome::Files => "The setup couldn't write Desktop Buddies' files to its folder. Run it again.".into(),
        Outcome::NotRegistered => "Windows wouldn't let the setup add Desktop Buddies to Installed apps. Run it again.".into(),
        Outcome::WebView2 => "Desktop Buddies needs Microsoft Edge WebView2, and it couldn't be installed. Run the setup again.".into(),
        Outcome::Shortcut => "The setup couldn't add Desktop Buddies to the Start menu. Run it again.".into(),
        Outcome::Folder => "That folder already has other files in it, so nothing was installed. Pick an empty folder.".into(),
        Outcome::Stopped | Outcome::Other(_) => format!("The setup stopped with code {code}. Run it again. If it happens again, that code helps in a bug report."),
    }
}

/// The call that tells the page how it ended. `opened`: whether Desktop Buddies was seen running after
/// the setup said it was done. If it wasn't, the page says it's installed and where to open it.
pub fn finish_script(code: u32, opened: bool) -> String {
    let state = if code == DONE && !opened { "installed" } else { from_code(code).key() };
    format!("window.setupFinish({{\"state\":\"{state}\",\"code\":{code}}})")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nsis_codes_and_ours() {
        assert_eq!(from_code(0), Outcome::Done);
        assert_eq!(from_code(1), Outcome::Cancelled);
        assert_eq!(from_code(2), Outcome::Stopped);
        assert_eq!(from_code(10), Outcome::BadPayload);
        assert_eq!(from_code(11), Outcome::NoTemp);
        assert_eq!(from_code(12), Outcome::NotStarted);
        assert_eq!(from_code(21), Outcome::Busy);
        assert_eq!(from_code(22), Outcome::NotClosed);
        assert_eq!(from_code(23), Outcome::NotClosed);
        assert_eq!(from_code(24), Outcome::Files);
        assert_eq!(from_code(25), Outcome::NotRegistered);
        assert_eq!(from_code(26), Outcome::NotRegistered);
        assert_eq!(from_code(27), Outcome::WebView2);
        assert_eq!(from_code(28), Outcome::Shortcut);
        assert_eq!(from_code(29), Outcome::Folder);
        assert_eq!(from_code(20), Outcome::Other(20));
        assert_eq!(from_code(3), Outcome::Other(3));
        assert_eq!(from_code(0xC000_0005), Outcome::Other(0xC000_0005));
    }

    #[test]
    fn ours_never_take_an_nsis_code() {
        let nsis = [DONE, CANCELLED, STOPPED, NEEDS_QUIET, BUSY, APP_OPEN, NOT_CLOSED, FILES, UNINSTALLER, REGISTRY, WEBVIEW2, SHORTCUT, FOLDER];
        for c in [BAD_PAYLOAD, NO_TEMP, NOT_STARTED, NOT_BUILT, REFUSED] {
            assert!(!nsis.contains(&c), "{c}");
        }
    }

    #[test]
    fn the_page_hears_the_state_and_the_code() {
        assert_eq!(finish_script(0, true), r#"window.setupFinish({"state":"done","code":0})"#);
        assert_eq!(finish_script(2, true), r#"window.setupFinish({"state":"stopped","code":2})"#);
        assert_eq!(finish_script(2, false), r#"window.setupFinish({"state":"stopped","code":2})"#);
        assert_eq!(finish_script(3221225477, false), r#"window.setupFinish({"state":"other","code":3221225477})"#);
    }

    #[test]
    fn done_without_the_app_open_says_installed() {
        assert_eq!(finish_script(0, false), r#"window.setupFinish({"state":"installed","code":0})"#);
    }

    #[test]
    fn plain_words_for_every_ending() {
        assert!(plain_words(0, true).contains("opening"));
        assert!(plain_words(0, false).contains("Start menu"));
        assert!(plain_words(21, false).contains("Another Desktop Buddies setup is running"));
        assert!(plain_words(1223, false).contains("1223"));
        for code in [0, 1, 2, 10, 11, 12, 21, 22, 23, 24, 25, 26, 27, 28, 29, 3] {
            assert!(!plain_words(code, false).contains('\u{2014}'), "{code}");
        }
    }
}
