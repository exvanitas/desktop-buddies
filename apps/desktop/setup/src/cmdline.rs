//! The setup's command line, in one strict grammar. Nothing: the window. Or any of `/S` (silent),
//! `/P` (the NSIS setup's progress, no questions) and `/R` (open the app after), each on its own, then
//! `/D=<folder>` last, as NSIS reads it: after a space, the rest of the line, spaces and all. Or
//! `--check <file>` alone. Anything else (another switch, a quoted one, `/S` with `/P`, a tab, or a line
//! that isn't valid UTF-16, which never gets this far) is refused: nothing runs, and the exit code is
//! 14. The NSIS setup inside gets only the switches read here, never the line as it was written.

/// What the command line asks for.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Args {
    /// `/S`: no window at all.
    pub silent: bool,
    /// `/P`: the NSIS setup's own progress window, and no questions.
    pub passive: bool,
    /// `/R`: open the app once it's installed. The window always does.
    pub open: bool,
    /// `/D=`: the install folder.
    pub dir: Option<String>,
    /// `--check <file>`: load the window's page, write what it found to the file, install nothing.
    pub check: Option<String>,
}

/// How the NSIS setup inside runs. Each way gives it a switch of its own, `/S` or `/P`, so it never
/// shows a wizard: it has none, and without either it refuses to run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Inner {
    /// `/S`: nothing on screen. `/R` only if the user gave it.
    Silent,
    /// `/P`: its own progress window, no questions. `/R` only if the user gave it.
    Passive,
    /// Under this setup's window: `/S /R`, silent, and the app opened after.
    Shown,
    /// Without WebView2, or without a window: `/P /R`, its progress window instead of this setup's.
    Fallback,
}

impl Inner {
    fn own(self) -> &'static [&'static str] {
        match self {
            Inner::Silent => &["/S"],
            Inner::Passive => &["/P"],
            Inner::Shown => &["/S", "/R"],
            Inner::Fallback => &["/P", "/R"],
        }
    }
}

/// The command line after the program's own name, skipped as NSIS skips it: up to the closing quote if
/// it starts with one, else up to the first space, then one character more. With it, the character
/// that ended the name, which NSIS still sees: ` /D=` counts at the very start only after a space.
pub fn after_program(line: &str) -> (Option<char>, &str) {
    let (seek, from) = if let Some(rest) = line.strip_prefix('"') { ('"', rest) } else { (' ', line) };
    match from.find(seek) {
        // CharNext: past the quote or the space that ended the name, one byte either way
        Some(i) => (Some(seek), &from[i + 1..]),
        None => (None, ""),
    }
}

/// The whole command line, as this setup reads it. Err: refused. An unquoted program name ends only at
/// a space, so a tab or any other control character in it (`setup.exe<TAB>/S`, which a launcher can
/// give) would hide switches inside the name: refused, never read as no switches.
pub fn parse_line(line: &str) -> Result<Args, ()> {
    if !line.starts_with('"') && line.split(' ').next().unwrap_or("").chars().any(char::is_control) {
        return Err(());
    }
    let (before, args) = after_program(line);
    parse_after(before, args)
}

/// The switches after a program name that ended with a space.
#[cfg(test)]
pub fn parse(args: &str) -> Result<Args, ()> {
    parse_after(Some(' '), args)
}

/// Space or tab: what `--check`'s line is split on.
fn ws(c: char) -> bool {
    c == ' ' || c == '\t'
}

/// A full path to the report: a drive's (`C:\` or `C:/`) or a share's (`\\server\share`), never one
/// that starts with `/`, which reads as a switch, and nothing relative to wherever the setup was started.
fn absolute(file: &str) -> bool {
    let b = file.as_bytes();
    let drive = b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/');
    let share = b.len() >= 3 && b[0] == b'\\' && b[1] == b'\\' && b[2] != b'?' && b[2] != b'.' && b[2] != b'\\';
    (drive || share) && !file.chars().any(|c| c.is_control() || c == '"')
}

/// `--check <file>` as the whole line: `--check`, space or tab, one absolute file (quoted if it has
/// spaces), and nothing else. None if the line doesn't start with `--check`; Err if it does, any other
/// way. (`--check` anywhere else is just a word this setup doesn't take, and refused as one.)
fn check_line(args: &str) -> Option<Result<String, ()>> {
    let after = args.trim_matches(ws).strip_prefix("--check")?;
    if !after.starts_with(ws) {
        return Some(Err(()));
    }
    let after = after.trim_start_matches(ws);
    let (file, left) = match after.strip_prefix('"') {
        Some(q) => match q.find('"') {
            Some(j) => (&q[..j], &q[j + 1..]),
            None => return Some(Err(())),
        },
        None => match after.find(ws) {
            Some(j) => (&after[..j], &after[j..]),
            None => (after, ""),
        },
    };
    if !absolute(file) || !left.trim_matches(ws).is_empty() {
        return Some(Err(()));
    }
    Some(Ok(file.to_string()))
}

