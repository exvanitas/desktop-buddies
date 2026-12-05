#!/usr/bin/env python3
"""Builds the per-user Windows setup from the release zip: Tauri's NSIS setup, inside the setup window.

    python -I apps/desktop/scripts/installer.py --release <X.Y.Z>
        --zip <desktop-buddies-X.Y.Z-windows-x64.zip> --out-dir <dir>
        [--art <Rumi.buddy>]

The installer installs for the one user, into %LOCALAPPDATA%\\Desktop Buddies: what the zip holds but
its README, which is the exe, the app folder beside it as app, LICENSE, NOTICE, TRADEMARKS.md and the
crates' notices, with a Start menu entry. Its uninstaller leaves the user's buddies in %APPDATA%. /S
installs and uninstalls silently.

Everything goes in from the zip, byte for byte: the zip is unpacked into a staging folder beside
src-tauri, the bundler takes the exe and the files from there, and is told not to patch or sign the
exe. The build's own target folder is never touched. The version is tauri.conf.json's, which is the
exe's own, and must be <X.Y.Z>. Every name in the zip must be a plain relative path to one of the
release's files, checked before anything is written. Once it's built, the installer is read once,
and 7-Zip opens a private copy of those bytes to check they hold the zip's files, the same bytes, and
nothing else but NSIS's own named files; the plugins among those must be the NSIS toolset's own
(--nsis), byte for byte. Those same bytes are the ones that ship.

Its uninstaller never deletes the buddies: apps/desktop/setup/hooks.nsh, Tauri's own hook file, has
Installed apps run it past its confirm page and its "Delete the application data" box, and has it
leave %APPDATA% alone even when that box is ticked by hand. apps/desktop/setup/English.nsh, Tauri's
customLanguageFiles, words that box for what it now does: "Your buddies and settings are kept either
way". It's the bundler's own English.nsh but that line, checked against the copy in --tauri itself.
The script the bundler wrote for this build (installer.nsi) is read too: it must include hooks.nsh,
and its uninstall section must run the hook before anything in it reads that box or deletes app data.

Then the setup window goes round it (apps/desktop/setup): cargo builds it with the NSIS setup's SHA-256
and length, the release's file list and the window's page (--setup-ui, from vite.setup.config.ts)
built in, and the NSIS setup goes after it, byte for byte, behind a 16-byte header. The window runs
it from a fresh folder in %TEMP% after checking it against that SHA-256; with /S it shows nothing and
runs it with /S. The finished file is checked again: the setup window as cargo built it, the header,
and the NSIS setup that 7-Zip checked, and nothing else. Every crate in the setup window's lock must be
one the app's lock has, at the same version, so the notices cover them. The setup window runs from
Downloads, where anything can sit beside it, so it must import only the DLLs named here, with none
delay-loaded, and load them from System32 only (its DependentLoadFlags).

With --art, the Rumi.buddy apps/desktop/setup/rumi.json pins by size and SHA-256, the window shows
her poses, taken from it by apps/desktop/setup/setup-art.py (which needs Pillow 11.3 or later). Without
it, the window draws Pip.

It writes desktop-buddies-<X.Y.Z>-setup-x64.exe into <dir> and its line into SHA256SUMS.txt there,
beside the zip's. --tauri is the Tauri CLI (cargo-tauri, from `cargo install tauri-cli`), --sevenzip
is 7-Zip, and --cargo is cargo; --target is passed on to the bundler, and is the setup window's target
too (x86_64-pc-windows-msvc without it). --nsis is the NSIS toolset the bundler used,
%LOCALAPPDATA%\\tauri\\NSIS on Windows, where Tauri keeps it.
"""
import argparse
import hashlib
import importlib.util
import json
import os
import pathlib
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import zipfile

