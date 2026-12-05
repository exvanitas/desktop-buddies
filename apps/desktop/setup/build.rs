//! Builds in what installer.py hands over, by environment variable, all or none:
//!   SETUP_PAYLOAD_SHA256, SETUP_PAYLOAD_LEN: the NSIS setup this exe will carry and run, and nothing else
//!   SETUP_VERSION: the release, X.Y.Z, for the window's words
//!   SETUP_FILES: a file of "<size>\t<path>" lines, the release's files as they land in the install folder
//!   SETUP_UI: the window's page, as vite built it (dist/setup)
//!   SETUP_ART: optional, a folder of art (art.json and its pictures), served under art/; without it
//!     the page draws Pip
//! With none of them set it's a development build: it runs nothing and says so. The setup itself isn't
//! built in: installer.py appends it after the exe, and this exe checks it against the SHA-256 here.
use std::{env, fmt::Write, fs, path::Path};

const VARS: [&str; 5] = ["SETUP_PAYLOAD_SHA256", "SETUP_PAYLOAD_LEN", "SETUP_VERSION", "SETUP_FILES", "SETUP_UI"];

fn mime(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "txt" => "text/plain; charset=utf-8",
        "woff2" => "font/woff2",
        "webp" => "image/webp",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        _ => panic!("{name}: the setup's page serves no files of this kind"),
    }
}

fn walk(dir: &Path, under: &str, out: &mut Vec<(String, String)>) {
    let mut entries: Vec<_> = fs::read_dir(dir).unwrap_or_else(|e| panic!("{}: {e}", dir.display())).map(|e| e.unwrap()).collect();
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let name = e.file_name().into_string().expect("a file name that isn't Unicode");
        assert!(!name.contains(['"', '\\', '\n']), "{name}: not a plain name");
        let path = e.path();
        let served = if under.is_empty() { name.clone() } else { format!("{under}/{name}") };
        let kind = e.file_type().unwrap();
        assert!(!kind.is_symlink(), "{}: a link", path.display());
        if kind.is_dir() {
            walk(&path, &served, out);
        } else {
            println!("cargo:rerun-if-changed={}", path.display());
            out.push((served, fs::canonicalize(&path).unwrap().display().to_string()));
        }
    }
}

/// The icon, the manifest (asInvoker, so Windows never takes it for a setup that needs admin) and the
/// version details, for a Windows build.
fn resources(version: &str) {
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let here = Path::new(env!("CARGO_MANIFEST_DIR"));
    let icon = here.join("../src-tauri/icons/icon.ico");
    let manifest = here.join("res/setup.manifest");
    for p in [&icon, &manifest] {
        println!("cargo:rerun-if-changed={}", p.display());
    }
    let quoted = |p: &Path| format!("{:?}", fs::canonicalize(p).unwrap().display().to_string());
    let n: Vec<u16> = version.split('.').map(|p| p.parse().unwrap()).collect();
    let rc = format!(
        "#pragma code_page(65001)\n1 ICON {icon}\n1 24 {manifest}\n1 VERSIONINFO\nFILEVERSION {a},{b},{c},0\nPRODUCTVERSION {a},{b},{c},0\nFILEOS 0x40004\nFILETYPE 0x1\nBEGIN\n BLOCK \"StringFileInfo\"\n BEGIN\n  BLOCK \"040904b0\"\n  BEGIN\n   VALUE \"CompanyName\", \"exvanitas\"\n   VALUE \"FileDescription\", \"Desktop Buddies setup\"\n   VALUE \"FileVersion\", \"{version}\"\n   VALUE \"LegalCopyright\", \"Copyright (c) 2026 Severian. MIT licence\"\n   VALUE \"OriginalFilename\", \"desktop-buddies-setup.exe\"\n   VALUE \"ProductName\", \"Desktop Buddies\"\n   VALUE \"ProductVersion\", \"{version}\"\n  END\n END\n BLOCK \"VarFileInfo\"\n BEGIN\n  VALUE \"Translation\", 0x409, 1200\n END\nEND\n",
        icon = quoted(&icon),
        manifest = quoted(&manifest),
        a = n[0],
        b = n[1],
        c = n[2],
    );
    let out = Path::new(&env::var("OUT_DIR").unwrap()).join("setup.rc");
    fs::write(&out, rc).unwrap();
    embed_resource::compile(&out, embed_resource::NONE).manifest_required().unwrap();
}

