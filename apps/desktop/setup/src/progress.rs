//! How far the install has got. The NSIS setup says nothing under /S, so the window counts the
//! release's files as they land in the install folder: a file counts once it has its full size and
//! was written after the install started. NSIS gives each file its original modified time, so that
//! can't tell; the change time can, since any write moves it. An upgrade writes over files that are
//! there already, so presence alone wouldn't do.

/// What the window knows of one file in the install folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Seen {
    pub size: u64,
    /// When it was last written or changed, in the same units as the start.
    pub changed: u64,
}

/// The share of the release's files in place, 0 to `CAP` (100% waits for the setup's exit).
pub const CAP: f64 = 0.95;

pub fn fraction<'a>(files: &'a [(&'a str, u64)], started: u64, mut look: impl FnMut(&'a str) -> Option<Seen>) -> f64 {
    if files.is_empty() {
        return 0.0;
    }
    let done = files
        .iter()
        .filter(|(name, size)| matches!(look(name), Some(s) if s.size == *size && s.changed >= started))
        .count();
    (done as f64 / files.len() as f64).min(1.0) * CAP
}

/// Where the NSIS setup installs, as its .onInit decides: `/D=` if given; else the folder its last
/// install wrote down in the registry; else `%LOCALAPPDATA%\Desktop Buddies`.
pub fn install_dir(d: Option<&str>, last: Option<&str>, local_app_data: &str) -> String {
    match (d, last) {
        (Some(d), _) => d.to_string(),
        (None, Some(last)) if !last.is_empty() => last.to_string(),
        _ => format!("{}\\Desktop Buddies", local_app_data.trim_end_matches('\\')),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    const FILES: &[(&str, u64)] = &[("desktop-buddies.exe", 100), ("app/index.html", 10), ("LICENSE", 5), ("NOTICE", 7)];

    #[test]
    fn counts_files_written_since_the_start_at_full_size() {
        let mut disk: HashMap<&str, Seen> = HashMap::new();
        assert_eq!(fraction(FILES, 50, |n| disk.get(n).copied()), 0.0);
        disk.insert("desktop-buddies.exe", Seen { size: 100, changed: 60 });
        disk.insert("app/index.html", Seen { size: 4, changed: 60 }); // still being written
        disk.insert("LICENSE", Seen { size: 5, changed: 10 }); // the old install's, not yet written over
        assert_eq!(fraction(FILES, 50, |n| disk.get(n).copied()), 0.25 * CAP);
        disk.insert("app/index.html", Seen { size: 10, changed: 61 });
        disk.insert("LICENSE", Seen { size: 5, changed: 62 });
        disk.insert("NOTICE", Seen { size: 7, changed: 50 });
        assert_eq!(fraction(FILES, 50, |n| disk.get(n).copied()), CAP);
    }

    #[test]
    fn never_says_done_before_the_setup_does() {
        assert!(fraction(FILES, 0, |_| Some(Seen { size: 100, changed: 1 })) < 1.0);
        assert_eq!(fraction(&[], 0, |_| None), 0.0);
    }

    #[test]
    fn the_install_folder_is_nsis_s_choice() {
        let local = r"C:\Users\a\AppData\Local";
        assert_eq!(install_dir(Some(r"D:\Buddies"), Some(r"E:\Old"), local), r"D:\Buddies");
        assert_eq!(install_dir(None, Some(r"E:\Old"), local), r"E:\Old");
        assert_eq!(install_dir(None, Some(""), local), r"C:\Users\a\AppData\Local\Desktop Buddies");
        assert_eq!(install_dir(None, None, r"C:\L\"), r"C:\L\Desktop Buddies");
    }
}
