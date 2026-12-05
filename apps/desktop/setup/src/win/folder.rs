//! Folders and files by handle: a folder only this user can open, held so it can't be renamed or taken
//! away, the path Windows resolves for an open file, a file's identity, and a folder this run made and
//! held taken away again, at the next restart if it must be, and written down if it can't be.
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, LocalFree, ERROR_ALREADY_EXISTS, HANDLE, HLOCAL};
use windows::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, GetSecurityInfo, SDDL_REVISION_1, SE_FILE_OBJECT,
};
use windows::Win32::Security::{
    AclSizeInformation, CreateWellKnownSid, EqualSid, GetAce, GetAclInformation, GetSecurityDescriptorControl, GetTokenInformation, TokenUser, WinLocalSystemSid,
    ACCESS_ALLOWED_ACE, ACL, ACL_SIZE_INFORMATION, DACL_SECURITY_INFORMATION, OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID, SECURITY_ATTRIBUTES,
    SE_DACL_PROTECTED, TOKEN_QUERY, TOKEN_USER,
};
use windows::Win32::Storage::FileSystem::{
    CreateDirectoryW, CreateFileW, FileDispositionInfo, FileIdInfo, SetFileInformationByHandle, DELETE, FILE_DISPOSITION_INFO, GetFileInformationByHandle, GetFileInformationByHandleEx, GetFinalPathNameByHandleW, MoveFileExW,
    BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
    FILE_ID_INFO, FILE_LIST_DIRECTORY, GETFINALPATHNAMEBYHANDLE_FLAGS, FILE_NAME_NORMALIZED, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_TRAVERSE,
    MOVEFILE_DELAY_UNTIL_REBOOT, OPEN_EXISTING, READ_CONTROL, VOLUME_NAME_DOS,
};
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

fn wide_path(p: &Path) -> Vec<u16> {
    p.as_os_str().encode_wide().chain(Some(0)).collect()
}

fn raw(h: &OwnedHandle) -> HANDLE {
    HANDLE(h.as_raw_handle())
}

/// This process's user, as Windows has it in its token, for the folder's owner and its one entry.
struct User {
    buf: Vec<u64>,
}

impl User {
    fn of_this_process() -> Option<User> {
        unsafe {
            let mut token = HANDLE::default();
            OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).ok()?;
            let token = OwnedHandle::from_raw_handle(token.0);
            let mut len = 0u32;
            let _ = GetTokenInformation(raw(&token), TokenUser, None, 0, &mut len);
            // u64 for TOKEN_USER's pointer alignment
            let mut buf = vec![0u64; (len as usize).div_ceil(8).max(1)];
            GetTokenInformation(raw(&token), TokenUser, Some(buf.as_mut_ptr().cast()), (buf.len() * 8) as u32, &mut len).ok()?;
            Some(User { buf })
        }
    }

    fn sid(&self) -> PSID {
        unsafe { (*(self.buf.as_ptr() as *const TOKEN_USER)).User.Sid }
    }

    fn sid_string(&self) -> Option<String> {
        unsafe {
            let mut s = PWSTR::null();
            ConvertSidToStringSidW(self.sid(), &mut s).ok()?;
            let out = s.to_string().ok();
            let _ = LocalFree(Some(HLOCAL(s.0.cast())));
            out
        }
    }
}

pub enum Made {
    Held(Held),
    /// Something by that name is there already: try another name.
    Taken,
    Failed,
}

/// A folder this run made, held open so it can't be renamed or removed while it's held, by the path
/// Windows resolves for it: no junction or link on the way.
pub struct Held {
    pub path: PathBuf,
    _handle: OwnedHandle,
}

/// Makes `path` new, owned by this user, with only this user (and Windows itself, SYSTEM) let in, and
/// nothing taken from the folder it's in. Then opens it, not following a link, and checks that what it
/// opened is that folder: a folder, not a link, owned by this user, with exactly the two entries it was
/// made with. If it was made but fails that (a drive that can't keep the entries, say, or a path that
/// no longer leads to it), nothing is deleted by its name, which may lead somewhere else by now: only
/// the very folder it opened and checked, by its handle, and only if it's empty. Anything else is
/// written down as left.
pub fn make_private(path: &Path) -> Made {
    let Some(user) = User::of_this_process() else { return Made::Failed };
    let Some(sid) = user.sid_string() else { return Made::Failed };
    let sddl: Vec<u16> = format!("O:{sid}D:P(A;OICI;FA;;;{sid})(A;OICI;FA;;;SY)").encode_utf16().chain(Some(0)).collect();
    let mut sd = PSECURITY_DESCRIPTOR::default();
    if unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(PCWSTR(sddl.as_ptr()), SDDL_REVISION_1, &mut sd, None) }.is_err() {
        return Made::Failed;
    }
    let attrs = SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: sd.0, bInheritHandle: false.into() };
    let wide = wide_path(path);
    let made = unsafe { CreateDirectoryW(PCWSTR(wide.as_ptr()), Some(&attrs)) };
    unsafe {
        let _ = LocalFree(Some(HLOCAL(sd.0)));
    }
    match made {
        Ok(()) => {}
        Err(e) if e.code() == ERROR_ALREADY_EXISTS.to_hresult() => return Made::Taken,
        Err(_) => return Made::Failed,
    }
    match hold(path, &user) {
        Ok(h) => Made::Held(h),
        Err(checked) => {
            if !checked.is_some_and(|h| remove_if_empty(&h)) {
                log(&format!("made {} but couldn't hold it as this run's own, so left it there", path.display()));
            }
            Made::Failed
        }
    }
}

