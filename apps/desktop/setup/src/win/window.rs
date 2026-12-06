//! The window: a borderless tao window with a WebView2 page, served from inside this exe. It installs as
//! it opens. If Desktop Buddies is open, the NSIS setup says so (it's run with /NOCLOSE) and changes
//! nothing, and the window asks first. The page talks back over IPC with a few plain words; Rust tells
//! it what happened by calling its functions.
//!
//! A watchdog starts before the window or WebView2 does: if the page hasn't said it's ready within 20
//! seconds, however WebView2 got stuck, the watchdog runs the fallback itself (the NSIS setup's own
//! progress window) and the process ends with its code. Who starts the NSIS setup, the window or the
//! watchdog, is one atomic claim, so it never runs twice. WebView2 is first asked whether it's there
//! only once the watchdog runs.
//!
//! Once the result is in, the page must say it has it within 5 seconds, and if WebView2 says its page
//! has failed, or the page never says so, Windows' own message box says the result instead and the
//! setup ends with the NSIS setup's code. A page that fails while it asks Update or Not now is asked
//! again in Windows' own box.
use super::inner::{self, Workdir};
use super::system;
use crate::{built, cmdline::{Args, Inner}, outcome, progress};
use std::borrow::Cow;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tao::dpi::{LogicalSize, PhysicalPosition};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::platform::run_return::EventLoopExtRunReturn;
use tao::platform::windows::{WindowBuilderExtWindows, WindowExtWindows};
use tao::window::WindowBuilder;
use wry::http::{header::CONTENT_TYPE, Request, Response};
use wry::{NewWindowResponse, WebContext, WebViewBuilder, WebViewBuilderExtWindows};

/// The page's origin: wry serves the custom protocol `setup` at http://setup.localhost/ on Windows.
const ORIGIN: &str = "http://setup.localhost/";
/// How long the page has to say it's ready before the setup gives up on the window.
const READY_WITHIN: Duration = Duration::from_secs(20);

enum Ev {
    Js(String),
    Ipc(String),
    /// The setup's exit code, and whether Desktop Buddies was seen running after it said it opened it.
    Finished(u32, bool),
    /// The NSIS setup found Desktop Buddies open and changed nothing: ask first.
    NowRunning,
    /// WebView2 says the page's process failed.
    PageFailed,
    /// The page has had the result for its time to say so.
    AckDue,
    Close,
}

/// How long the page has to say it has the result before Windows' own box says it.
const ACK_WITHIN: Duration = Duration::from_secs(5);

/// Which way the window starts.
pub enum Start {
    Install,
    /// --check: load the page, report, install nothing.
    Check(PathBuf),
}

#[derive(PartialEq, Eq)]
enum Phase {
    Loading,
    Asking,
    Installing,
    Ended(u32),
    /// The watchdog took the claim: it runs the fallback and ends the process.
    Elsewhere,
}

fn serve(req: Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    let path = req.uri().path().trim_start_matches('/');
    let path = if path.is_empty() { "index.html" } else { path };
    match built::UI.iter().find(|(name, _, _)| *name == path) {
        Some((_, mime, body)) => Response::builder()
            .header(CONTENT_TYPE, *mime)
            .header("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'")
            .header("X-Content-Type-Options", "nosniff")
            .body(Cow::Borrowed(*body))
            .unwrap(),
        None => Response::builder().status(404).body(Cow::Borrowed(&b""[..])).unwrap(),
    }
}