DESKTOP = pathlib.Path(__file__).resolve().parent.parent
TAURI_DIR = DESKTOP / "src-tauri"
SETUP_DIR = DESKTOP / "setup"
HOOKS = SETUP_DIR / "hooks.nsh"
RUMI = SETUP_DIR / "rumi.json"
# The setup's English messages: the bundler's own, but the uninstaller's box, which deletes nothing now.
# Everything after its comments must be tauri-bundler 2.10.4's English.nsh with that one line put back,
# and that file must be in the Tauri CLI that builds it (it's built into the CLI as it is).
ENGLISH = SETUP_DIR / "English.nsh"
ENGLISH_PIN = {"sha256": "e663ba48d3c4248d77d447766d935d5ad0e9122bb452e2ee75ddf9b59975f141", "bytes": 2901}
ENGLISH_LINE = b'LangString deleteAppData ${LANG_ENGLISH} "Delete the application data"\n'
ENGLISH_OURS = b'LangString deleteAppData ${LANG_ENGLISH} "Your buddies and settings are kept either way"\n'
SETUP_TARGET = "x86_64-pc-windows-msvc"
# The NSIS setup goes after the setup window behind this: the magic and its length, little-endian.
MAGIC = b"DBSETUP1"
EXE_NAME = "desktop-buddies.exe"
PRODUCT = "Desktop Buddies"
NOTICES = "THIRD-PARTY-NOTICES.txt"
# What NSIS itself puts in an installer, beside the files, as 7-Zip shows them: the plugins Tauri's
# script uses, which unpack to a temporary folder and are never installed, the wizard's picture, the
# script, and the uninstaller. Anything else in the installer is refused.
NSIS_OWN = {"[NSIS].nsi", "uninstall.exe", *(f"$PLUGINSDIR/{n}" for n in (
    "System.dll", "nsDialogs.dll", "StartMenu.dll", "NSISdl.dll", "nsis_tauri_utils.dll", "modern-wizard.bmp"))}
# Where each of NSIS's own plugins in the installer comes from in the NSIS toolset Tauri uses (--nsis).
# The wizard's picture is MUI's own default. (Tauri checks nsis_tauri_utils.dll's SHA-1 as it downloads it.)
NSIS_FROM = {
    **{f"$PLUGINSDIR/{n}": f"Plugins/x86-unicode/{n}" for n in ("System.dll", "nsDialogs.dll", "StartMenu.dll", "NSISdl.dll")},
    "$PLUGINSDIR/nsis_tauri_utils.dll": "Plugins/x86-unicode/additional/nsis_tauri_utils.dll",
    "$PLUGINSDIR/modern-wizard.bmp": "Contrib/Graphics/Wizard/win.bmp",
}
# The DLLs the setup window may import, and from System32 only: LOAD_LIBRARY_SEARCH_SYSTEM32 as its
# DependentLoadFlags. A new one stops the build until it's looked at.
WINDOW_IMPORTS = {
    "kernel32.dll", "ntdll.dll", "user32.dll", "gdi32.dll", "advapi32.dll", "shell32.dll", "shlwapi.dll", "ole32.dll",
    "oleaut32.dll", "combase.dll", "comctl32.dll", "imm32.dll", "dwmapi.dll", "bcryptprimitives.dll", "api-ms-win-core-synch-l1-2-0.dll",
}
LOAD_SYSTEM32 = 0x800
# Characters a Windows file name can't hold, or holds as something else: a drive or stream, a folder.
NOT_IN_NAMES = set('\\:<>"|?*') | {chr(c) for c in range(32)}
BUNDLE = {
    "active": True,
    "targets": ["nsis"],
    "publisher": "exvanitas",
    "homepage": "https://github.com/exvanitas/desktop-buddies",
    "shortDescription": "Little characters that live on your Windows desktop.",
    "windows": {"nsis": {"installMode": "currentUser"}},
}
SETUP_EXE = "desktop-buddies-setup.exe"


def stop(why):
    sys.exit(f"installer: {why}")