/// The setup runs from Downloads, where anything can sit beside it: its own imports load from System32
/// only (LOAD_LIBRARY_SEARCH_SYSTEM32), never from its own folder. installer.py checks the built exe.
fn dll_search() {
    if env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rustc-link-arg-bins=/DEPENDENTLOADFLAG:0x800");
    }
}

fn main() {
    dll_search();
    for v in VARS.iter().chain(&["SETUP_ART"]) {
        println!("cargo:rerun-if-env-changed={v}");
    }
    let set: Vec<_> = VARS.iter().filter(|v| env::var_os(v).is_some()).collect();
    let mut code = String::new();
    if set.is_empty() {
        resources("0.0.0");
        code.push_str("pub const BUILT: bool = false;\npub const PAYLOAD_SHA256: [u8; 32] = [0; 32];\npub const PAYLOAD_LEN: u64 = 0;\npub const VERSION: &str = \"0.0.0\";\npub const FILES: &[(&str, u64)] = &[];\npub const UI: &[(&str, &str, &[u8])] = &[];\n");
    } else {
        assert!(set.len() == VARS.len(), "the setup needs all of {VARS:?} or none; it has {set:?}");
        let get = |v: &str| env::var(v).unwrap();
        let hex = get("SETUP_PAYLOAD_SHA256");
        assert!(hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()), "SETUP_PAYLOAD_SHA256 isn't a SHA-256");
        let bytes: Vec<String> = (0..32).map(|i| format!("0x{}", &hex[i * 2..i * 2 + 2])).collect();
        let len: u64 = get("SETUP_PAYLOAD_LEN").parse().expect("SETUP_PAYLOAD_LEN isn't a number");
        let version = get("SETUP_VERSION");
        assert!(version.split('.').count() == 3 && version.split('.').all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())), "SETUP_VERSION isn't X.Y.Z");
        resources(&version);
        writeln!(code, "pub const BUILT: bool = true;\npub const PAYLOAD_SHA256: [u8; 32] = [{}];\npub const PAYLOAD_LEN: u64 = {len};\npub const VERSION: &str = \"{version}\";", bytes.join(", ")).unwrap();

        let files_path = get("SETUP_FILES");
        println!("cargo:rerun-if-changed={files_path}");
        code.push_str("pub const FILES: &[(&str, u64)] = &[\n");
        for line in fs::read_to_string(&files_path).expect("SETUP_FILES").lines().filter(|l| !l.is_empty()) {
            let (size, name) = line.split_once('\t').expect("SETUP_FILES: <size>\\t<path> lines");
            let size: u64 = size.parse().expect("SETUP_FILES: a size");
            assert!(!name.contains(['"', '\\']), "SETUP_FILES: {name} isn't a plain path");
            writeln!(code, "    ({name:?}, {size}),").unwrap();
        }
        code.push_str("];\n");

        let mut ui = Vec::new();
        walk(Path::new(&get("SETUP_UI")), "", &mut ui);
        assert!(ui.iter().any(|(n, _)| n == "index.html"), "SETUP_UI has no index.html");
        assert!(ui.iter().all(|(n, _)| !n.starts_with("art/")), "SETUP_UI has its own art/: art comes from SETUP_ART");
        if let Some(art) = env::var_os("SETUP_ART") {
            walk(Path::new(&art), "art", &mut ui);
            assert!(ui.iter().any(|(n, _)| n == "art/art.json"), "SETUP_ART has no art.json");
        }
        code.push_str("pub const UI: &[(&str, &str, &[u8])] = &[\n");
        for (served, path) in &ui {
            writeln!(code, "    ({served:?}, {:?}, include_bytes!({path:?})),", mime(served)).unwrap();
        }
        code.push_str("];\n");
    }
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("built.rs"), code).unwrap();
}
