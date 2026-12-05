//! The window: a borderless tao window with a WebView2 page, served from inside this exe. It installs as
//! it opens, unless Desktop Buddies is running, when it asks first. The page talks back over IPC with a
//! few plain words; Rust tells it what happened by calling its functions.
use super::inner::{self, Workdir};
use super::system;
use crate::{built, cmdline::Args, outcome, progress};
use std::borrow::Cow;
use std::path::{Path, PathBuf};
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
    Finished(u32),
    ReadyTimeout,
    Close,
}

/// How the window ended.
pub enum Ended {
    /// The exit code: the NSIS setup's, or this setup's own.
    Code(u32),
    /// The window couldn't be shown and nothing was installed: run the NSIS setup's own pages.
    Fallback,
}

/// Which way the window starts.
pub enum Start {
    Install,
    /// Desktop Buddies is running from where it would be installed: ask first.
    Ask,
    /// --check: load the page, report, install nothing.
    Check(PathBuf),
}

#[derive(PartialEq, Eq)]
enum Phase {
    Loading,
    Asking,
    Installing,
    Ended(u32),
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

fn set_look(hwnd: isize, hinstance: isize) {
    use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, WPARAM};
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND, DWM_WINDOW_CORNER_PREFERENCE};
    use windows::Win32::UI::WindowsAndMessaging::{LoadImageW, SendMessageW, ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_DEFAULTSIZE, WM_SETICON};
    let hwnd = HWND(hwnd as _);
    unsafe {
        // Round corners on Windows 11; Windows 10 ignores it.
        let round = DWMWCP_ROUND;
        let _ = DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, (&round as *const DWM_WINDOW_CORNER_PREFERENCE).cast(), std::mem::size_of_val(&round) as u32);
        // The exe's own icon, resource 1 (build.rs), on the taskbar and Alt+Tab.
        for (which, size) in [(ICON_BIG, 0), (ICON_SMALL, 16)] {
            if let Ok(icon) = LoadImageW(Some(HINSTANCE(hinstance as _)), windows::core::PCWSTR(1 as _), IMAGE_ICON, size, size, LR_DEFAULTSIZE) {
                SendMessageW(hwnd, WM_SETICON, Some(WPARAM(which as usize)), Some(LPARAM(icon.0 as isize)));
            }
        }
    }
}