def packer():
    """preview.py, for what the zip must hold."""
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location("preview", DESKTOP / "scripts" / "preview.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def rel(path):
    """A path as Tauri reads a resource: relative to src-tauri, with forward slashes."""
    return os.path.relpath(path, TAURI_DIR).replace(os.sep, "/")


def from_zip(o, pack):
    """What the installer must hold, by its path in the install folder: the zip's files but its README."""
    if not re.fullmatch(r"\d+\.\d+\.\d+", o.release):
        stop(f"{o.release!r} isn't a version like 1.2.3")
    version = json.loads((TAURI_DIR / "tauri.conf.json").read_text("utf-8")).get("version")
    if version != o.release:
        stop(f"tauri.conf.json's version is {version}, not {o.release}. The installer and the exe take theirs from it")
    if not o.zip.is_file():
        stop(f"there's no {o.zip}")
    if not zipfile.is_zipfile(o.zip):
        stop(f"{o.zip} isn't a zip")
    top = f"{PRODUCT} {o.release}/"
    with zipfile.ZipFile(o.zip) as z:
        names = [n for n in z.namelist() if not n.endswith("/")]
        if not names or any(not n.startswith(top) for n in names):
            stop(f"{o.zip} should hold everything under '{top}'")
        check_names([n[len(top):] for n in names], pack)
        want = {n[len(top):]: z.read(n) for n in names if n != top + "README.txt"}
    if EXE_NAME not in want:
        stop(f"{o.zip} has no {EXE_NAME}")
    problem = pack.exe_problem(want[EXE_NAME])
    if problem:
        stop(f"the zip's exe {problem}")
    if "app/seed.json" in want:
        stop("the zip's app folder has a seed.json, and no buddies ship in a release")
    missing = [n for n in [*(f"app/{n}" for n in pack.NEEDED), *pack.RELEASE_FILES, NOTICES] if n not in want]
    if missing:
        stop(f"the zip is missing {', '.join(missing)}")
    return want


def plain(rel):
    """Whether a zip name is a plain relative path that stays where it says, on Windows too."""
    parts = rel.split("/")
    return all(part not in ("", ".", "..") and not part.endswith((".", " ")) and not set(part) & NOT_IN_NAMES for part in parts)


def check_names(rels, pack):
    """Stops at a zip name that isn't plain, isn't one of the release's files, or is another's name in
    another case, before anything is written."""
    tops = {EXE_NAME, "README.txt", NOTICES, *pack.RELEASE_FILES}
    seen = {}
    for rel in rels:
        if not plain(rel):
            stop(f"{rel!r} in the zip isn't a plain relative path")
        if rel not in tops and not rel.startswith("app/"):
            stop(f"{rel} isn't one of the release's files")
        other = seen.setdefault(rel.casefold(), rel)
        if other != rel:
            stop(f"{' and '.join(sorted((other, rel)))} are the same file on Windows")


def stage_files(want, stage):
    """The zip's files in the staging folder, and the bundle settings that name them, merged over
    tauri.conf.json for this build only. They stay out of tauri.conf.json, which is built into the exe."""
    files = stage / "files"
    for name, data in want.items():
        (files / name).parent.mkdir(parents=True, exist_ok=True)
        (files / name).write_bytes(data)
    tops = sorted({name.split("/")[0] for name in want if name != EXE_NAME})
    nsis = {**BUNDLE["windows"]["nsis"], "installerHooks": rel(HOOKS), "customLanguageFiles": {"English": rel(ENGLISH)}}
    return {"bundle": {**BUNDLE, "windows": {"nsis": nsis}, "resources": {rel(files / t): t for t in tops}}}


def bundler_english(english):
    """English.nsh as the bundler has it: our file without its leading comments, the one line put back."""
    lines = english.splitlines(keepends=True)
    while lines and lines[0].startswith(b";"):
        lines.pop(0)
    body = b"".join(lines)
    if body.count(ENGLISH_OURS) != 1:
        return None
    return body.replace(ENGLISH_OURS, ENGLISH_LINE)


def check_english(tauri):
    """English.nsh is the pinned bundler's, but the one line, and this Tauri CLI has that bundler's."""
    theirs = bundler_english(ENGLISH.read_bytes())
    if theirs is None:
        stop("English.nsh has no reworded deleteAppData line, or it twice")
    if len(theirs) != ENGLISH_PIN["bytes"] or sha256(theirs) != ENGLISH_PIN["sha256"]:
        stop("English.nsh, but its deleteAppData line, isn't tauri-bundler 2.10.4's English.nsh")
    path = shutil.which(tauri) or tauri
    try:
        cli = pathlib.Path(path).read_bytes()
    except OSError as e:
        stop(f"couldn't read the Tauri CLI at {path}: {e}")
    if theirs not in cli:
        stop(f"{path} has another bundler's English.nsh: take English.nsh from its bundler, reword deleteAppData again, and pin it here")


def build(o, stage, exe, cfg):
    """Runs the bundler on a copy of the exe, and returns the setup it made."""
    release = stage / "target" / (o.target or "") / "release"
    release.mkdir(parents=True)
    (release / EXE_NAME).write_bytes(exe)
    (stage / "bundle.json").write_text(json.dumps(cfg, indent=2), "utf-8")
    cmd = [o.tauri, "bundle", "--bundles", "nsis", "--no-binary-patching", "--no-sign", "--ci", "--config", str(stage / "bundle.json")]
    if o.target:
        cmd += ["--target", o.target]
    env = dict(os.environ, CARGO_TARGET_DIR=str(stage / "target"), CI="true")
    if subprocess.run(cmd, cwd=TAURI_DIR, env=env).returncode != 0:
        stop("the bundler failed")
    name = f"{PRODUCT}_{o.release}_x64-setup.exe"
    made = sorted(p.name for p in (release / "bundle" / "nsis").glob("*.exe")) if (release / "bundle" / "nsis").is_dir() else []
    if made != [name]:
        stop(f"the bundler should have made {name} alone, and made {made or 'nothing'}")
    # the bundler writes its script for this build in nsis\<arch>, beside where it builds
    return release / "bundle" / "nsis" / name, release / "nsis" / "x64" / "installer.nsi"


def opened(o, inner, stage):
    """Every file in the installer, as 7-Zip opens it, by path, and the folder the install folder's files
    are in: the exe's. 7-Zip opens a copy of `inner`, the bytes that ship, in a folder of the stage's own,
    and the copy must still be those bytes after."""
    look = stage / "look"
    look.mkdir()
    setup = look / "setup.exe"
    setup.write_bytes(inner)
    into = stage / "opened"
    r = subprocess.run([o.sevenzip, "x", str(setup), f"-o{into}", "-y"], capture_output=True, text=True)
    if r.returncode != 0:
        stop(f"7-Zip couldn't open the installer: {(r.stderr or r.stdout).strip()[-500:]}")
    if setup.read_bytes() != inner:
        stop("the installer's copy changed while 7-Zip opened it")
    exes = [p for p in into.rglob(EXE_NAME) if p.is_file()]
    if len(exes) != 1:
        stop(f"the installer holds {len(exes)} copies of the exe, not one")
    inside = exes[0].parent.relative_to(into).as_posix()
    files = {p.relative_to(into).as_posix(): p.read_bytes() for p in into.rglob("*") if p.is_file()}
    return files, "" if inside == "." else inside + "/"




def compare(want, opened_files):
    """What's wrong with the installer, against the zip: anything missing or changed, and any file,
    anywhere in it, that's neither the zip's nor one of NSIS's own. A bundler that patches the exe puts its
    own copy back after, so only the installer shows it."""
    files, inside = opened_files
    got = {n[len(inside):]: d for n, d in files.items() if n.startswith(inside)}
    if EXE_NAME in got and got[EXE_NAME] != want[EXE_NAME]:
        return ["the bundler changed the exe"]
    out = [f"{n} is missing" for n in want if n not in got]
    out += [f"{n} isn't the same" for n in want if n in got and got[n] != want[n]]
    for n in files:
        name = n[len(inside):] if n.startswith(inside) else None
        if name not in want and name not in NSIS_OWN and n not in NSIS_OWN:
            out.append(f"{n} shouldn't be there")
    return out


def nsis_root(o):
    """The NSIS toolset the bundler used: --nsis, or where Tauri keeps it on Windows."""
    if o.nsis:
        return o.nsis
    local = os.environ.get("LOCALAPPDATA")
    if os.name != "nt" or not local:
        stop("--nsis: the NSIS toolset the bundler used (it's %LOCALAPPDATA%\\tauri\\NSIS only on Windows)")
    return pathlib.Path(local) / "tauri" / "NSIS"


def check_own(opened_files, root):
    """What's wrong with NSIS's own files in the installer: each plugin and the wizard's picture, where
    7-Zip shows it beside the install folder or in it, must be the NSIS toolset's own file, byte for byte.
    The script and the uninstaller are made by makensis for this build, so there's no file of the
    toolset's to hold them to: the script is checked as installer.nsi instead (check_script)."""
    files, inside = opened_files
    out = []
    for path, data in sorted(files.items()):
        name = path if path in NSIS_FROM else path[len(inside):] if path.startswith(inside) else None
        if name not in NSIS_FROM:
            continue
        theirs = root / NSIS_FROM[name]
        try:
            want = theirs.read_bytes()
        except OSError as e:
            out.append(f"{name}: no {NSIS_FROM[name]} in the NSIS toolset to hold it to ({e.strerror})")
            continue
        if data != want:
            out.append(f"{path} isn't the NSIS toolset's {NSIS_FROM[name]}")
    return out


def uninstall_section(script):
    """installer.nsi's Section Uninstall, line by line, without the comments, or None."""
    lines = [line.split(";", 1)[0].strip() for line in script.splitlines()]
    starts = [i for i, line in enumerate(lines) if re.fullmatch(r"Section\s+Uninstall", line, re.I)]
    if len(starts) != 1:
        return None
    end = next((i for i in range(starts[0] + 1, len(lines)) if re.fullmatch(r"SectionEnd", lines[i], re.I)), None)
    return None if end is None else [line for line in lines[starts[0] + 1:end] if line]


def check_script(nsi, hooks):
    """What's wrong with the NSIS script the bundler wrote for this build: it must include hooks.nsh, and
    its uninstall section must start with the pre-uninstall hook, before anything reads the box's state
    or deletes app data. A Tauri that moves the hook, or drops it, stops the build here."""
    try:
        script = nsi.read_text("utf-8-sig")
    except (OSError, UnicodeDecodeError) as e:
        return [f"couldn't read the bundler's script {nsi.name}: {e}"]
    out = []
    includes = [m.group(1) for m in re.finditer(r'(?im)^\s*!include\s+"([^"]+)"', script)]
    if not any(pathlib.Path(p).name == hooks.name and pathlib.Path(p).is_file() and pathlib.Path(p).samefile(hooks) for p in includes):
        out.append(f"it doesn't include {hooks.name}")
    section = uninstall_section(script)
    if section is None:
        return out + ["it has no one Section Uninstall"]
    hook = "!insertmacro NSIS_HOOK_PREUNINSTALL"
    at = [i for i, line in enumerate(section) if line == hook]
    if len(at) != 1:
        return out + [f"its uninstall section runs the pre-uninstall hook {len(at)} times, not once"]
    before = [line for line in section[:at[0]] if line != "!ifmacrodef NSIS_HOOK_PREUNINSTALL"]
    if before:
        out.append(f"its uninstall section does something before the pre-uninstall hook: {before[0]}")
    risky = re.compile(r"DeleteAppDataCheckboxState|\$(APPDATA|LOCALAPPDATA)\b", re.I)
    first_risky = next((i for i, line in enumerate(section) if risky.search(line)), None)
    if first_risky is None:
        out.append("its uninstall section never reads the box's state: the template has changed, look again")
    elif first_risky < at[0]:
        out.append(f"its uninstall section reads the box or app data before the hook: {section[first_risky]}")
    sets = [line for line in section[at[0] + 1:] if re.search(r"(StrCpy|SendMessage|Pop|IntOp)\b.*\$DeleteAppDataCheckboxState", line, re.I) and not line.startswith("${")]
    if sets:
        out.append(f"its uninstall section sets the box's state after the hook: {sets[0]}")
    return out


def compiled(nsi, root):
    """makensis's own log of installer.nsi compiled again, as the bundler compiles it (the toolset's
    makensis.exe, in the script's folder, UTF-8, no NSISDIR), at -V4, with LogicLib's own lines shown:
    each instruction as it goes in, with includes read in, !if and !ifmacrodef worked out and macros
    put in place. (Its preprocess-only mode can't be used: it refuses every plugin call.) The copy goes
    to a folder of its own, with fast compression, and is thrown away: only its log is kept. Returns
    (log, None), or (None, what went wrong)."""
    exe = root / "makensis.exe"
    env = {k: v for k, v in os.environ.items() if k.upper() not in ("NSISDIR", "NSISCONFDIR")}
    out = pathlib.Path(tempfile.mkdtemp(prefix=".hook-check-"))
    try:
        # -X before the script runs before it, and after it, after it: the OutFile here wins
        cmd = [str(exe), "-INPUTCHARSET", "UTF8", "-OUTPUTCHARSET", "UTF8", "-V4",
               "-X!define LOGICLIB_VERBOSITY 4", "-XSetCompressor /FINAL zlib", nsi.name, f'-XOutFile "{out / "check.exe"}"']
        r = subprocess.run(cmd, cwd=nsi.parent, env=env, capture_output=True, timeout=900)
    except (OSError, subprocess.TimeoutExpired) as e:
        return None, f"couldn't run {exe}: {e}"
    finally:
        shutil.rmtree(out, ignore_errors=True)
    log = r.stdout.decode("utf-8", "replace")
    if r.returncode != 0:
        said = (log + r.stderr.decode("utf-8", "replace")).strip().splitlines()[-3:]
        return None, f"makensis failed ({r.returncode}): {' / '.join(said)}"
    return log, None


BOX = "$DeleteAppDataCheckboxState"
# How the -V4 log shows an instruction that writes the box: its first argument (StrCpy, Pop:, IntOp:,
# Exch(, Read...) or SendMessage's result. Comparisons and Push only read it.
WRITES = re.compile(r"^(?!(IntCmp|IntCmpU|StrCmp|StrCmpS|Push|DetailPrint|MessageBox)\b)\w+(:\s*|\(|\s+)\$DeleteAppDataCheckboxState\b"
                    r"|^SendMessage:\(->\$DeleteAppDataCheckboxState\)", re.I)
DELETES = re.compile(r"^(RMDir|Delete):.*\$(APPDATA|LOCALAPPDATA)\b", re.I)


def check_compiled(log):
    """What's wrong with the uninstall section as makensis compiled it: the hook's own line, clearing
    the box, must be there, inside Section Uninstall, and be the first instruction there to touch the
    box; nothing may delete app data before it, and nothing may set the box again after it. This is the
    script as it's built, so a hooks.nsh included too late for !ifmacrodef, or a hook moved or dropped,
    shows here as it would run."""
    lines = [line.strip() for line in log.splitlines()]
    starts = [i for i, line in enumerate(lines) if line == 'Section: "Uninstall"']
    if len(starts) != 1:
        return [f"makensis's log has {len(starts)} uninstall sections, not one"]
    end = next((i for i in range(starts[0] + 1, len(lines)) if lines[i] == "SectionEnd"), None)
    if end is None:
        return ["makensis's log never ends the uninstall section"]
    section = [line for line in lines[starts[0] + 1:end] if line and not line.startswith("!")]
    box = [i for i, line in enumerate(section) if re.search(r"\$DeleteAppDataCheckboxState\b", line)]
    if not box or not section[box[0]].startswith(f'StrCpy {BOX} "0"'):
        return [f"its uninstall section, as compiled, doesn't clear the box first: {section[box[0]] if box else 'the box is never there'}"]
    at = box[0]
    out = []
    early = next((line for line in section[:at] if DELETES.search(line)), None)
    if early:
        out.append(f"its uninstall section, as compiled, deletes app data before the box is cleared: {early}")
    if len(box) < 2:
        out.append("its uninstall section, as compiled, never reads the box after clearing it: the template has changed, look again")
    again = next((line for line in section[at + 1:] if WRITES.search(line)), None)
    if again:
        out.append(f"its uninstall section, as compiled, sets the box again after clearing it: {again}")
    return out


def pe_parts(exe):
    """A 64-bit PE's imports, delay-loaded imports and DependentLoadFlags, as Windows reads them."""
    def u(fmt, at):
        if at < 0 or at + struct.calcsize(fmt) > len(exe):
            raise ValueError("cut short")
        return struct.unpack_from(fmt, exe, at)[0]
    if exe[:2] != b"MZ":
        raise ValueError("no MZ")
    pe = u("<I", 0x3C)
    if exe[pe:pe + 4] != b"PE\0\0":
        raise ValueError("no PE signature")
    count, optional = u("<H", pe + 6), u("<H", pe + 20)
    opt = pe + 24
    if u("<H", opt) != 0x20B:
        raise ValueError("not a 64-bit PE")
    dirs = u("<I", opt + 108)
    table = opt + optional
    sections = [(u("<I", table + i * 40 + 12), max(u("<I", table + i * 40 + 8), u("<I", table + i * 40 + 16)), u("<I", table + i * 40 + 20)) for i in range(count)]

    def at(rva):
        for va, size, raw in sections:
            if va <= rva < va + size:
                return rva - va + raw
        raise ValueError(f"RVA {rva:#x} is in no section")

    def directory(i):
        return (u("<I", opt + 112 + i * 8), u("<I", opt + 112 + i * 8 + 4)) if i < dirs else (0, 0)

    def name(rva):
        start = at(rva)
        end = exe.index(b"\0", start)
        return exe[start:end].decode("ascii").lower()

    imports = []
    rva, size = directory(1)
    if rva:
        d = at(rva)
        while u("<I", d + 12):
            imports.append(name(u("<I", d + 12)))
            d += 20
    delayed = []
    rva, size = directory(13)
    if rva and size:
        d = at(rva)
        while u("<I", d + 4):
            delayed.append(name(u("<I", d + 4)))
            d += 32
    rva, size = directory(10)
    flags = None
    if rva and size >= 0x50 and u("<I", at(rva)) >= 0x50:
        flags = u("<H", at(rva) + 0x4E)
    return imports, delayed, flags


def check_window(window):
    """What's wrong with the setup window as an exe that runs from Downloads: an import not in
    WINDOW_IMPORTS, any delay-loaded one, or DependentLoadFlags that aren't System32 only."""
    try:
        imports, delayed, flags = pe_parts(window)
    except (ValueError, UnicodeDecodeError) as e:
        return [f"the setup window's imports can't be read: {e}"]
    out = []
    extra = sorted(set(imports) - WINDOW_IMPORTS)
    if extra:
        out.append(f"the setup window imports {', '.join(extra)}, which isn't on the list: look at why, then add it")
    if delayed:
        out.append(f"the setup window delay-loads {', '.join(delayed)}")
    if flags != LOAD_SYSTEM32:
        out.append(f"the setup window's DependentLoadFlags are {'missing' if flags is None else hex(flags)}, not {LOAD_SYSTEM32:#x} (System32 only)")
    return out


def image_end(exe):
    """Where a PE file's last section ends: the first byte that isn't the program's. As payload.rs reads it."""
    def u(fmt, at):
        if at < 0 or at + struct.calcsize(fmt) > len(exe):
            raise ValueError("cut short")
        return struct.unpack_from(fmt, exe, at)[0]
    if exe[:2] != b"MZ":
        raise ValueError("no MZ")
    pe = u("<I", 0x3C)
    if exe[pe:pe + 4] != b"PE\0\0":
        raise ValueError("no PE signature")
    sections, optional = u("<H", pe + 6), u("<H", pe + 20)
    if not 0 < sections <= 96:
        raise ValueError("section count")
    table = pe + 24 + optional
    ends = [u("<I", table + i * 40 + 20) + u("<I", table + i * 40 + 16) for i in range(sections) if u("<I", table + i * 40 + 16)]
    if not ends:
        raise ValueError("no section has data")
    return max(ends)


def lock_packages(path):
    return set(re.findall(r'(?m)^name = "([^"]+)"\nversion = "([^"]+)"', path.read_text("utf-8")))


def check_lock():
    """Every crate the setup window builds with is one the app's lock has, at the same version."""
    extra = sorted(lock_packages(SETUP_DIR / "Cargo.lock") - lock_packages(TAURI_DIR / "Cargo.lock") - {("desktop-buddies-setup", "0.0.0")})
    if extra:
        stop(f"the setup window's Cargo.lock has crates the app's hasn't: {', '.join(f'{n} {v}' for n, v in extra)}")


def check_ui(ui):
    if not (ui / "index.html").is_file():
        stop(f"{ui} has no index.html: build it with vite.setup.config.ts")
    for p in ui.rglob("*"):
        if p.is_symlink():
            stop(f"{p} in the setup's page is a link")
        if p.is_file() and p.relative_to(ui).parts[0] == "art":
            stop(f"{ui} has an art folder of its own: art comes from --art")


def art(o, stage):
    """Rumi's poses for the window, from the .buddy rumi.json pins, or None for Pip."""
    if o.art is None:
        return None
    pin = json.loads(RUMI.read_text("utf-8"))
    if not o.art.is_file():
        stop(f"there's no {o.art}")
    data = o.art.read_bytes()
    if len(data) != pin["bytes"] or sha256(data) != pin["sha256"]:
        stop(f"{o.art} isn't the Rumi.buddy rumi.json pins: {len(data)} bytes, sha256 {sha256(data)}")
    pinned = stage / "art.buddy"
    pinned.write_bytes(data)
    out = stage / "art"
    cmd = [sys.executable, "-I", str(SETUP_DIR / "setup-art.py"), "--buddy", str(pinned), "--credit", pin["credit"], "--out", str(out)]
    if subprocess.run(cmd).returncode != 0:
        stop("setup-art.py couldn't take the poses from the art")
    return out


def build_window(o, stage, inner, want, art_dir):
    """cargo builds the setup window with the NSIS setup's SHA-256 and length, the release's file list
    and the page built in. Returns its bytes."""
    check_lock()
    check_ui(o.setup_ui)
    files = stage / "files.txt"
    files.write_text("".join(f"{len(want[n])}\t{n}\n" for n in sorted(want)), "utf-8", newline="\n")
    target_dir = stage / "setup-target"
    env = {k: v for k, v in os.environ.items() if k not in ("RUSTFLAGS", "CARGO_ENCODED_RUSTFLAGS", "SETUP_ART")}
    env.update(CARGO_TARGET_DIR=str(target_dir), SETUP_PAYLOAD_SHA256=sha256(inner), SETUP_PAYLOAD_LEN=str(len(inner)),
               SETUP_VERSION=o.release, SETUP_FILES=str(files), SETUP_UI=str(o.setup_ui.resolve()))
    if art_dir is not None:
        env["SETUP_ART"] = str(art_dir)
    target = o.target or SETUP_TARGET
    # run in the crate's folder, so its .cargo/config.toml (the static C runtime) applies
    cmd = [o.cargo, "build", "--release", "--locked", "--manifest-path", str(SETUP_DIR / "Cargo.toml"), "--target", target]
    if subprocess.run(cmd, cwd=SETUP_DIR, env=env).returncode != 0:
        stop("cargo couldn't build the setup window")
    built = target_dir / target / "release" / SETUP_EXE
    if not built.is_file():
        stop(f"cargo made no {SETUP_EXE}")
    window = built.read_bytes()
    problems = check_window(window)
    if problems:
        stop("; ".join(problems))
    return window


def assemble(window, inner):
    """The setup window, the header, the NSIS setup."""
    return window + MAGIC + struct.pack("<Q", len(inner)) + inner


def check_assembled(outer, window, inner):
    """What's wrong with the finished setup: anything but the window cargo built, ending where its last
    section does, with the NSIS setup's SHA-256 inside, then the header and that setup, byte for byte."""
    out = []
    try:
        end = image_end(window)
    except ValueError as e:
        return [f"the setup window isn't an exe: {e}"]
    if end != len(window):
        out.append(f"the setup window has {len(window) - end} bytes after its last section")
    if bytes.fromhex(sha256(inner)) not in window:
        out.append("the setup window wasn't built with this NSIS setup's SHA-256")
    if not outer.startswith(window):
        out.append("it doesn't start with the setup window")
    header = outer[len(window):len(window) + 16]
    if header[:8] != MAGIC or len(header) != 16 or struct.unpack("<Q", header[8:])[0] != len(inner):
        out.append("the header after the setup window isn't the NSIS setup's")
    rest = outer[len(window) + 16:]
    if rest != inner:
        out.append(f"what follows the header isn't the NSIS setup ({len(rest)} bytes, sha256 {sha256(rest)})")
    return out


def write_sums(out_dir, setup):
    """SHA256SUMS.txt with this setup's line, last, and every other line as it was."""
    sums = out_dir / "SHA256SUMS.txt"
    lines = sums.read_text("utf-8").splitlines() if sums.exists() else []
    lines = [line for line in lines if not line.endswith(f"  {setup.name}")]
    lines.append(f"{sha256(setup.read_bytes())}  {setup.name}")
    sums.write_text("\n".join(lines) + "\n", "utf-8", newline="\n")


def main():
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("--release", metavar="X.Y.Z", required=True)
    args.add_argument("--zip", required=True, type=pathlib.Path, help="the release zip, made by preview.py --release")
    args.add_argument("--out-dir", required=True, type=pathlib.Path)
    args.add_argument("--tauri", default="cargo-tauri")
    args.add_argument("--sevenzip", default="7z")
    args.add_argument("--target")
    args.add_argument("--cargo", default="cargo")
    args.add_argument("--setup-ui", type=pathlib.Path, default=DESKTOP / "dist" / "setup", help="the setup window's page, built by vite.setup.config.ts")
    args.add_argument("--art", type=pathlib.Path, help="the Rumi.buddy rumi.json pins, whose poses the window shows")
    args.add_argument("--nsis", type=pathlib.Path, help="the NSIS toolset the bundler used (%%LOCALAPPDATA%%\\tauri\\NSIS on Windows)")
    o = args.parse_args()

    want = from_zip(o, packer())
    check_english(o.tauri)
    # Beside src-tauri, so on its drive: Tauri reads a resource by its path relative to src-tauri.
    stage = pathlib.Path(tempfile.mkdtemp(prefix=".installer-", dir=DESKTOP))
    try:
        setup, nsi = build(o, stage, want[EXE_NAME], stage_files(want, stage))
        problems = check_script(nsi, HOOKS)
        if not problems:
            log, failed = compiled(nsi, nsis_root(o))
            problems = [failed] if failed else check_compiled(log)
        if problems:
            stop(f"the bundler's script for this build won't keep the buddies: {'; '.join(problems)}")
        # One read: these bytes are checked, and these bytes ship.
        inner = setup.read_bytes()
        files = opened(o, inner, stage)
        problems = compare(want, files) + check_own(files, nsis_root(o))
        if problems:
            stop(f"the installer isn't the zip: {'; '.join(problems)}")
        window = build_window(o, stage, inner, want, art(o, stage))
        outer = assemble(window, inner)
        problems = check_assembled(outer, window, inner)
        if problems:
            stop(f"the setup isn't the setup window round the NSIS setup: {'; '.join(problems)}")
        o.out_dir.mkdir(parents=True, exist_ok=True)
        out = o.out_dir / f"desktop-buddies-{o.release}-setup-x64.exe"
        out.write_bytes(outer)
        if out.read_bytes() != outer:
            stop(f"{out} didn't write back as it was made")
        write_sums(o.out_dir, out)
    except BaseException:
        if "out" in locals() and out.exists():
            out.unlink()
        raise
    finally:
        shutil.rmtree(stage, ignore_errors=True)
    print(f"{out}: {len(want)} files from {o.zip.name}, {out.stat().st_size} bytes; NSIS setup {len(inner)} bytes, sha256 {sha256(inner)}; "
          f"setup window {len(window)} bytes; {'Rumi' if o.art else 'Pip'}; exe sha256 {sha256(want[EXE_NAME])}")


if __name__ == "__main__":
    main()