/// Deletes the folder open as `h` if it's empty, by that handle: Windows refuses a folder with
/// anything in it, and the name it's at now doesn't matter. It goes when the handle closes.
fn remove_if_empty(h: &OwnedHandle) -> bool {
    let info = FILE_DISPOSITION_INFO { DeleteFile: true };
    unsafe { SetFileInformationByHandle(raw(h), FileDispositionInfo, (&info as *const FILE_DISPOSITION_INFO).cast(), std::mem::size_of::<FILE_DISPOSITION_INFO>() as u32) }.is_ok()
}

/// Opens a folder this run made, without letting anyone rename or remove it while it's open, and
/// checks it's the one: a real folder, owned by `user`, its entries protected from its parent's and
/// exactly the two it was made with. Err: not held, with the handle if what it opened passed those
/// checks (it's that folder, and may be deleted by it), None if it didn't, or couldn't be opened.
fn hold(path: &Path, user: &User) -> Result<Held, Option<OwnedHandle>> {
    let wide = wide_path(path);
    let h = unsafe {
        CreateFileW(
            PCWSTR(wide.as_ptr()),
            FILE_LIST_DIRECTORY.0 | FILE_TRAVERSE.0 | FILE_READ_ATTRIBUTES.0 | READ_CONTROL.0 | DELETE.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
            None,
        )
    }
    .map_err(|_| None)?;
    let handle = unsafe { OwnedHandle::from_raw_handle(h.0) };
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { GetFileInformationByHandle(raw(&handle), &mut info) }.map_err(|_| None)?;
    if info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY.0 == 0 || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
        return Err(None);
    }
    unsafe {
        let mut owner = PSID::default();
        let mut dacl: *mut ACL = std::ptr::null_mut();
        let mut sd = PSECURITY_DESCRIPTOR::default();
        let got = GetSecurityInfo(raw(&handle), SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION, Some(&mut owner), None, Some(&mut dacl), None, Some(&mut sd));
        if got.is_err() {
            return Err(None);
        }
        let mut control = 0u16;
        let mut revision = 0u32;
        let ours = EqualSid(owner, user.sid()).is_ok()
            && GetSecurityDescriptorControl(sd, &mut control, &mut revision).is_ok()
            && control & SE_DACL_PROTECTED.0 != 0
            && only_ours(dacl, user.sid());
        let _ = LocalFree(Some(HLOCAL(sd.0)));
        if !ours {
            return Err(None);
        }
    }
    match final_path(&handle) {
        Some(path) => Ok(Held { path, _handle: handle }),
        None => Err(Some(handle)),
    }
}

/// The entries `make_private` gave: two, each letting in one of this user and SYSTEM (once each) to
/// everything (FILE_ALL_ACCESS), for this folder and all in it (OI|CI), set here rather than inherited.
/// Anything else, a missing list (which lets everyone in) included, isn't the folder it made.
unsafe fn only_ours(dacl: *const ACL, user: PSID) -> bool {
    const ALLOWED: u8 = 0; // ACCESS_ALLOWED_ACE_TYPE
    const OI_CI: u8 = 0x1 | 0x2; // OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE, and nothing else
    const FILE_ALL_ACCESS: u32 = 0x001F_01FF;
    if dacl.is_null() {
        return false;
    }
    let mut system = [0u32; 17]; // SECURITY_MAX_SID_SIZE, 68 bytes, SID-aligned
    let mut len = std::mem::size_of_val(&system) as u32;
    let system = PSID(system.as_mut_ptr().cast());
    unsafe {
        if CreateWellKnownSid(WinLocalSystemSid, None, Some(system), &mut len).is_err() {
            return false;
        }
        let mut size = ACL_SIZE_INFORMATION::default();
        if GetAclInformation(dacl, (&mut size as *mut ACL_SIZE_INFORMATION).cast(), std::mem::size_of::<ACL_SIZE_INFORMATION>() as u32, AclSizeInformation).is_err()
            || size.AceCount != 2
        {
            return false;
        }
        let (mut saw_user, mut saw_system) = (false, false);
        for i in 0..2 {
            let mut ace: *mut core::ffi::c_void = std::ptr::null_mut();
            if GetAce(dacl, i, &mut ace).is_err() || ace.is_null() {
                return false;
            }
            let a = &*(ace as *const ACCESS_ALLOWED_ACE);
            if a.Header.AceType != ALLOWED || a.Header.AceFlags != OI_CI || a.Mask != FILE_ALL_ACCESS {
                return false;
            }
            let sid = PSID(std::ptr::addr_of!(a.SidStart) as *mut core::ffi::c_void);
            if !saw_user && EqualSid(sid, user).is_ok() {
                saw_user = true;
            } else if !saw_system && EqualSid(sid, system).is_ok() {
                saw_system = true;
            } else {
                return false;
            }
        }
        saw_user && saw_system
    }
}