/// Polls the install folder while the NSIS setup runs, and tells the page how far it's got.
fn watch(dir: PathBuf, proxy: EventLoopProxy<Ev>, stop: Arc<AtomicBool>) {
    let started = system::now();
    let mut folders: Vec<&str> = built::FILES.iter().map(|(n, _)| n.rsplit_once('/').map_or("", |(d, _)| d)).collect();
    folders.sort();
    folders.dedup();
    while !stop.load(Ordering::Relaxed) {
        let seen = system::listing(&dir, &folders);
        let f = progress::fraction(built::FILES, started, |n| seen.get(n).copied());
        if proxy.send_event(Ev::Js(format!("window.setupProgress({f:.3})"))).is_err() {
            return;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
}

fn start_install(setup: Option<Vec<u8>>, work: Arc<Workdir>, args: &Args, dir: PathBuf, proxy: EventLoopProxy<Ev>) -> std::thread::JoinHandle<()> {
    let args = Args { silent: true, dir: args.dir.clone(), rest: args.rest.clone(), check: None };
    std::thread::spawn(move || {
        let code = match setup {
            None => outcome::BAD_PAYLOAD,
            Some(setup) => match work.place(&setup) {
                Err(code) => code,
                Ok(placed) => {
                    let stop = Arc::new(AtomicBool::new(false));
                    let watcher = {
                        let (stop, proxy) = (stop.clone(), proxy.clone());
                        std::thread::spawn(move || watch(dir, proxy, stop))
                    };
                    // /R: the NSIS setup opens the app when it's done, as its own Run would.
                    let code = placed.run(&["/S", "/R"], &args).unwrap_or_else(|c| c);
                    stop.store(true, Ordering::Relaxed);
                    let _ = watcher.join();
                    code
                }
            },
        };
        let _ = proxy.send_event(Ev::Finished(code));
    })
}

pub fn run(args: &Args, start: Start, install_dir: &Path) -> Ended {
    let setup = inner::read();
    let payload_note = match &setup {
        Ok(_) => "ok".to_string(),
        Err(code) => format!("code {code}"),
    };
    let work = match Workdir::new() {
        Ok(w) => Arc::new(w),
        Err(code) => return Ended::Code(code),
    };
    let dark = system::dark();
    let mode = match &start {
        Start::Install => "install",
        Start::Ask => "ask",
        Start::Check(_) => "check",
    };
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
        Err(_) => return Ended::Fallback,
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
        Err(_) => return Ended::Fallback,
    };

    {
        let proxy = proxy.clone();
        std::thread::spawn(move || {
            std::thread::sleep(READY_WITHIN);
            let _ = proxy.send_event(Ev::ReadyTimeout);
        });
    }

    let mut phase = Phase::Loading;
    let mut ended: Option<Ended> = None;
    let mut setup = setup.ok();
    let mut installer: Option<std::thread::JoinHandle<()>> = None;
    let check_file = match &start {
        Start::Check(f) => Some(f.clone()),
        _ => None,
    };
    let wants_ask = matches!(start, Start::Ask);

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
            Event::UserEvent(Ev::Finished(code)) => {
                phase = Phase::Ended(code);
                let _ = webview.evaluate_script(&outcome::finish_script(code));
                if code == outcome::DONE {
                    // The page closes itself once it has said so; this is in case it can't.
                    let proxy = proxy.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_secs(6));
                        let _ = proxy.send_event(Ev::Close);
                    });
                }
            }
            Event::UserEvent(Ev::ReadyTimeout) => {
                if phase == Phase::Loading {
                    ended = Some(match &check_file {
                        Some(f) => {
                            let _ = std::fs::write(f, format!("{{\"ok\":false,\"why\":\"the page never said it was ready\",\"payload\":{}}}\n", json_str(&payload_note)));
                            Ended::Code(1)
                        }
                        None => Ended::Fallback,
                    });
                }
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => close_asked = true,
            _ => {}
        }

        if let Some(m) = message {
            let (word, rest) = m.split_once(':').unwrap_or((m.as_str(), ""));
            match word {
                "ready" if phase == Phase::Loading => {
                    if let Some(f) = &check_file {
                        let webview_version = wry::webview_version().unwrap_or_default();
                        let _ = std::fs::write(f, format!("{{\"page\":{rest},\"payload\":{},\"webview\":{}}}\n", json_str(&payload_note), json_str(&webview_version)));
                        let ok = rest.contains("\"ok\":true") && payload_note == "ok";
                        ended = Some(Ended::Code(if ok { 0 } else { 1 }));
                    } else {
                        window.set_visible(true);
                        window.set_focus();
                        if wants_ask {
                            phase = Phase::Asking;
                        } else {
                            phase = Phase::Installing;
                            installer = Some(start_install(setup.take(), work.clone(), args, install_dir.to_path_buf(), proxy.clone()));
                        }
                    }
                }
                "update" if phase == Phase::Asking => {
                    phase = Phase::Installing;
                    installer = Some(start_install(setup.take(), work.clone(), args, install_dir.to_path_buf(), proxy.clone()));
                }
                "not-now" if phase == Phase::Asking => ended = Some(Ended::Code(outcome::CANCELLED)),
                "close" => close_asked = true,
                "drag" => {
                    let _ = window.drag_window();
                }
                _ => {}
            }
        }

        if close_asked {
            match phase {
                // The NSIS setup can't be stopped halfway under /S: the window stays until it's done.
                Phase::Installing => {}
                Phase::Ended(code) => ended = Some(Ended::Code(code)),
                Phase::Loading | Phase::Asking => ended = Some(Ended::Code(outcome::CANCELLED)),
            }
        }
        if ended.is_some() {
            *flow = ControlFlow::Exit;
        }
    });

    drop(webview);
    drop(context);
    drop(window);
    if let Some(t) = installer {
        let _ = t.join();
    }
    // The last handle on the work folder goes here, and it's taken away.
    drop(work);
    ended.unwrap_or(Ended::Code(outcome::CANCELLED))
}
