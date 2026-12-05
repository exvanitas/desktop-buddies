//! Where the NSIS setup sits in this exe, and the check it passes before it's run.
//!
//! The setup exe is this program as cargo built it, then a 16-byte header (`MAGIC` and the setup's
//! length, little-endian), then the NSIS setup byte for byte. installer.py puts them together, and the
//! setup's SHA-256 and length are built into this program, so this program runs that setup or none.
//! The header sits where the exe's last section ends, found from the exe's own headers, so a
//! signature appended later, after the setup, moves nothing.

use sha2::{Digest, Sha256};
use std::io::{self, Read};

pub const MAGIC: [u8; 8] = *b"DBSETUP1";
pub const HEADER_LEN: u64 = 16;

#[derive(Debug, PartialEq, Eq)]
pub enum Problem {
    /// The exe's own headers don't parse.
    NotAnExe(&'static str),
    /// Nothing, or something else, where the setup's header should be.
    NoHeader,
    /// The header gives another length than the one built in.
    WrongLength { found: u64, want: u64 },
    /// The file ends before the setup does.
    Short,
    /// The bytes aren't the setup built in.
    NotTheSetup,
}

impl std::fmt::Display for Problem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Problem::NotAnExe(why) => write!(f, "this exe's headers don't read: {why}"),
            Problem::NoHeader => write!(f, "there's no setup inside this exe"),
            Problem::WrongLength { found, want } => write!(f, "the setup inside is {found} bytes, not {want}"),
            Problem::Short => write!(f, "this exe ends before the setup inside does"),
            Problem::NotTheSetup => write!(f, "the setup inside isn't the one this exe was built with"),
        }
    }
}

fn u16_at(b: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(at..at + 2)?.try_into().ok()?))
}
fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

/// Where a PE file's last section ends on disk, from the start of the file (`head`, which must hold
/// the headers and the section table): the first byte that isn't the program's.
pub fn image_end(head: &[u8]) -> Result<u64, Problem> {
    if head.get(0..2) != Some(b"MZ") {
        return Err(Problem::NotAnExe("no MZ"));
    }
    let pe = u32_at(head, 0x3c).ok_or(Problem::NotAnExe("short"))? as usize;
    if head.get(pe..pe + 4) != Some(b"PE\0\0") {
        return Err(Problem::NotAnExe("no PE signature"));
    }
    let coff = pe + 4;
    let sections = u16_at(head, coff + 2).ok_or(Problem::NotAnExe("short"))? as usize;
    let optional = u16_at(head, coff + 16).ok_or(Problem::NotAnExe("short"))? as usize;
    if sections == 0 || sections > 96 {
        return Err(Problem::NotAnExe("section count"));
    }
    let table = coff + 20 + optional;
    let mut end = 0u64;
    for s in 0..sections {
        let at = table + s * 40;
        let size = u32_at(head, at + 16).ok_or(Problem::NotAnExe("section table cut short"))? as u64;
        let ptr = u32_at(head, at + 20).ok_or(Problem::NotAnExe("section table cut short"))? as u64;
        if size > 0 {
            end = end.max(ptr + size);
        }
    }
    if end == 0 {
        return Err(Problem::NotAnExe("no section has data"));
    }
    Ok(end)
}

/// The header that goes before the setup. installer.py writes the same bytes; this is its reference.
#[cfg_attr(not(test), allow(dead_code))]
pub fn header(len: u64) -> [u8; HEADER_LEN as usize] {
    let mut h = [0u8; HEADER_LEN as usize];
    h[..8].copy_from_slice(&MAGIC);
    h[8..].copy_from_slice(&len.to_le_bytes());
    h
}

/// Checks the header against the length built in.
pub fn read_header(h: &[u8], want_len: u64) -> Result<(), Problem> {
    if h.len() != HEADER_LEN as usize || h[..8] != MAGIC {
        return Err(Problem::NoHeader);
    }
    let found = u64::from_le_bytes(h[8..16].try_into().unwrap());
    if found != want_len {
        return Err(Problem::WrongLength { found, want: want_len });
    }
    Ok(())
}