/// A folder `/D=` can give: something, with no quote (NSIS takes one as part of the name) and no
/// control character. Whether it's a folder NSIS can install to is NSIS's to say.
fn plain_dir(dir: &str) -> bool {
    !dir.is_empty() && !dir.chars().any(|c| c.is_control() || c == '"')
}

fn parse_after(before: Option<char>, args: &str) -> Result<Args, ()> {
    if let Some(check) = check_line(args) {
        return check.map(|file| Args { check: Some(file), ..Args::default() });
    }
    let mut out = Args::default();
    let mut rest = args;
    loop {
        let token = rest.trim_start_matches(' ');
        if token.is_empty() {
            break;
        }
        // NSIS takes " /D=" only after a space: at the very start, only if the name ended with one
        let spaced = token.len() < rest.len() || rest.len() < args.len() || before == Some(' ');
        if let Some(dir) = token.strip_prefix("/D=") {
            if !spaced || !plain_dir(dir) {
                return Err(());
            }
            out.dir = Some(dir.to_string());
            break;
        }
        let end = token.find(' ').unwrap_or(token.len());
        match &token[..end] {
            "/S" => out.silent = true,
            "/P" => out.passive = true,
            "/R" => out.open = true,
            _ => return Err(()),
        }
        rest = &token[end..];
    }
    if out.silent && out.passive {
        return Err(());
    }
    Ok(out)
}

