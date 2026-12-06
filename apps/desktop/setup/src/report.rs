//! What the NSIS setup says it did, in setup-report.txt in its %TEMP%, the work folder: UTF-16LE with a
//! byte order mark, one `name=value` a line. It writes `dir=` as it starts, then, once it's done,
//! `dir=`, `version=`, `launched=` (1 if it opened the app), `desktop=` (1 if it made the desktop
//! shortcut) and `done=1`. The window shows what it says
//! and never works it out for itself. (installer.nsi's Report.)

/// The report's file name, in the work folder.
pub const FILE: &str = "setup-report.txt";

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Report {
    /// The folder it's installing to, or installed to.
    pub dir: Option<String>,
    pub version: Option<String>,
    /// It opened the app (/R), as far as it could tell.
    pub launched: bool,
    /// It made the desktop shortcut, a nicety it doesn't stop for.
    pub desktop: bool,
    /// It got to the end.
    pub done: bool,
}

/// A report as read from its file: anything that isn't UTF-16LE with its byte order mark says nothing.
pub fn parse(bytes: &[u8]) -> Report {
    let mut out = Report::default();
    let Some(body) = bytes.strip_prefix(&[0xFF, 0xFE]) else { return out };
    if body.len() % 2 != 0 {
        return out;
    }
    let units: Vec<u16> = body.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    let Ok(text) = String::from_utf16(&units) else { return out };
    for line in text.split("\r\n") {
        let Some((name, value)) = line.split_once('=') else { continue };
        match name {
            "dir" if !value.is_empty() => out.dir = Some(value.to_string()),
            "version" if !value.is_empty() => out.version = Some(value.to_string()),
            "launched" => out.launched = value == "1",
            "desktop" => out.desktop = value == "1",
            "done" => out.done = value == "1",
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utf16(s: &str) -> Vec<u8> {
        let mut b = vec![0xFF, 0xFE];
        for u in s.encode_utf16() {
            b.extend_from_slice(&u.to_le_bytes());
        }
        b
    }

    #[test]
    fn reads_what_the_nsis_setup_writes() {
        let started = parse(&utf16("dir=D:\\Apps\\Zoë\\Desktop Buddies\r\n"));
        assert_eq!(started, Report { dir: Some(r"D:\Apps\Zoë\Desktop Buddies".into()), ..Report::default() });
        let done = parse(&utf16("dir=D:\\a=b\r\nversion=1.0.2\r\nlaunched=1\r\ndesktop=1\r\ndone=1\r\n"));
        assert_eq!(done, Report { dir: Some(r"D:\a=b".into()), version: Some("1.0.2".into()), launched: true, desktop: true, done: true });
        assert!(!parse(&utf16("dir=D:\\x\r\nversion=1.0.2\r\nlaunched=0\r\ndone=1\r\n")).launched);
    }

    #[test]
    fn anything_else_says_nothing() {
        assert_eq!(parse(b""), Report::default());
        assert_eq!(parse(b"dir=C:\\x\r\ndone=1\r\n"), Report::default(), "no byte order mark");
        assert_eq!(parse(&[0xFF, 0xFE, 0x41]), Report::default(), "half a character");
        assert_eq!(parse(&[0xFF, 0xFE, 0x00, 0xD8]), Report::default(), "an unpaired surrogate");
        assert_eq!(parse(&utf16("done=yes\r\nlaunched=true\r\ndir=\r\n")), Report::default());
    }
}