/// Reads exactly `len` bytes, keeping them, and checks their SHA-256.
pub fn read_checked(mut r: impl Read, len: u64, want: &[u8; 32]) -> Result<Vec<u8>, Problem> {
    let mut out = Vec::with_capacity(len.min(64 << 20) as usize);
    (&mut r).take(len).read_to_end(&mut out).map_err(|_| Problem::Short)?;
    if out.len() as u64 != len {
        return Err(Problem::Short);
    }
    if &sha256(&out) != want {
        return Err(Problem::NotTheSetup);
    }
    Ok(out)
}

/// The SHA-256 of everything a reader gives, to its end.
pub fn sha256_of(mut r: impl Read) -> io::Result<[u8; 32]> {
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = r.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().into())
}

pub fn sha256(b: &[u8]) -> [u8; 32] {
    Sha256::digest(b).into()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A PE head with the given sections' (pointer, size), as the linker lays it out.
    fn pe(sections: &[(u32, u32)]) -> Vec<u8> {
        let mut b = vec![0u8; 0x400];
        b[0..2].copy_from_slice(b"MZ");
        b[0x3c..0x40].copy_from_slice(&0x80u32.to_le_bytes());
        b[0x80..0x84].copy_from_slice(b"PE\0\0");
        b[0x86..0x88].copy_from_slice(&(sections.len() as u16).to_le_bytes());
        b[0x94..0x96].copy_from_slice(&0xf0u16.to_le_bytes());
        let table = 0x84 + 20 + 0xf0;
        for (i, (ptr, size)) in sections.iter().enumerate() {
            let at = table + i * 40;
            b[at + 16..at + 20].copy_from_slice(&size.to_le_bytes());
            b[at + 20..at + 24].copy_from_slice(&ptr.to_le_bytes());
        }
        b
    }

    #[test]
    fn the_image_ends_where_its_furthest_section_does() {
        assert_eq!(image_end(&pe(&[(0x400, 0x1000), (0x1400, 0x200), (0x1600, 0)])), Ok(0x1600));
        assert_eq!(image_end(&pe(&[(0x2000, 0x200), (0x400, 0x1000)])), Ok(0x2200));
    }

    #[test]
    fn a_broken_head_is_refused() {
        assert!(image_end(b"MZ").is_err());
        assert!(image_end(b"not an exe at all").is_err());
        let mut b = pe(&[(0x400, 0x200)]);
        b[0x80] = b'X';
        assert!(image_end(&b).is_err());
        assert!(image_end(&pe(&[])).is_err());
        assert!(image_end(&pe(&[(0x400, 0)])).is_err());
        let cut = pe(&[(0x400, 0x200)]);
        assert!(image_end(&cut[..0x84 + 20 + 0xf0 + 10]).is_err());
    }

    #[test]
    fn the_header_round_trips_and_checks_the_length() {
        let h = header(2_169_625);
        assert_eq!(&h[..8], b"DBSETUP1");
        assert_eq!(read_header(&h, 2_169_625), Ok(()));
        assert_eq!(read_header(&h, 5), Err(Problem::WrongLength { found: 2_169_625, want: 5 }));
        let mut bad = h;
        bad[0] = b'X';
        assert_eq!(read_header(&bad, 2_169_625), Err(Problem::NoHeader));
        assert_eq!(read_header(&h[..15], 2_169_625), Err(Problem::NoHeader));
    }

    #[test]
    fn only_the_built_in_bytes_pass() {
        let setup = b"an NSIS setup, say".to_vec();
        let want = sha256(&setup);
        let mut file = setup.clone();
        file.extend_from_slice(b"and a signature after it");
        assert_eq!(read_checked(&file[..], setup.len() as u64, &want), Ok(setup.clone()));
        assert_eq!(read_checked(&setup[..5], setup.len() as u64, &want), Err(Problem::Short));
        let mut changed = setup.clone();
        changed[3] ^= 1;
        assert_eq!(read_checked(&changed[..], setup.len() as u64, &want), Err(Problem::NotTheSetup));
        assert_eq!(sha256_of(&setup[..]).unwrap(), want);
    }

    #[test]
    fn sha256_is_sha256() {
        let hex: String = sha256(b"abc").iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
