//! The setup's command line, read the way an NSIS setup reads its own, so that the switches winget and
//! scripts already pass mean the same here: `/S` is silent, and `/D=` sets the install folder. The
//! rest goes on to the NSIS setup inside, as it was written.

/// What the command line asks for.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Args {
    /// `/S`: no window at all, as NSIS takes it.
    pub silent: bool,
    /// `/P`, as the setup inside takes it: its own progress window and no questions. This setup then
    /// shows nothing of its own and passes it on as written.
    pub passive: bool,
    /// `/D=`: the install folder, everything after it to the end of the line, as NSIS takes it.
    pub dir: Option<String>,
    /// Everything before ` /D=`, as written, without the spaces round it: passed on to the setup inside.
    pub rest: String,
    /// `--check <file>`: load the window's page, write what it found to the file, install nothing.
    pub check: Option<String>,
    /// `--check` with anything else on the line, or without its one file: refused, nothing runs.
    pub refused: bool,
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

/// The whole command line, as this setup reads it.
pub fn parse_line(line: &str) -> Args {
    let (before, args) = after_program(line);
    parse_after(before, args)
}

/// The switches after a program name that ended with a space.
#[cfg(test)]
pub fn parse(args: &str) -> Args {
    parse_after(Some(' '), args)
}

/// `--check` and its one file, or None if the line isn't `--check`'s. A file with spaces is quoted;
/// anything after the file refuses it all.
fn check_line(args: &str) -> Option<Result<String, ()>> {
    let t = args.trim_matches(' ');
    let after = t.strip_prefix("--check")?;
    if !(after.is_empty() || after.starts_with(' ')) {
        return None;
    }
    let after = after.trim_start_matches(' ');
    let (file, left) = match after.strip_prefix('"') {
        Some(q) => match q.find('"') {
            Some(j) => (&q[..j], &q[j + 1..]),
            None => return Some(Err(())),
        },
        None => match after.find(' ') {
            Some(j) => (&after[..j], &after[j..]),
            None => (after, ""),
        },
    };
    if file.is_empty() || file.contains('"') || !left.trim_matches(' ').is_empty() {
        return Some(Err(()));
    }
    Some(Ok(file.to_string()))
}

/// Whether the setup inside will take the line as passive: its GetOptions finds `/P` as any `/`
/// followed by a P, either case, wherever it is. Read as widely here, so the window never shows for a
/// line the setup inside takes as passive.
fn passive_in(rest: &str) -> bool {
    rest.as_bytes().windows(2).any(|w| w[0] == b'/' && (w[1] == b'P' || w[1] == b'p'))
}

/// Reads the switches after the program's name. NSIS's own rules: a switch is `/` then its name, up
/// to a space or the end; `/S` is silent only as a capital S on its own; `/D=` counts only after a
/// space, is always the last switch, and takes the rest of the line, spaces and all, with no quotes.
/// A quoted switch isn't one. A `/D=...` straight after a quoted name isn't one either, and isn't
/// passed on, where a space would make it one. `--check <file>`, as the whole line, is this setup's own.
fn parse_after(before: Option<char>, args: &str) -> Args {
    match check_line(args) {
        Some(Ok(file)) => return Args { check: Some(file), ..Args::default() },
        Some(Err(())) => return Args { refused: true, ..Args::default() },
        None => {}
    }

    let mut out = Args::default();
    let b = args.as_bytes();
    // The character before the switches, so " /D=" matches at the very start only as it does in NSIS.
    let padded = format!("{}{args}", if before == Some(' ') { ' ' } else { '\0' });
    let p = padded.as_bytes();
    let mut i = 0usize;
    let mut cut = b.len();
    let mut from = 0usize;
    while i < b.len() {
        while i < b.len() && b[i] == b' ' {
            i += 1;
        }
        if i >= b.len() {
            break;
        }
        let token = i;
        let mut seek = b' ';
        if b[i] == b'"' {
            i += 1;
            seek = b'"';
        }
        let end_of_arg = |at: usize| at >= b.len() || b[at] == b' ';
        if seek == b' ' && b[i..].starts_with(b"--check") && end_of_arg(i + 7) {
            out.refused = true;
        }
        if i < b.len() && b[i] == b'/' {
            let name = i + 1;
            if name < b.len() && b[name] == b'S' && end_of_arg(name + 1) {
                out.silent = true;
            }
            // " /D=": in `padded`, args[i] is at i + 1, so the character before it is at i
            if p.get(i..i + 4) == Some(b" /D=") {
                out.dir = Some(args[i + 3..].to_string());
                cut = i;
                break;
            }
            if token == 0 && before != Some(' ') && b[name..].starts_with(b"D=") {
                // NSIS skips it as a switch it doesn't know; after a space the setup inside wouldn't.
                from = b[i..].iter().position(|&c| c == b' ').map_or(b.len(), |k| i + k);
            }
            i = name;
        }
        while i < b.len() && b[i] != seek {
            i += 1;
        }
        if i < b.len() && b[i] == b'"' {
            i += 1;
        }
    }
    if out.refused {
        return Args { refused: true, ..Args::default() };
    }
    out.rest = args[from.min(cut)..cut].trim_matches(' ').to_string();
    out.passive = passive_in(&out.rest);
    out
}

