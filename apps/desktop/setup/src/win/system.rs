//! What the setup reads from Windows: the light or dark setting, where Desktop Buddies is installed and
//! whether it's running, and how far the files in its folder have got. All of it is only read.
use super::folder;
use crate::progress::Seen;
use std::collections::HashMap;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_SUCCESS, HANDLE};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FileIdBothDirectoryInfo, FileIdBothDirectoryRestartInfo, GetFileInformationByHandleEx, FILE_FLAG_BACKUP_SEMANTICS, FILE_ID_BOTH_DIR_INFO,
    FILE_LIST_DIRECTORY, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
};
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows::Win32::System::Registry::{RegGetValueW, HKEY, HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RRF_RT_REG_SZ};
use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};

pub const PRODUCT: &str = "Desktop Buddies";
pub const EXE: &str = "desktop-buddies.exe";

pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn wide_path(p: &Path) -> Vec<u16> {
    p.as_os_str().encode_wide().chain(Some(0)).collect()
}

fn reg_string(key: HKEY, sub: &str, name: Option<&str>) -> Option<String> {
    let sub = wide(sub);
    let name = name.map(wide);
    let name_ptr = name.as_ref().map_or(PCWSTR::null(), |n| PCWSTR(n.as_ptr()));
    let mut len = 0u32;
    unsafe {
        if RegGetValueW(key, PCWSTR(sub.as_ptr()), name_ptr, RRF_RT_REG_SZ, None, None, Some(&mut len)) != ERROR_SUCCESS || len < 2 {
            return None;
        }
        let mut buf = vec![0u16; (len as usize).div_ceil(2)];
        if RegGetValueW(key, PCWSTR(sub.as_ptr()), name_ptr, RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut len)) != ERROR_SUCCESS {
            return None;
        }
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..end]))
    }
}

fn reg_dword(key: HKEY, sub: &str, name: &str) -> Option<u32> {
    let (sub, name) = (wide(sub), wide(name));
    let mut v = 0u32;
    let mut len = 4u32;
    let r = unsafe { RegGetValueW(key, PCWSTR(sub.as_ptr()), PCWSTR(name.as_ptr()), RRF_RT_REG_DWORD, None, Some((&mut v as *mut u32).cast()), Some(&mut len)) };
    (r == ERROR_SUCCESS).then_some(v)
}

