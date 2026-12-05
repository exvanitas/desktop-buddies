//! What an exit code means, for the window and for whoever ran the setup. The setup's exit code is the
//! NSIS setup's own, passed through; this program's own failures have codes of their own, which NSIS
//! never uses.

/// The NSIS setup finished.
pub const DONE: u32 = 0;
/// The NSIS setup was cancelled, or the person said Not now.
pub const CANCELLED: u32 = 1;
/// The NSIS setup stopped itself: it couldn't close the app, or write to the folder, or was told not to.
pub const STOPPED: u32 = 2;
/// The setup inside this exe is missing, cut short or not the one built in.
pub const BAD_PAYLOAD: u32 = 10;
/// The private folder for the setup couldn't be made, or the setup couldn't be written to it.
pub const NO_TEMP: u32 = 11;
/// The setup couldn't be started, or waited for.
pub const NOT_STARTED: u32 = 12;
/// This exe was built without a setup inside: a development build.
pub const NOT_BUILT: u32 = 13;
/// The command line had `--check` with something else, or without its file: nothing ran.
pub const REFUSED: u32 = 14;

/// How the window shows an ending.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    Done,
    Cancelled,
    Stopped,
    BadPayload,
    NoTemp,
    NotStarted,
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
            Outcome::Other(_) => "other",
        }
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
        assert_eq!(from_code(3), Outcome::Other(3));
        assert_eq!(from_code(0xC000_0005), Outcome::Other(0xC000_0005));
    }

    #[test]
    fn ours_never_take_an_nsis_code() {
        for c in [BAD_PAYLOAD, NO_TEMP, NOT_STARTED, NOT_BUILT, REFUSED] {
            assert!(c > STOPPED, "{c}");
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
}