/// The path Windows resolves for an open file or folder, in its usual C:\ or \\server\ form.
pub fn final_path(h: &impl AsRawHandle) -> Option<PathBuf> {
    let mut buf = vec![0u16; 1024];
    loop {
        let n = unsafe { GetFinalPathNameByHandleW(HANDLE(h.as_raw_handle()), &mut buf, GETFINALPATHNAMEBYHANDLE_FLAGS(FILE_NAME_NORMALIZED.0 | VOLUME_NAME_DOS.0)) } as usize;
        if n == 0 {
            return None;
        }
        if n < buf.len() {
            return Some(PathBuf::from(crate::paths::plain(&String::from_utf16(&buf[..n]).ok()?)?));
        }
        if buf.len() >= 32 * 1024 {
            return None;
        }
        buf.resize(n + 1, 0);
    }
}

/// A file's identity: its volume's serial number and its id on that volume. The same file by any path,
/// short name, link or drive letter has the same one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FileId {
    volume: u64,
    id: [u8; 16],
}

pub fn file_id(path: &Path) -> Option<FileId> {
    let wide = wide_path(path);
    let h = unsafe {
        CreateFileW(
            PCWSTR(wide.as_ptr()),
            FILE_READ_ATTRIBUTES.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS,
            None,
        )
    }
    .ok()?;
    let mut info = FILE_ID_INFO::default();
    let ok = unsafe { GetFileInformationByHandleEx(h, FileIdInfo, (&mut info as *mut FILE_ID_INFO).cast(), std::mem::size_of::<FILE_ID_INFO>() as u32) }.is_ok();
    unsafe {
        let _ = CloseHandle(h);
    }
    ok.then_some(FileId { volume: info.VolumeSerialNumber, id: info.FileId.Identifier })
}

impl Held {
    /// Takes the folder away, with all in it, holding it the whole time: no one can rename it or put
    /// another folder in its place while it's held, so what's deleted under its path is what's in it.
    /// Everything in it goes first, by its path below the held folder and never through a link, then
    /// the folder itself last, by its handle. WebView2 and an antivirus scan can hold files a moment
    /// after they're done with, so it tries for ten seconds; what's left then is set to go at the next
    /// restart, if Windows lets this user ask, and written down either way. The folder is never looked
    /// up by its name again once it's let go.
    pub fn take_away(self) {
        for _ in 0..40 {
            if empty_out(&self.path) && remove_if_empty(&self._handle) {
                return; // it goes as the handle closes, here
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        let mut left = Vec::new();
        leftovers(&self.path, &mut left);
        left.push(self.path.clone());
        let scheduled = left.iter().filter(|p| remove_at_restart(p)).count();
        log(&format!(
            "couldn't remove {} ({} item(s) left); {} of them set to go at the next restart{}",
            self.path.display(),
            left.len(),
            scheduled,
            if scheduled < left.len() { ": Windows lets only an administrator ask for that, so delete the rest by hand" } else { "" }
        ));
    }
}

/// Deletes everything in `dir`, which the caller holds: a link (a junction or a symbolic link) as the
/// link alone, a folder with all in it (std's remove_dir_all, which never follows a link either), a
/// file as itself. Whether it's all gone.
fn empty_out(dir: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else { return false };
    let mut all = true;
    for e in entries {
        let Ok(e) = e else {
            all = false;
            continue;
        };
        let p = e.path();
        let gone = match e.file_type() {
            Ok(t) if t.is_symlink() => std::fs::remove_dir(&p).or_else(|_| std::fs::remove_file(&p)),
            Ok(t) if t.is_dir() => std::fs::remove_dir_all(&p),
            _ => std::fs::remove_file(&p),
        };
        all &= gone.is_ok();
    }
    all
}

/// Everything under `dir`, files before the folders they're in, deepest first, not following links.
fn leftovers(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        match e.file_type() {
            Ok(t) if t.is_dir() => {
                leftovers(&p, out);
                out.push(p);
            }
            _ => out.push(p),
        }
    }
}

/// One line in %TEMP%\desktop-buddies-setup.log, for what the setup couldn't do quietly. The log is
/// opened as itself, never through a link of the same name.
fn log(line: &str) {
    use std::io::Write;
    use std::os::windows::fs::OpenOptionsExt;
    let path = std::env::temp_dir().join("desktop-buddies-setup.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().append(true).create(true).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0).open(path) {
        let _ = writeln!(f, "{} {line}", super::system::now());
    }
}

/// Asks Windows to delete `path` at the next restart. Windows lets only an administrator ask.
fn remove_at_restart(path: &Path) -> bool {
    let wide = wide_path(path);
    unsafe { MoveFileExW(PCWSTR(wide.as_ptr()), PCWSTR::null(), MOVEFILE_DELAY_UNTIL_REBOOT) }.is_ok()
}