/// Windows' own app mode: dark only when apps are set to dark.
pub fn dark() -> bool {
    reg_dword(HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme") == Some(0)
}

/// The folder the last install wrote down, which the NSIS setup installs into again without /D=.
pub fn last_install_dir() -> Option<String> {
    reg_string(HKEY_CURRENT_USER, &format!(r"Software\exvanitas\{PRODUCT}"), None)
}

/// The version Installed apps lists, if it's installed.
pub fn installed_version() -> Option<String> {
    reg_string(HKEY_CURRENT_USER, &format!(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\{PRODUCT}"), Some("DisplayVersion"))
}

pub fn local_app_data() -> String {
    std::env::var("LOCALAPPDATA").unwrap_or_default()
}

/// The installed version's own uninstaller's folder, as Installed apps keeps it: the setup inside runs
/// it, and it closes the app in its folder.
fn uninstaller_dir() -> Option<PathBuf> {
    let line = reg_string(HKEY_CURRENT_USER, &format!(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\{PRODUCT}"), Some("UninstallString"))?;
    let line = line.trim();
    let exe = match line.strip_prefix('"') {
        Some(q) => &q[..q.find('"')?],
        None => line.split(' ').next()?,
    };
    PathBuf::from(exe).parent().map(Path::to_path_buf)
}

/// Every folder whose Desktop Buddies the setup inside may close, read now, as it reads them when it
/// starts: `/D=`'s, the one the last install wrote down, the installed uninstaller's, and the default.
pub fn app_dirs(d: Option<&str>) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    dirs.extend(d.map(PathBuf::from));
    dirs.extend(last_install_dir().filter(|s| !s.is_empty()).map(PathBuf::from));
    dirs.extend(uninstaller_dir());
    dirs.push(PathBuf::from(crate::progress::install_dir(None, None, &local_app_data())));
    dirs
}

/// Where the setup inside installs this time, read now: see progress::install_dir.
pub fn install_dir(d: Option<&str>) -> PathBuf {
    PathBuf::from(crate::progress::install_dir(d, last_install_dir().as_deref(), &local_app_data()))
}

/// Whether Desktop Buddies is open, as the setup inside could close it: any process named
/// desktop-buddies.exe at all, or any process, whatever its name, whose image is the very file (by
/// identity: volume and file id, so a hard link, short name or other path is the same) of the exe in
/// one of `dirs`.
pub fn app_open(dirs: &[PathBuf]) -> bool {
    any_process(dirs, true)
}

/// Whether a process is running from the exe in one of `dirs`, by identity only.
pub fn running_from(dirs: &[PathBuf]) -> bool {
    any_process(dirs, false)
}

fn any_process(dirs: &[PathBuf], by_name: bool) -> bool {
    let wants: Vec<folder::FileId> = dirs.iter().filter_map(|d| folder::file_id(&d.join(EXE))).collect();
    if wants.is_empty() && !by_name {
        return false;
    }
    let exe = EXE.to_lowercase();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return by_name };
        let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut found = false;
        let mut ok = Process32FirstW(snap, &mut entry).is_ok();
        while ok && !found {
            let end = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
            let listed = String::from_utf16_lossy(&entry.szExeFile[..end]).to_lowercase();
            if by_name && listed == exe {
                found = true;
            } else if !wants.is_empty() && entry.th32ProcessID > 4 {
                if let Ok(p) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, entry.th32ProcessID) {
                    let mut buf = [0u16; 1024];
                    let mut len = buf.len() as u32;
                    if QueryFullProcessImageNameW(p, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok() {
                        let image = PathBuf::from(String::from_utf16_lossy(&buf[..len as usize]));
                        found = folder::file_id(&image).is_some_and(|id| wants.contains(&id));
                    }
                    let _ = CloseHandle(p);
                }
            }
            ok = Process32NextW(snap, &mut entry).is_ok();
        }
        let _ = CloseHandle(snap);
        found
    }
}

/// Now, as Windows stamps files: 100 ns since 1601.
pub fn now() -> u64 {
    let since_unix = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    (since_unix.as_nanos() / 100) as u64 + 116_444_736_000_000_000
}

/// Every file in the given folders below `root` (relative paths, with /), by its size and change time,
/// read from each folder's listing. No file is opened, so nothing here can get in the setup's way.
pub fn listing(root: &Path, folders: &[&str]) -> HashMap<String, Seen> {
    let mut out = HashMap::new();
    for folder in folders {
        let dir = if folder.is_empty() { root.to_path_buf() } else { root.join(folder.replace('/', "\\")) };
        let path = wide_path(&dir);
        let h: HANDLE = match unsafe {
            CreateFileW(
                PCWSTR(path.as_ptr()),
                FILE_LIST_DIRECTORY.0,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                None,
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS,
                None,
            )
        } {
            Ok(h) => h,
            Err(_) => continue,
        };
        // u64 for the entries' 8-byte alignment
        let mut buf = vec![0u64; 8 * 1024];
        let mut class = FileIdBothDirectoryRestartInfo;
        loop {
            let ok = unsafe { GetFileInformationByHandleEx(h, class, buf.as_mut_ptr().cast(), (buf.len() * 8) as u32) }.is_ok();
            if !ok {
                break;
            }
            class = FileIdBothDirectoryInfo;
            let base = buf.as_ptr() as *const u8;
            let mut at = 0usize;
            loop {
                let e = unsafe { &*(base.add(at) as *const FILE_ID_BOTH_DIR_INFO) };
                let name_len = e.FileNameLength as usize / 2;
                let name = unsafe { std::slice::from_raw_parts(e.FileName.as_ptr(), name_len) };
                let name = String::from_utf16_lossy(name);
                const DIRECTORY: u32 = 0x10;
                if e.FileAttributes & DIRECTORY == 0 {
                    let rel = if folder.is_empty() { name } else { format!("{folder}/{name}") };
                    out.insert(rel, Seen { size: e.EndOfFile as u64, changed: e.ChangeTime as u64 });
                }
                if e.NextEntryOffset == 0 {
                    break;
                }
                at += e.NextEntryOffset as usize;
            }
        }
        unsafe {
            let _ = CloseHandle(h);
        }
    }
    out
}