/// The command line the setup inside runs with: its own path, quoted, then this setup's switches,
/// then the user's, then `/D=` last, as NSIS needs it.
pub fn inner_line(exe: &str, own: &[&str], args: &Args) -> String {
    let mut line = format!("\"{exe}\"");
    for s in own {
        line.push(' ');
        line.push_str(s);
    }
    if !args.rest.is_empty() {
        line.push(' ');
        line.push_str(&args.rest);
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

    #[test]
    fn skips_the_program_name_as_nsis_does() {
        assert_eq!(after_program(r#""C:\a b\setup.exe" /S"#), (Some('"'), " /S"));
        assert_eq!(after_program(r#""C:\a b\setup.exe""#), (Some('"'), ""));
        assert_eq!(after_program(r"C:\a\setup.exe /S /D=C:\x"), (Some(' '), r"/S /D=C:\x"));
        assert_eq!(after_program(r"setup.exe"), (None, ""));
        assert_eq!(after_program(r#""setup.exe"/S"#), (Some('"'), "/S"));
    }

    #[test]
    fn d_straight_after_a_quoted_name_isnt_one() {
        // NSIS reads `"setup.exe"/D=C:\x /S` as silent, with no folder: the /D= has no space before it.
        let a = parse_line(r#""setup.exe"/D=C:\x /S"#);
        assert!(a.silent);
        assert_eq!(a.dir, None);
        assert_eq!(a.rest, "/S", "the /D= token isn't passed on, where the space before it would make it one");
        let a = parse_line(r#""setup.exe" /D=C:\x /S"#);
        assert!(!a.silent);
        assert_eq!(a.dir.as_deref(), Some(r"C:\x /S"));
        let a = parse_line(r"setup.exe /D=C:\x");
        assert_eq!(a.dir.as_deref(), Some(r"C:\x"));
        let a = parse_line(r#""setup.exe"/S /D=C:\x"#);
        assert!(a.silent);
        assert_eq!(a.dir.as_deref(), Some(r"C:\x"));
        assert_eq!(a.rest, "/S");
    }

    #[test]
    fn passive_is_any_slash_p_as_the_setup_inside_reads_it() {
        assert!(parse("/P").passive);
        assert!(parse("/p /R").passive);
        assert!(parse("/NS /PASSIVE").passive);
        assert!(!parse("/S /R").passive);
        assert!(!parse(r"/S /D=C:\Programs\x").passive, "the folder isn't the setup's switches");
        assert_eq!(parse("/P /D=C:\\x").rest, "/P");
    }

    #[test]
    fn silent_is_a_capital_s_on_its_own() {
        assert!(parse("/S").silent);
        assert!(parse(" /S ").silent);
        assert!(parse("/NCRC /S").silent);
        assert!(!parse("/s").silent);
        assert!(!parse("/SD").silent);
        assert!(!parse("S").silent);
        assert!(!parse("\"/S\"").silent, "a quoted switch isn't one");
        assert!(!parse("").silent);
    }

    #[test]
    fn d_takes_the_rest_of_the_line() {
        let a = parse(r"/S /D=C:\Program Files\My Buddies");
        assert!(a.silent);
        assert_eq!(a.dir.as_deref(), Some(r"C:\Program Files\My Buddies"));
        assert_eq!(a.rest, "/S");
        let a = parse(r"/D=C:\x /S");
        assert!(!a.silent, "/D= is last: a /S after it is part of the path");
        assert_eq!(a.dir.as_deref(), Some(r"C:\x /S"));
        assert_eq!(a.rest, "");
    }

    #[test]
    fn d_counts_only_after_a_space() {
        let a = parse(r#""/D=C:\x""#);
        assert_eq!(a.dir, None);
        let a = parse(r"/NS/D=C:\x");
        assert_eq!(a.dir, None);
        assert_eq!(a.rest, r"/NS/D=C:\x");
        let a = parse(r"/d=C:\x");
        assert_eq!(a.dir, None, "/D= is a capital D, as in NSIS");
    }

    #[test]
    fn other_switches_pass_on_as_written() {
        let a = parse(r#"/NS   /P "/X=a b" /D=C:\x"#);
        assert_eq!(a.rest, r#"/NS   /P "/X=a b""#);
        assert_eq!(a.dir.as_deref(), Some(r"C:\x"));
        assert!(!a.silent);
    }

    #[test]
    fn a_quoted_argument_with_s_inside_isnt_silent() {
        let a = parse(r#""x /S y" /NS"#);
        assert!(!a.silent);
        assert_eq!(a.rest, r#""x /S y" /NS"#);
    }

    #[test]
    fn check_is_the_whole_line() {
        assert_eq!(parse(r#"--check "C:\out dir\check.txt""#).check.as_deref(), Some(r"C:\out dir\check.txt"));
        assert_eq!(parse(r"--check C:\o\c.txt").check.as_deref(), Some(r"C:\o\c.txt"));
        assert_eq!(parse_line(r#""setup.exe" --check "C:\o\c.txt" "#).check.as_deref(), Some(r"C:\o\c.txt"));
    }

    #[test]
    fn check_with_anything_else_is_refused() {
        for line in [
            r"--check C:\o\c.txt /S",
            r#"--check "C:\o\c.txt" /S"#,
            r"--check C:\out dir\c.txt",
            r"--check",
            r#"--check """#,
            r#"--check "C:\o\c.txt"#,
            r"/S --check C:\o\c.txt",
        ] {
            let a = parse(line);
            assert!(a.refused, "{line}");
            assert!(!a.silent && a.check.is_none() && a.dir.is_none(), "{line}");
        }
        assert_eq!(parse(r"/S /D=C:\x --check").dir.as_deref(), Some(r"C:\x --check"), "inside the folder, it's the folder's");
        assert!(!parse(r"/S --checked").refused, "only --check itself");
        assert!(!parse(r#"/S "--check""#).refused, "a quoted argument isn't one");
    }

    #[test]
    fn the_inner_line_keeps_d_last() {
        let a = parse(r"/NS /D=C:\a b");
        assert_eq!(inner_line(r"C:\t\setup.exe", &["/S", "/R"], &a), r#""C:\t\setup.exe" /S /R /NS /D=C:\a b"#);
        let a = parse("");
        assert_eq!(inner_line(r"C:\t\setup.exe", &["/S"], &a), r#""C:\t\setup.exe" /S"#);
        let a = parse("/S");
        assert_eq!(inner_line(r"C:\t\setup.exe", &[], &a), r#""C:\t\setup.exe" /S"#);
    }
}