/// The NSIS setup's command line: its own path, quoted, then its own switch for the way it runs, `/R`
/// if the user gave it for /S or /P, `/NOCLOSE` unless the app may be closed, and `/D=` last.
pub fn inner_line(exe: &str, how: Inner, args: &Args, close: bool) -> String {
    let mut line = format!("\"{exe}\"");
    for s in how.own() {
        line.push(' ');
        line.push_str(s);
    }
    if args.open && matches!(how, Inner::Silent | Inner::Passive) {
        line.push_str(" /R");
    }
    if !close {
        line.push_str(" /NOCLOSE");
    }
    if let Some(dir) = &args.dir {
        line.push_str(" /D=");
        line.push_str(dir);
    }
    line
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(line: &str) -> Args {
        parse(line).unwrap_or_else(|_| panic!("refused: {line:?}"))
    }

    #[test]
    fn skips_the_program_name_as_nsis_does() {
        assert_eq!(after_program(r#""C:\a b\setup.exe" /S"#), (Some('"'), " /S"));
        assert_eq!(after_program(r#""C:\a b\setup.exe""#), (Some('"'), ""));
        assert_eq!(after_program(r"C:\a\setup.exe /S /D=C:\x"), (Some(' '), r"/S /D=C:\x"));
        assert_eq!(after_program(r"setup.exe"), (None, ""));
        assert_eq!(after_program(r#""setup.exe"/S"#), (Some('"'), "/S"));
    }

    #[test]
    fn nothing_is_the_window() {
        for line in ["", " ", "   "] {
            assert_eq!(ok(line), Args::default(), "{line:?}");
        }
        assert_eq!(parse_line(r#""C:\a b\setup.exe""#), Ok(Args::default()));
        assert_eq!(parse_line(r#""C:\a b\setup.exe"  "#), Ok(Args::default()));
    }

    #[test]
    fn the_switches_it_takes() {
        assert_eq!(ok("/S"), Args { silent: true, ..Args::default() });
        assert_eq!(ok("/P"), Args { passive: true, ..Args::default() });
        assert_eq!(ok("/R"), Args { open: true, ..Args::default() });
        assert_eq!(ok("/P /R"), Args { passive: true, open: true, ..Args::default() });
        assert_eq!(ok(" /S  /R "), Args { silent: true, open: true, ..Args::default() });
        assert_eq!(ok("/S /S"), Args { silent: true, ..Args::default() });
        assert_eq!(parse_line(r#""setup.exe"/S"#), Ok(Args { silent: true, ..Args::default() }));
    }

    #[test]
    fn d_is_last_and_takes_the_rest_of_the_line() {
        let a = ok(r"/S /D=C:\Program Files\My Buddies");
        assert!(a.silent);
        assert_eq!(a.dir.as_deref(), Some(r"C:\Program Files\My Buddies"));
        let a = ok(r"/D=C:\x /S");
        assert!(!a.silent, "/D= is last: a /S after it is part of the folder");
        assert_eq!(a.dir.as_deref(), Some(r"C:\x /S"));
        assert_eq!(parse_line(r"setup.exe /D=C:\x").unwrap().dir.as_deref(), Some(r"C:\x"));
        assert_eq!(parse_line(r#""setup.exe" /D=C:\x"#).unwrap().dir.as_deref(), Some(r"C:\x"));
    }

    #[test]
    fn refuses_everything_else() {
        for line in [
            "/ARGS", r#"/ARGS "C:/Pictures""#, r#"/ARGS "example /P""#, "/UPDATE", "/NS", "/NCRC", "/s", "/p", "/r", "/SD", "/PASSIVE", "/S /P",
            "/P /S", "S", "-S", "--S", r#""/S""#, r#""/P" /S"#, "/S\t", "\t/S", "/S\t/R", "/S /X", "/NOCLOSE", "/S /NOCLOSE", "/D=", r#"/D="C:\x""#,
            "/D=C:\\x\ty", "/d=C:\\x", "/S /d=C:\\x", "junk", "/S junk", "/S --check C:\\o\\c.txt", "--checked C:\\o\\c.txt", "/", "//S",
        ] {
            assert_eq!(parse(line), Err(()), "{line:?}");
        }
        // a tab or another control character in an unquoted program name hides what follows it
        for line in ["setup.exe\t/S", "C:\\t\\setup.exe\t/S /D=C:\\x", "setup.exe\t", "set\u{1}up.exe /S", "setup.exe\r\n/S"] {
            assert_eq!(parse_line(line), Err(()), "{line:?}");
        }
        assert_eq!(parse_line("\"setup.exe\"\t/S"), Err(()), "a tab after a quoted name is no switch either");
        // " /D=" with no space before it is no folder to NSIS either
        assert_eq!(parse_line(r#""setup.exe"/D=C:\x"#), Err(()));
        assert_eq!(parse_after(None, r"/D=C:\x"), Err(()));
    }

    #[test]
    fn check_is_the_whole_line() {
        assert_eq!(ok(r#"--check "C:\out dir\check.txt""#).check.as_deref(), Some(r"C:\out dir\check.txt"));
        assert_eq!(ok(r"--check C:\o\c.txt").check.as_deref(), Some(r"C:\o\c.txt"));
        assert_eq!(ok(r"--check C:/o/c.txt").check.as_deref(), Some(r"C:/o/c.txt"));
        assert_eq!(ok(r"--check \\server\share\c.txt").check.as_deref(), Some(r"\\server\share\c.txt"));
        assert_eq!(ok("\t--check\tC:\\o\\c.txt\t").check.as_deref(), Some(r"C:\o\c.txt"), "tabs are spaces here");
        assert_eq!(parse_line(r#""setup.exe" --check "C:\o\c.txt" "#).unwrap().check.as_deref(), Some(r"C:\o\c.txt"));
        let a = ok(r"--check C:\o\c.txt");
        assert!(!a.silent && !a.passive && !a.open && a.dir.is_none());
    }

    #[test]
    fn check_with_anything_else_is_refused() {
        for line in [
            r"--check C:\o\c.txt /S",
            r#"--check "C:\o\c.txt" /S"#,
            "--check\tC:\\o\\c.txt /S",
            "--check\treport.json /S",
            "\t--check C:\\o\\c.txt /S",
            r"--check C:\out dir\c.txt",
            r"--check",
            r#"--check """#,
            r#"--check "C:\o\c.txt"#,
            r"/S --check C:\o\c.txt",
            "/S\t--check C:\\o\\c.txt",
            r"--check /S",
            r"--check /S C:\o\c.txt",
            r"--check report.json",
            r"--check .\report.json",
            r"--check \report.json",
            r"--check C:report.json",
            r"--check \\?\C:\o\c.txt",
            r"--check \\.\pipe\x",
            r"/S /D=C:\x --check",
        ] {
            let a = parse(line);
            // the last is a folder with --check in its name, as NSIS would read it: a folder, not a check
            if line == r"/S /D=C:\x --check" {
                assert_eq!(a.unwrap().dir.as_deref(), Some(r"C:\x --check"));
                continue;
            }
            assert_eq!(a, Err(()), "{line}");
        }
    }

    #[test]
    fn the_inner_line_is_only_what_was_read() {
        let exe = r"C:\t\setup.exe";
        assert_eq!(inner_line(exe, Inner::Shown, &ok(""), false), r#""C:\t\setup.exe" /S /R /NOCLOSE"#);
        assert_eq!(inner_line(exe, Inner::Shown, &ok(""), true), r#""C:\t\setup.exe" /S /R"#);
        assert_eq!(inner_line(exe, Inner::Fallback, &ok(r"/D=C:\a b"), false), r#""C:\t\setup.exe" /P /R /NOCLOSE /D=C:\a b"#);
        assert_eq!(inner_line(exe, Inner::Shown, &ok("/R"), false), r#""C:\t\setup.exe" /S /R /NOCLOSE"#, "/R once");
        assert_eq!(inner_line(exe, Inner::Silent, &ok("/S"), true), r#""C:\t\setup.exe" /S"#);
        assert_eq!(inner_line(exe, Inner::Silent, &ok(r"/S /R /D=D:\B"), true), r#""C:\t\setup.exe" /S /R /D=D:\B"#);
        assert_eq!(inner_line(exe, Inner::Passive, &ok("/P"), true), r#""C:\t\setup.exe" /P"#);
        assert_eq!(inner_line(exe, Inner::Passive, &ok("/R /P"), true), r#""C:\t\setup.exe" /P /R"#);
    }
}
