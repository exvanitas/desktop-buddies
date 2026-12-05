//! Folders and files by handle: a folder only this user can open, held so it can't be renamed or taken
//! away, the path Windows resolves for an open file, a file's identity, and removal at the next restart.
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, LocalFree, ERROR_ALREADY_EXISTS, HANDLE, HLOCAL};
use windows::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, GetSecurityInfo, SDDL_REVISION_1, SE_FILE_OBJECT,
};
use windows::Win32::Security::{
    EqualSid, GetSecurityDescriptorControl, GetTokenInformation, TokenUser, DACL_SECURITY_INFORMATION, OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR,
    PSID, SECURITY_ATTRIBUTES, SE_DACL_PROTECTED, TOKEN_QUERY, TOKEN_USER,
};
use windows::Win32::Storage::FileSystem::{
    CreateDirectoryW, CreateFileW, FileIdInfo, GetFileInformationByHandle, GetFileInformationByHandleEx, GetFinalPathNameByHandleW, MoveFileExW,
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
/// opened is that folder: a folder, not a link, owned by this user, with its entries its own.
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
        Some(h) => Made::Held(h),
        None => Made::Failed,
    }
}

/// Opens a folder this run made, without letting anyone rename or remove it while it's open, and
/// checks it's the one: a real folder, owned by `user`, its entries protected from its parent's.
fn hold(path: &Path, user: &User) -> Option<Held> {
    let wide = wide_path(path);
    let h = unsafe {
        CreateFileW(
            PCWSTR(wide.as_ptr()),
            FILE_LIST_DIRECTORY.0 | FILE_TRAVERSE.0 | FILE_READ_ATTRIBUTES.0 | READ_CONTROL.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
            None,
        )
    }
    .ok()?;
    let handle = unsafe { OwnedHandle::from_raw_handle(h.0) };
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { GetFileInformationByHandle(raw(&handle), &mut info) }.ok()?;
    if info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY.0 == 0 || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
        return None;
    }
    unsafe {
        let mut owner = PSID::default();
        let mut sd = PSECURITY_DESCRIPTOR::default();
        let got = GetSecurityInfo(raw(&handle), SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION, Some(&mut owner), None, None, None, Some(&mut sd));
        if got.is_err() {
            return None;
        }
        let mut control = 0u16;
        let mut revision = 0u32;
        let ours = EqualSid(owner, user.sid()).is_ok()
            && GetSecurityDescriptorControl(sd, &mut control, &mut revision).is_ok()
            && control & SE_DACL_PROTECTED.0 != 0;
        let _ = LocalFree(Some(HLOCAL(sd.0)));
        if !ours {
            return None;
        }
    }
    let path = final_path(&handle)?;
    Some(Held { path, _handle: handle })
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

/// Asks Windows to delete `path` at the next restart. Windows lets only an administrator ask.
pub fn remove_at_restart(path: &Path) -> bool {
    let wide = wide_path(path);
    unsafe { MoveFileExW(PCWSTR(wide.as_ptr()), PCWSTR::null(), MOVEFILE_DELAY_UNTIL_REBOOT) }.is_ok()
}