fn json_str(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Round corners on Windows 11 (Windows 10 has no such setting and ignores it). This setup's own use of
/// dwmapi.dll loads it here, from System32 only, rather than importing it. (tao imports it too: that
/// import is held to System32 by the exe's DependentLoadFlags, build.rs.)
fn round_corners(hwnd: windows::Win32::Foundation::HWND) {
    use windows::core::{s, w, HRESULT};
    use windows::Win32::Graphics::Dwm::{DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32};
    type SetAttribute = unsafe extern "system" fn(windows::Win32::Foundation::HWND, u32, *const core::ffi::c_void, u32) -> HRESULT;
    unsafe {
        let Ok(dwm) = LoadLibraryExW(w!("dwmapi.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32) else { return };
        let Some(f) = GetProcAddress(dwm, s!("DwmSetWindowAttribute")) else { return };
        let set: SetAttribute = std::mem::transmute(f);
        let round = DWMWCP_ROUND;
        let _ = set(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE.0 as u32, &round as *const _ as *const core::ffi::c_void, std::mem::size_of_val(&round) as u32);
    }
}

fn set_look(hwnd: isize, hinstance: isize) {
    use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{LoadImageW, SendMessageW, ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_DEFAULTSIZE, WM_SETICON};
    let hwnd = HWND(hwnd as _);
    round_corners(hwnd);
    unsafe {
        // The exe's own icon, resource 1 (build.rs), on the taskbar and Alt+Tab.
        for (which, size) in [(ICON_BIG, 0), (ICON_SMALL, 16)] {
            if let Ok(icon) = LoadImageW(Some(HINSTANCE(hinstance as _)), windows::core::PCWSTR(1 as _), IMAGE_ICON, size, size, LR_DEFAULTSIZE) {
                SendMessageW(hwnd, WM_SETICON, Some(WPARAM(which as usize)), Some(LPARAM(icon.0 as isize)));
            }
        }
    }
}

/// Polls the folder the NSIS setup says it's installing to while it runs, and tells the page how far
/// it's got.
fn watch(work: Arc<Workdir>, proxy: EventLoopProxy<Ev>, stop: Arc<AtomicBool>) {
    let started = system::now();
    let mut folders: Vec<&str> = built::FILES.iter().map(|(n, _)| n.rsplit_once('/').map_or("", |(d, _)| d)).collect();
    folders.sort();
    folders.dedup();
    let mut dir: Option<PathBuf> = None;
    while !stop.load(Ordering::Relaxed) {
        if dir.is_none() {
            dir = work.report().dir.map(PathBuf::from);
        }
        let f = match &dir {
            Some(dir) => {
                let seen = system::listing(dir, &folders);
                progress::fraction(built::FILES, started, |n| seen.get(n).copied())
            }
            None => 0.0,
        };
        if proxy.send_event(Ev::Js(format!("window.setupProgress({f:.3})"))).is_err() {
            return;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
}

/// How long after the NSIS setup says it opened Desktop Buddies it has to be seen running before the
/// window says where to open it instead.
const OPENS_WITHIN: Duration = Duration::from_secs(5);

/// Whether Desktop Buddies is seen running from the exe in `dir` within OPENS_WITHIN.
fn seen_starting(dir: PathBuf) -> bool {
    let dirs = [dir];
    let t = std::time::Instant::now();
    loop {
        if system::running_from(&dirs) {
            return true;
        }
        if t.elapsed() >= OPENS_WITHIN {
            return false;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

/// Places the setup and runs it with /S /R, on a thread of its own. `close`: whether the person said
/// Update. Until they have, it runs with /NOCLOSE too: if Desktop Buddies is open, the NSIS setup
/// changes nothing and says so, and the window asks.
fn start_install(setup: Option<Arc<Vec<u8>>>, work: Arc<Workdir>, args: &Args, close: bool, proxy: EventLoopProxy<Ev>) -> std::thread::JoinHandle<()> {
    let args = args.clone();
    std::thread::spawn(move || {
        let stop = Arc::new(AtomicBool::new(false));
        let watcher = {
            let (stop, proxy, work) = (stop.clone(), proxy.clone(), work.clone());
            std::thread::spawn(move || watch(work, proxy, stop))
        };
        let code = match &setup {
            None => outcome::BAD_PAYLOAD,
            Some(setup) => inner::run_in(&work, setup, Inner::Shown, &args, close),
        };
        stop.store(true, Ordering::Relaxed);
        let _ = watcher.join();
        if code == outcome::APP_OPEN && !close {
            let _ = proxy.send_event(Ev::NowRunning);
            return;
        }
        // What the NSIS setup says it did: where it installed, and whether it opened the app. If it did,
        // the window looks for the app running from there before it says so.
        let report = work.report();
        let opened = code == outcome::DONE && report.done && report.launched && report.dir.is_some_and(|d| seen_starting(PathBuf::from(d)));
        let _ = proxy.send_event(Ev::Finished(code, opened));
    })
}

/// No window after all: the NSIS setup's own progress window (/P /R), in the same work folder, asking
/// with Windows' own box if the app is open.
fn fallback(work: &Workdir, setup: Option<&[u8]>, args: &Args) -> u32 {
    let code = match setup {
        Some(setup) => inner::run_asking(work, setup, args),
        None => outcome::BAD_PAYLOAD,
    };
    super::tell(code);
    code
}

fn check_failed(file: &std::path::Path, why: &str, payload_note: &str) -> u32 {
    let _ = std::fs::write(file, format!("{{\"ok\":false,\"why\":{},\"payload\":{}}}\n", json_str(why), json_str(payload_note)));
    outcome::CANCELLED
}

/// The window or the watchdog: whoever takes it first starts the NSIS setup (or ends the check), and
/// the other never does.
struct Claim(AtomicBool);

impl Claim {
    fn take(&self) -> bool {
        !self.0.swap(true, Ordering::SeqCst)
    }
}

/// Everything the watchdog and a window that can't be made need to end the run without the window.
#[derive(Clone)]
struct Without {
    claim: Arc<Claim>,
    work: Arc<Workdir>,
    setup: Option<Arc<Vec<u8>>>,
    args: Args,
    check: Option<PathBuf>,
    payload_note: String,
}

impl Without {
    /// Ends the run without the window, if the claim is still to take: the check fails, or the
    /// fallback runs. None if the other side has it.
    fn end(&self, why: &str) -> Option<u32> {
        if !self.claim.take() {
            return None;
        }
        let code = match &self.check {
            Some(file) => check_failed(file, why, &self.payload_note),
            None => fallback(&self.work, self.setup.as_deref().map(Vec::as_slice), &self.args),
        };
        // Whoever ends the run takes the work folder away, the watchdog before its process::exit too.
        self.work.close();
        Some(code)
    }

    /// The window couldn't be made: end here, or, if the watchdog has started the fallback already,
    /// wait for it to end the process.
    fn give_up(&self, why: &str) -> u32 {
        match self.end(why) {
            Some(code) => code,
            None => loop {
                std::thread::park();
            },
        }
    }

    /// Starts the watchdog: if nothing has taken the claim within READY_WITHIN, it ends the run itself,
    /// takes the work folder away and ends the process with the code.
    fn watchdog(&self) {
        let me = self.clone();
        std::thread::spawn(move || {
            std::thread::sleep(READY_WITHIN);
            if let Some(code) = me.end("the page never said it was ready") {
                std::process::exit(code as i32);
            }
        });
    }
}

/// Tells the window when WebView2 says the page's process failed, as wry doesn't.
fn watch_page(webview: &wry::WebView, proxy: EventLoopProxy<Ev>) {
    use webview2_com::ProcessFailedEventHandler;
    use wry::WebViewExtWindows;
    let handler = ProcessFailedEventHandler::create(Box::new(move |_, _| {
        let _ = proxy.send_event(Ev::PageFailed);
        Ok(())
    }));
    let mut token = 0i64;
    unsafe {
        let _ = webview.webview().add_ProcessFailed(&handler, &mut token);
    }
}

/// The result in Windows' own box, for a page that can't show it: the window hidden first, then the
/// NSIS setup's code, to end with.
fn say_natively(window: &tao::window::Window, code: u32, opened: bool) -> u32 {
    use windows::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_ICONINFORMATION, MB_OK};
    window.set_visible(false);
    let icon = if code == outcome::DONE { MB_ICONINFORMATION } else { MB_ICONERROR };
    super::message(&outcome::plain_words(code, opened), "Desktop Buddies setup", MB_OK | icon);
    code
}

/// Update or Not now, in Windows' own box, for a page that can't ask.
fn ask_natively(
    phase: &mut Phase,
    ended: &mut Option<u32>,
    installers: &mut Vec<std::thread::JoinHandle<()>>,
    setup: &Option<Arc<Vec<u8>>>,
    work: &Arc<Workdir>,
    args: &Args,
    proxy: &EventLoopProxy<Ev>,
) {
    if super::ask_update() {
        *phase = Phase::Installing;
        installers.push(start_install(setup.clone(), work.clone(), args, true, proxy.clone()));
    } else {
        *ended = Some(outcome::CANCELLED);
    }
}

pub fn run(args: &Args, start: Start) -> u32 {
    // WebView2's data goes in the work folder and nowhere else, whatever the environment says.
    std::env::remove_var("WEBVIEW2_USER_DATA_FOLDER");
    let setup = inner::read();
    let payload_note = match &setup {
        Ok(_) => "ok".to_string(),
        Err(code) => format!("code {code}"),
    };
    let check_file = match &start {
        Start::Check(f) => Some(f.clone()),
        Start::Install => None,
    };
    let work = match Workdir::new() {
        Ok(w) => Arc::new(w),
        Err(code) => {
            super::tell(code);
            return match &check_file {
                Some(f) => check_failed(f, "the work folder couldn't be made", &payload_note),
                None => code,
            };
        }
    };
    let without = Without { claim: Arc::new(Claim(AtomicBool::new(false))), work, setup: setup.ok().map(Arc::new), args: args.clone(), check: check_file, payload_note };
    // Before the window or WebView2: either can hang, and the watchdog has to be running by then.
    without.watchdog();
    // Every way the window ends comes back here, and the work folder goes, whichever it was. (The
    // watchdog's own end takes it away in Without::end, before its process::exit.)
    let code = with_window(args, &without);
    without.work.close();
    code
}

/// The window, once the work folder is made and the watchdog runs: the setup's exit code.
fn with_window(args: &Args, without: &Without) -> u32 {
    let (work, setup, check_file, payload_note) = (without.work.clone(), without.setup.clone(), without.check.clone(), without.payload_note.clone());
    if check_file.is_none() && wry::webview_version().is_err() {
        // No WebView2: the NSIS setup's own progress window (/P /R), which fetches WebView2 first.
        return without.give_up("there's no WebView2");
    }

    let dark = system::dark();
    let mode = if check_file.is_some() { "check" } else { "install" };
    let init = format!(
        "window.SETUP={{version:{},installed:{},dark:{dark},mode:{}}};",
        json_str(built::VERSION),
        system::installed_version().map_or("null".into(), |v| json_str(&v)),
        json_str(mode)
    );

    let mut event_loop = EventLoopBuilder::<Ev>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    // the page's window colour, so nothing flashes white before it draws
    let bg_rgba = if dark { (0x1f, 0x1a, 0x33, 255) } else { (0xff, 0xfa, 0xf2, 255) };
    let window = match WindowBuilder::new()
        .with_title("Desktop Buddies setup")
        .with_inner_size(LogicalSize::new(400.0, 240.0))
        .with_resizable(false)
        .with_maximizable(false)
        .with_decorations(false)
        .with_undecorated_shadow(true)
        .with_visible(false)
        .with_background_color(bg_rgba)
        .build(&event_loop)
    {
        Ok(w) => w,
        Err(_) => return without.give_up("the window couldn't be made"),
    };
    set_look(window.hwnd(), window.hinstance());
    if let Some(m) = window.primary_monitor() {
        let (ms, mp, ws) = (m.size(), m.position(), window.outer_size());
        window.set_outer_position(PhysicalPosition::new(mp.x + (ms.width as i32 - ws.width as i32) / 2, mp.y + (ms.height as i32 - ws.height as i32) / 2));
    }

    let ipc_proxy = proxy.clone();
    let mut context = WebContext::new(Some(work.webview()));
    let webview = WebViewBuilder::new_with_web_context(&mut context)
        .with_custom_protocol("setup".into(), |_, req| serve(req))
        .with_url(format!("{ORIGIN}index.html"))
        .with_initialization_script(init)
        .with_background_color(bg_rgba)
        .with_devtools(false)
        .with_hotkeys_zoom(false)
        .with_clipboard(false)
        .with_autoplay(false)
        .with_browser_accelerator_keys(false)
        .with_default_context_menus(false)
        .with_navigation_handler(|url| url.starts_with(ORIGIN))
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_download_started_handler(|_, _| false)
        .with_ipc_handler(move |req: Request<String>| {
            let _ = ipc_proxy.send_event(Ev::Ipc(req.body().clone()));
        })
        .build(&window);
    let webview = match webview {
        Ok(w) => w,
        Err(_) => {
            drop(context);
            drop(window);
            return without.give_up("WebView2 couldn't be started");
        }
    };
    watch_page(&webview, proxy.clone());

    let mut phase = Phase::Loading;
    let mut ended: Option<u32> = None;
    // The page: dead as WebView2 says, and whether it has said it has the result.
    let (mut page_dead, mut shown) = (false, false);
    let mut opened_at_end = false;
    let mut installers: Vec<std::thread::JoinHandle<()>> = Vec::new();

    event_loop.run_return(|event, _, flow| {
        *flow = ControlFlow::Wait;
        let mut close_asked = false;
        let mut message = None;
        match event {
            Event::UserEvent(Ev::Js(js)) => {
                let _ = webview.evaluate_script(&js);
            }
            Event::UserEvent(Ev::Ipc(m)) => message = Some(m),
            Event::UserEvent(Ev::Close) => close_asked = true,
            Event::UserEvent(Ev::NowRunning) => {
                phase = Phase::Asking;
                if page_dead || webview.evaluate_script("window.setupAsk()").is_err() {
                    page_dead = true;
                    ask_natively(&mut phase, &mut ended, &mut installers, &setup, &work, args, &proxy);
                }
            }
            Event::UserEvent(Ev::PageFailed) => {
                page_dead = true;
                match phase {
                    Phase::Asking => ask_natively(&mut phase, &mut ended, &mut installers, &setup, &work, args, &proxy),
                    Phase::Ended(code) => ended = Some(say_natively(&window, code, opened_at_end)),
                    // Installing: said natively once it's done. Loading: the watchdog's.
                    _ => {}
                }
            }
            Event::UserEvent(Ev::AckDue) => {
                if let Phase::Ended(code) = phase {
                    if !shown {
                        ended = Some(say_natively(&window, code, opened_at_end));
                    }
                }
            }
            Event::UserEvent(Ev::Finished(code, opened)) => {
                phase = Phase::Ended(code);
                opened_at_end = opened;
                if page_dead || webview.evaluate_script(&outcome::finish_script(code, opened)).is_err() {
                    ended = Some(say_natively(&window, code, opened));
                } else {
                    let proxy = proxy.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(ACK_WITHIN);
                        let _ = proxy.send_event(Ev::AckDue);
                    });
                }
                if code == outcome::DONE && opened {
                    // The page closes itself once it has said so; this is in case it can't.
                    let proxy = proxy.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_secs(6));
                        let _ = proxy.send_event(Ev::Close);
                    });
                }
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => close_asked = true,
            _ => {}
        }

        if let Some(m) = message {
            let (word, rest) = m.split_once(':').unwrap_or((m.as_str(), ""));
            match word {
                // Too late if the watchdog has taken the claim: it's running the fallback, and ends the
                // process when that's done. The window stays hidden till then.
                "ready" if phase == Phase::Loading && without.claim.take() => {
                    if let Some(f) = &check_file {
                        let webview_version = wry::webview_version().unwrap_or_default();
                        let written = std::fs::write(f, format!("{{\"page\":{rest},\"payload\":{},\"webview\":{}}}\n", json_str(&payload_note), json_str(&webview_version)));
                        // A check whose report can't be written hasn't passed.
                        let ok = written.is_ok() && rest.contains("\"ok\":true") && payload_note == "ok";
                        ended = Some(if ok { outcome::DONE } else { outcome::CANCELLED });
                    } else {
                        window.set_visible(true);
                        window.set_focus();
                        phase = Phase::Installing;
                        installers.push(start_install(setup.clone(), work.clone(), args, false, proxy.clone()));
                    }
                }
                "ready" if phase == Phase::Loading => phase = Phase::Elsewhere,
                "update" if phase == Phase::Asking => {
                    phase = Phase::Installing;
                    installers.push(start_install(setup.clone(), work.clone(), args, true, proxy.clone()));
                }
                "not-now" if phase == Phase::Asking => ended = Some(outcome::CANCELLED),
                "shown" => shown = true,
                "close" => close_asked = true,
                "drag" => {
                    let _ = window.drag_window();
                }
                _ => {}
            }
        }

        if close_asked {
            match phase {
                // The NSIS setup can't be stopped halfway under /S: the window stays until it's done. Nor
                // can the fallback the watchdog runs, which ends the process itself.
                Phase::Installing | Phase::Elsewhere => {}
                Phase::Ended(code) => ended = Some(code),
                // Closed before the page was ready: the claim, so the watchdog never starts the setup.
                Phase::Loading if !without.claim.take() => phase = Phase::Elsewhere,
                Phase::Loading | Phase::Asking => ended = Some(outcome::CANCELLED),
            }
        }
        if ended.is_some() {
            *flow = ControlFlow::Exit;
        }
    });

    drop(webview);
    drop(context);
    drop(window);
    for t in installers {
        let _ = t.join();
    }
    ended.unwrap_or(outcome::CANCELLED)
}
