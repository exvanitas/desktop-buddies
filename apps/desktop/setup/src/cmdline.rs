//! The setup's command line, read the way an NSIS setup reads its own, so that the switches winget and
//! scripts already pass mean the same here: `/S` is silent, and `/D=` sets the install folder. The
//! rest goes on to the NSIS setup inside, as it was written.

/// What the command line asks for.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Args {
    /// `/S`: no window at all, as NSIS takes it.
    pub silent: bool,
    /// `/D=`: the install folder, everything after it to the end of the line, as NSIS takes it.
    pub dir: Option<String>,
    /// Everything before ` /D=`, as written, without the spaces round it: passed on to the setup inside.
    pub rest: String,
    /// `--check <file>`: load the window's page, write what it found to the file, install nothing.
    pub check: Option<String>,
}

/// The command line after the program's own name, skipped as NSIS skips it: up to the closing quote if
/// it starts with one, else up to the first space, then one character more.
pub fn after_program(line: &str) -> &str {
    let (seek, from) = if let Some(rest) = line.strip_prefix('"') { ('"', rest) } else { (' ', line) };
    match from.find(seek) {
        Some(i) => {
            let rest = &from[i..];
            // CharNext: past the quote or the space that ended the name
            let mut chars = rest.chars();
            chars.next();
            chars.as_str()
        }
        None => "",
    }
}

/// Reads the switches after the program's name. NSIS's own rules: a switch is `/` then its name, up
/// to a space or the end; `/S` is silent only as a capital S on its own; `/D=` counts only after a
/// space, is always the last switch, and takes the rest of the line, spaces and all, with no quotes.
/// A quoted switch isn't one. `--check <file>`, as the whole line, is this setup's own.
pub fn parse(args: &str) -> Args {
    let trimmed = args.trim_matches(' ');
    if let Some(file) = trimmed.strip_prefix("--check ") {
        let file = file.trim_matches(' ');
        let file = file.strip_prefix('"').and_then(|f| f.strip_suffix('"')).unwrap_or(file);
        return Args { check: Some(file.to_string()), ..Args::default() };
    }

    let mut out = Args::default();
    let b = args.as_bytes();
    // A leading space, so " /D=" matches at the very start too, as it does after NSIS's skipped name.
    let padded = format!(" {args}");
    let p = padded.as_bytes();
    let mut i = 0usize;
    let mut cut = b.len();
    while i < b.len() {
        while i < b.len() && b[i] == b' ' {
            i += 1;
        }
        if i >= b.len() {
            break;
        }
        let mut seek = b' ';
        if b[i] == b'"' {
            i += 1;
            seek = b'"';
        }
        if i < b.len() && b[i] == b'/' {
            let name = i + 1;
            let end_of_arg = |at: usize| at >= b.len() || b[at] == b' ';
            if name < b.len() && b[name] == b'S' && end_of_arg(name + 1) {
                out.silent = true;
            }
            // " /D=": in `padded`, args[i] is at i + 1, so the space before it is at i
            if p.get(i..i + 4) == Some(b" /D=") {
                out.dir = Some(args[i + 3..].to_string());
                cut = i;
                break;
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
    out.rest = args[..cut].trim_matches(' ').to_string();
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
        assert_eq!(after_program(r#""C:\a b\setup.exe" /S"#), " /S");
        assert_eq!(after_program(r#""C:\a b\setup.exe""#), "");
        assert_eq!(after_program(r"C:\a\setup.exe /S /D=C:\x"), r"/S /D=C:\x");
        assert_eq!(after_program(r"setup.exe"), "");
        assert_eq!(after_program(r#""setup.exe"/S"#), "/S");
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
        let a = parse(r"/S --check C:\o\c.txt");
        assert_eq!(a.check, None);
        assert!(a.silent);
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
