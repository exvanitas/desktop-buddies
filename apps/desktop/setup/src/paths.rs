//! Paths as Windows hands them back.

/// `\\?\C:\x` as `C:\x`, `\\?\UNC\server\share\x` as `\\server\share\x`: what GetFinalPathNameByHandleW
/// gives, in the form a program has always been started from. Anything else, None.
pub fn plain(p: &str) -> Option<String> {
    if let Some(unc) = p.strip_prefix(r"\\?\UNC\") {
        return Some(format!(r"\\{unc}"));
    }
    let rest = p.strip_prefix(r"\\?\")?;
    let b = rest.as_bytes();
    (b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'\\').then(|| rest.to_string())
}

#[cfg(test)]
mod tests {
    use super::plain;

    #[test]
    fn plain_paths() {
        assert_eq!(plain(r"\\?\C:\Users\a\Temp\x").as_deref(), Some(r"C:\Users\a\Temp\x"));
        assert_eq!(plain(r"\\?\UNC\srv\share\x").as_deref(), Some(r"\\srv\share\x"));
        assert_eq!(plain(r"\\?\Volume{1234}\x"), None);
        assert_eq!(plain(r"\\?\C:"), None);
        assert_eq!(plain(r"C:\x"), None);
    }
}
