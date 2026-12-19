use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Condvar, Mutex};
use tauri::{AppHandle, Emitter, EventTarget, Manager, State, WebviewWindow};
use tauri_plugin_clipboard_manager::ClipboardExt;

struct Pty {
    /// To the pty's writer thread. A write blocks once the pty's input queue (~1 KB on macOS) is full, until
    /// the program reads it: done on the main thread (sync commands run there), a big paste froze the window.
    writer: Sender<Vec<u8>>,
    master: Box<dyn MasterPty + Send>,
    out: Arc<(Mutex<Out>, Condvar)>,
}

/// Pty output on its way to the window, with flow control: one `pty` event at a time, the next when the
/// frontend acks it (`ack`, held back while xterm has a backlog to parse). Reads in between pile up in `buf`,
/// and at OUT_MAX the reader stops reading, so the program blocks on its write like in any terminal. Without
/// this a program printing in a loop outran xterm's parser (`yes` in a big window: ~0.5s of backlog per
/// second), and the window kept printing long after Ctrl-C.
#[derive(Default)]
struct Out {
    buf: Vec<u8>,
    in_flight: bool,
    closed: bool, // window gone: nobody will ack
}
const OUT_MAX: usize = 128 * 1024;

/// Send what's buffered, unless an event is still unacked. A UTF-8 char split across reads stays in `buf`.
fn flush(window: &WebviewWindow, out: &mut Out) {
    if out.in_flight {
        return;
    }
    let valid = match std::str::from_utf8(&out.buf) {
        Err(e) if e.error_len().is_none() => e.valid_up_to(), // incomplete tail: keep it
        _ => out.buf.len(),
    };
    if valid == 0 {
        return;
    }
    let chunk = String::from_utf8_lossy(&out.buf[..valid]).into_owned();
    out.buf.drain(..valid);
    out.in_flight = window.emit_to(EventTarget::webview_window(window.label()), "pty", chunk).is_ok();
}

/// The frontend is ready for more: after each `pty` event, and when a reloaded page starts over.
fn acked(window: &WebviewWindow, pty: &Pty) {
    let mut out = pty.out.0.lock().unwrap();
    out.in_flight = false;
    flush(window, &mut out);
    pty.out.1.notify_one();
}

#[tauri::command]
fn ack(window: WebviewWindow, session: State<Session>) {
    if let Some(p) = session.0.lock().unwrap().get(window.label()) {
        acked(&window, p);
    }
}

/// One shell per window, keyed by window label.
#[derive(Default)]
struct Session(Mutex<HashMap<String, Pty>>);

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }
}

/// A window from tauri.conf.json's window settings (size, background throttling), so the launch window and
/// Cmd-N windows are the same. On macOS its web view is also allowed past 60fps: WKWebView caps a page's
/// rendering updates (requestAnimationFrame, so xterm's drawing) near 60fps even on a 120Hz display, which made
/// scrolling choppier than in iTerm2. The WebKit feature has to be off in the configuration the web view is
/// created with (turned off later it had no effect), and it's private SPI, so checked: without it the page
/// just stays at 60fps.
fn open_window(app: &AppHandle, label: &str, position: Option<(f64, f64)>, fullscreen: bool) -> tauri::Result<WebviewWindow> {
    let mut conf = app.config().app.windows[0].clone();
    conf.label = label.into();
    let mut b = tauri::WebviewWindowBuilder::from_config(app, &conf)?;
    if let Some((x, y)) = position {
        b = b.position(x, y);
    }
    if fullscreen {
        // the page skips sizeToCells: resizing a window that is going full screen fights the transition
        b = b.fullscreen(true).initialization_script("window.__fullscreen = true");
    }
    #[cfg(target_os = "macos")]
    if let Some(mtm) = objc2::MainThreadMarker::new() {
        use objc2::runtime::{AnyClass, AnyObject};
        let config = unsafe { objc2_web_kit::WKWebViewConfiguration::new(mtm) };
        unsafe {
            let prefs = config.preferences();
            let cls = AnyClass::get(c"WKPreferences").unwrap();
            let lists: bool = objc2::msg_send![cls, respondsToSelector: objc2::sel!(_features)];
            let sets: bool = objc2::msg_send![&*prefs, respondsToSelector: objc2::sel!(_setEnabled:forFeature:)];
            if lists && sets {
                let features: *mut AnyObject = objc2::msg_send![cls, _features];
                let n: usize = objc2::msg_send![&*features, count];
                for i in 0..n {
                    let f: *mut AnyObject = objc2::msg_send![&*features, objectAtIndex: i];
                    let key: *mut objc2_foundation::NSString = objc2::msg_send![&*f, key];
                    if (*key).to_string() == "PreferPageRenderingUpdatesNear60FPSEnabled" {
                        let _: () = objc2::msg_send![&*prefs, _setEnabled: false, forFeature: f];
                    }
                }
            }
        }
        b = b.with_webview_configuration(config);
    }
    b.build()
}

/// Called by the frontend once its `pty` listener is attached, so no early output is lost.
#[tauri::command]
fn start(app: AppHandle, window: WebviewWindow, session: State<Session>, cols: u16, rows: u16) -> Result<(), String> {
    let label = window.label().to_string();
    let mut sessions = session.0.lock().unwrap();
    if let Some(p) = sessions.get(&label) {
        acked(&window, p); // webview reloaded: keep the existing shell (the old page's ack is never coming)
        return Ok(());
    }
    let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| e.to_string())?;

    let fallback = if cfg!(target_os = "macos") { "/bin/zsh" } else { "/bin/sh" };
    let mut cmd = CommandBuilder::new(std::env::var("SHELL").unwrap_or_else(|_| fallback.into()));
    cmd.arg("-l");
    if let Ok(home) = std::env::var("HOME") {
        cmd.cwd(home);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("MATHTERM", "1");
    // Helpers bundled with the app (bin/mathterm-pdf) on PATH. A login shell's path_helper keeps it (after
    // the system paths), and a tmux server started from here inherits it.
    if let Ok(res) = app.path().resource_dir() {
        let path = std::env::var("PATH").unwrap_or_default();
        cmd.env("PATH", format!("{}:{path}", res.join("bin").display()));
    }
    // Apps started from Finder get no LANG (Terminal.app sets one), and zsh/nvim then fall back to ASCII.
    if std::env::var_os("LANG").is_none() {
        cmd.env("LANG", "en_US.UTF-8");
    }

    let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let mut pty_writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let (writer, to_write) = channel::<Vec<u8>>();
    std::thread::spawn(move || {
        for data in to_write {
            if pty_writer.write_all(&data).is_err() {
                break;
            }
        }
    });

    let out = Arc::new((Mutex::new(Out::default()), Condvar::new()));
    let reader_out = out.clone();
    let reader_window = window.clone();
    std::thread::spawn(move || {
        let window = reader_window;
        let (lock, room) = &*reader_out;
        let mut buf = [0u8; 8192];
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 {
                break;
            }
            let mut out = lock.lock().unwrap();
            out.buf.extend_from_slice(&buf[..n]);
            flush(&window, &mut out);
            drop(room.wait_while(out, |o| o.buf.len() >= OUT_MAX && !o.closed).unwrap());
        }
        // Shell exited: close its window (the app quits after the last one).
        let _ = child.wait();
        let _ = window.close();
    });

    sessions.insert(label.clone(), Pty { writer, master: pair.master, out });

    // dev hook: type a command once the shell is up (see notes/dev.md). Typed immediately, zsh sometimes
    // dropped the Enter while it was still initializing, and the command sat at the prompt.
    if let (Ok(init), "main") = (std::env::var("MATHTERM_INIT"), label.as_str()) {
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(1500));
            if let Some(p) = app.state::<Session>().0.lock().unwrap().get_mut("main") {
                let _ = p.writer.send(format!("{init}\r").into_bytes());
            };
        });
    }
    Ok(())
}

#[tauri::command]
fn write(window: WebviewWindow, session: State<Session>, data: String) {
    if let Some(p) = session.0.lock().unwrap().get(window.label()) {
        let _ = p.writer.send(data.into_bytes());
    }
}

#[tauri::command]
fn resize(window: WebviewWindow, session: State<Session>, cols: u16, rows: u16) {
    if let Some(p) = session.0.lock().unwrap().get(window.label()) {
        let _ = p.master.resize(size(cols, rows));
    }
}

/// Fn-F (Globe-F) and Ctrl-Cmd-F toggle full screen. macOS would map them to the menu's Enter Full Screen, but
/// the web view takes the key first (WebKit doesn't expose Fn to the page, and the page saw Ctrl-Cmd-F as
/// Cmd-F: find), so catch them in AppKit before the web view.
#[cfg(target_os = "macos")]
fn fn_f_fullscreen() {
    use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags as M};
    let handler = block2::RcBlock::new(|ev: std::ptr::NonNull<NSEvent>| -> *mut NSEvent {
        let e = unsafe { ev.as_ref() };
        let flags = e.modifierFlags();
        let mods = flags & (M::Command | M::Control | M::Option | M::Shift);
        let fn_f = ((mods.is_empty() && flags.contains(M::Function)) || mods == M::Command | M::Control)
            && e.charactersIgnoringModifiers().is_some_and(|s| s.to_string().eq_ignore_ascii_case("f"));
        if let (true, Some(mtm)) = (fn_f, objc2::MainThreadMarker::new()) {
            if let Some(w) = e.window(mtm) {
                w.toggleFullScreen(None);
                return std::ptr::null_mut(); // consumed: the shell doesn't get an "f"
            }
        }
        ev.as_ptr()
    });
    let monitor = unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::KeyDown, &handler) };
    std::mem::forget(monitor); // installed for the app's lifetime
}

/// Holding a letter should repeat it, not open the accent picker. App-only (registration domain, not
/// persisted), so `defaults write dev.mathterm ApplePressAndHoldEnabled -bool true` still overrides it.
/// Must run before AppKit/WebKit read the default, i.e. before the app starts.
#[cfg(target_os = "macos")]
fn no_press_and_hold() {
    use objc2_foundation::{NSDictionary, NSNumber, NSString, NSUserDefaults};
    let key = NSString::from_str("ApplePressAndHoldEnabled");
    let no = NSNumber::new_bool(false);
    let d = NSDictionary::from_slices(&[&*key], &[no.as_ref()]);
    unsafe { NSUserDefaults::standardUserDefaults().registerDefaults(&d) };
}

/// Make the web view first responder again when its window becomes key (Cmd-Tab back). wry only does this
/// once, at creation; if something else took first responder since, keys go nowhere and the page never gets
/// the `focus` event that `renderer.js` uses to focus the terminal.
#[cfg(target_os = "macos")]
fn refocus_webview(window: &tauri::Window) {
    let Some(w) = window.app_handle().get_webview_window(window.label()) else { return };
    let _ = w.with_webview(|wv| unsafe {
        use objc2::runtime::AnyObject;
        let view = wv.inner() as *mut AnyObject;
        let win = wv.ns_window() as *mut AnyObject;
        // Hollow cursor after Cmd-Tab, input drawn only after a click: WebKit marks the page hidden while
        // another app covers the window and stops drawing, and sometimes doesn't resume on reactivation.
        // Never treat the window as occluded (private SPI, so checked). The first Focused(true) comes at
        // creation, before anything can cover the window; setting it again is a no-op.
        let sel = objc2::sel!(_setWindowOcclusionDetectionEnabled:);
        let ok: bool = objc2::msg_send![&*view, respondsToSelector: sel];
        if ok {
            let _: () = objc2::msg_send![&*view, _setWindowOcclusionDetectionEnabled: false];
        }
        let fr: *mut AnyObject = objc2::msg_send![&*win, firstResponder];
        // DEBUG(focus), dev builds: report what held first responder to the page's event log. Straight to
        // WebKit: Tauri's eval from inside with_webview deadlocks (window store already locked).
        if cfg!(debug_assertions) {
            let had = if fr.is_null() { "nil".into() } else { (*fr).class().name().to_string_lossy().into_owned() };
            let msg = format!("native-focus fr={had}{}", if fr == view { "" } else { " (refocused)" });
            let js = objc2_foundation::NSString::from_str(&format!("window.__log?.({msg:?})"));
            let _: () = objc2::msg_send![&*view, evaluateJavaScript: &*js, completionHandler: std::ptr::null::<AnyObject>()];
        }
        if fr != view {
            let _: bool = objc2::msg_send![&*win, makeFirstResponder: view];
        }
    });
}

/// Cmd-N: another window with its own shell, cascaded down-right from the one it was opened from. From a
/// full-screen window the new one is full screen too (its own space), instead of a small window back on the desktop.
#[tauri::command]
fn new_window(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    static NEXT: AtomicUsize = AtomicUsize::new(1);
    let label = format!("w{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let pos = window.outer_position().map_err(|e| e.to_string())?.to_logical::<f64>(scale);
    let fullscreen = window.is_fullscreen().unwrap_or(false);
    open_window(&app, &label, Some((pos.x + 24.0, pos.y + 24.0)), fullscreen).map_err(|e| e.to_string())?;
    Ok(())
}

/// Command line of the pty's foreground process (e.g. "nvim hw7.tex"), for auto-detect's ignore list.
/// Asked by the frontend after output; `ps` only runs when the foreground process changes.
#[derive(Default)]
struct Foreground(Mutex<HashMap<String, (i32, String)>>); // window label -> (pid, args)

// async: off the main thread (sync commands run there, and this spawns tmux and ps).
#[tauri::command(async)]
fn foreground(window: WebviewWindow, session: State<Session>, cache: State<Foreground>) -> String {
    let (pid, tty) = match session.0.lock().unwrap().get(window.label()) {
        Some(p) => (p.master.process_group_leader(), p.master.tty_name()),
        None => (None, None),
    };
    let Some(pid) = pid else {
        return String::new();
    };
    let args = {
        let mut cache = cache.0.lock().unwrap();
        let c = cache.entry(window.label().to_string()).or_default();
        if c.0 != pid {
            *c = (pid, run("ps", &["-ww", "-o", "args=", "-p", &pid.to_string()]).unwrap_or_default());
        }
        c.1.clone()
    };
    // A tmux client: report what runs in its active pane instead (`tmux attach` names no file).
    // ponytail: two subprocesses per poll while tmux is in front; default socket only (not `-L` / `-S`).
    let is_tmux = args.split_whitespace().next().is_some_and(|a| a.rsplit('/').next() == Some("tmux"));
    if let (true, Some(tty)) = (is_tmux, tty) {
        if let Some(pane) = tmux_pane_args(&tty.to_string_lossy()) {
            return pane;
        }
    }
    args
}

/// Trimmed stdout of a command, or None if it couldn't run or failed.
fn run(cmd: &str, args: &[&str]) -> Option<String> {
    let o = std::process::Command::new(cmd).args(args).output().ok()?;
    o.status.success().then(|| String::from_utf8_lossy(&o.stdout).trim().to_string())
}

/// Command line of the foreground process in the active pane of the tmux client on `client_tty`.
fn tmux_pane_args(client_tty: &str) -> Option<String> {
    // Launched from the Dock, PATH is only /usr/bin:/bin:..., so try Homebrew's locations too.
    let fmt = ["list-clients", "-F", "#{client_tty} #{pane_tty}"];
    let clients = ["tmux", "/opt/homebrew/bin/tmux", "/usr/local/bin/tmux"].iter().find_map(|t| run(t, &fmt))?;
    let pane = clients.lines().find_map(|l| l.strip_prefix(client_tty)?.strip_prefix(' '))?;
    // the pane's foreground process group: its processes have pgid == the tty's tpgid
    let ps = run("ps", &["-ww", "-o", "pgid=,tpgid=,args=", "-t", pane.trim_start_matches("/dev/")])?;
    ps.lines().find_map(|l| {
        let mut f = l.split_whitespace();
        let (pgid, tpgid) = (f.next()?, f.next()?);
        (pgid == tpgid).then(|| f.collect::<Vec<_>>().join(" "))
    })
}

/// Contents of ~/.config/mathterm/config.json (or $MATHTERM_CONFIG), or "" if there isn't one.
/// The frontend parses it, so a broken file shows an error in the window instead of failing here.
#[tauri::command]
fn config() -> String {
    let path = std::env::var("MATHTERM_CONFIG")
        .or_else(|_| std::env::var("HOME").map(|h| format!("{h}/.config/mathterm/config.json")));
    path.ok().and_then(|p| std::fs::read_to_string(p).ok()).unwrap_or_default()
}

/// Open an OSC 8 link in the default handler (`open`, `xdg-open` on Linux). Links come from arbitrary program
/// output (`cat`-ing a file is enough), so only web and mail URLs are allowed. The prefix check also rules out
/// option injection, and the URL is an argument, not shell text.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !["https://", "http://", "mailto:"].iter().any(|p| url.starts_with(p)) {
        return Err(format!("refusing to open {url}"));
    }
    let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    std::thread::spawn(move || std::process::Command::new(opener).arg(url).status());
    Ok(())
}

/// Clipboard write: OSC 52 (ui/clipboard.js) and Ctrl-Shift-C on Linux. Async: off the main thread, since
/// a clipboard call can wait on another process (X11/Wayland selection owners).
#[tauri::command(async)]
fn copy(app: AppHandle, text: String) -> Result<(), String> {
    app.clipboard().write_text(text).map_err(|e| e.to_string())
}

/// Clipboard text, for Ctrl-Shift-V on Linux (macOS pastes through the Edit menu).
#[tauri::command(async)]
fn paste(app: AppHandle) -> Result<String, String> {
    app.clipboard().read_text().map_err(|e| e.to_string())
}

/// PDF pane (ui/pdf.js): `bin/mathterm-pdf` registers its file as `<dir>/<id>` holding the absolute path.
/// The id comes from screen text, which any program can print, so it only names a registration: text can
/// never name a file directly. Only existing regular `.pdf` files are served.
fn registered(dir: &std::path::Path, id: &str) -> Result<std::path::PathBuf, String> {
    if id.len() != 16 || !id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return Err(format!("bad pdf id {id:?}"));
    }
    let text = std::fs::read_to_string(dir.join(id)).map_err(|_| format!("pdf {id} not registered"))?;
    let path = std::path::PathBuf::from(text.trim_end_matches('\n'));
    let is_pdf = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"));
    if !path.is_absolute() || !is_pdf || !path.is_file() {
        return Err(format!("not a pdf file: {}", path.display()));
    }
    Ok(path)
}

fn pdf_dir() -> std::path::PathBuf {
    std::path::PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(".cache/mathterm/pdf")
}

/// Bytes of a registered PDF, as an ArrayBuffer on the JS side.
#[tauri::command]
fn pdf_read(id: String) -> Result<tauri::ipc::Response, String> {
    let path = registered(&pdf_dir(), &id)?;
    std::fs::read(path).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// Modification time (ms since the epoch) of a registered PDF; polled to reload it.
#[tauri::command]
fn pdf_mtime(id: String) -> Result<u64, String> {
    mtime_ms(&registered(&pdf_dir(), &id)?)
}

fn mtime_ms(path: &std::path::Path) -> Result<u64, String> {
    let m = std::fs::metadata(path).and_then(|m| m.modified()).map_err(|e| e.to_string())?;
    Ok(m.duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis() as u64)
}

/// Replace a registered PDF's contents atomically (temp file + rename), keeping its permissions. A symlink
/// registration is resolved first, so the link survives and the real file is replaced. Returns the real path.
fn write_registered(dir: &std::path::Path, id: &str, data: &[u8]) -> Result<std::path::PathBuf, String> {
    let target = std::fs::canonicalize(registered(dir, id)?).map_err(|e| e.to_string())?;
    let mut name = std::ffi::OsString::from(".");
    name.push(target.file_name().ok_or("no file name")?);
    name.push(".mathterm-tmp");
    let tmp = target.with_file_name(name);
    let result = std::fs::write(&tmp, data)
        .and_then(|_| std::fs::set_permissions(&tmp, std::fs::metadata(&target)?.permissions()))
        .and_then(|_| std::fs::rename(&tmp, &target));
    if let Err(e) = result {
        let _ = std::fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    Ok(target)
}

/// Save filled-in form data: raw PDF bytes as the body, registration id in the `x-pdf-id` header.
/// Returns the new mtime (ms) so the pane can tell its own write from an external change.
#[tauri::command]
fn pdf_write(request: tauri::ipc::Request) -> Result<u64, String> {
    let id = request.headers().get("x-pdf-id").and_then(|v| v.to_str().ok()).ok_or("missing x-pdf-id")?;
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else { return Err("expected raw bytes".into()) };
    mtime_ms(&write_registered(&pdf_dir(), id, data)?)
}

/// Debug build (`tauri dev`)? Gates dev-only frontend features like the debug capture.
#[tauri::command]
fn dev() -> bool {
    cfg!(debug_assertions)
}

/// Debug capture from the frontend (Cmd-Shift-D) to ~/mathterm-debug-<unix time>.jsonl. Returns the path.
/// Dev builds only.
#[tauri::command]
fn save_debug(text: String) -> Result<String, String> {
    if !cfg!(debug_assertions) {
        return Err("debug capture is only in dev builds".into());
    }
    let home = std::env::var("HOME").map_err(|e| e.to_string())?;
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_secs();
    let path = format!("{home}/mathterm-debug-{secs}.jsonl");
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(path)
}

/// dev hook: screenshot just this window to $MATHTERM_SHOT after a few seconds, then quit.
/// The window is parked off-screen and the app never activates, so it doesn't interrupt whoever is using
/// the machine. That works because background throttling is disabled (tauri.conf.json): WebKit keeps
/// painting the window even though nothing on screen shows it. macOS only (screencapture, AppKit).
#[cfg(target_os = "macos")]
fn shot_after_delay(app: &mut tauri::App, path: String) {
    app.set_activation_policy(tauri::ActivationPolicy::Accessory); // no Dock icon, no focus steal
    let app = app.handle().clone();
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_position(tauri::LogicalPosition::new(-20000.0, 0.0));
    }
    std::thread::spawn(move || {
        // A failed earlier run's shell can outlive the app, finish its INIT and leave a stale `.ready`,
        // which would make this run shoot at once. INIT is only typed 1.5s in, so clearing it here is safe.
        let _ = std::fs::remove_file(format!("{path}.ready"));
        if let Some(w) = app.get_webview_window("main") {
            // MATHTERM_SHOT_SIZE=WxH resizes 2s in. Print before that to test reflow, or `sleep 3` in
            // MATHTERM_INIT to print at the new size.
            std::thread::sleep(std::time::Duration::from_secs(2));
            let size = std::env::var("MATHTERM_SHOT_SIZE").ok();
            if let Some((sw, sh)) = size.as_deref().and_then(|s| s.split_once('x')) {
                if let (Ok(sw), Ok(sh)) = (sw.parse::<f64>(), sh.parse::<f64>()) {
                    let _ = w.set_size(tauri::LogicalSize::new(sw, sh));
                }
            }
            // Wait for the INIT command to signal it's done (`touch $MATHTERM_SHOT.ready`; the shell inherits
            // the variable), then give the frame time to paint. Without a signal, shoot after ~20s.
            let ready = format!("{path}.ready");
            let signaled = (0..40).any(|_| {
                std::thread::sleep(std::time::Duration::from_millis(500));
                std::path::Path::new(&ready).exists()
            });
            std::thread::sleep(std::time::Duration::from_secs(if signaled { 1 } else { 0 }));
            let _ = std::fs::remove_file(&ready);
            // capture by window id (-l): works off-screen and never includes other windows
            let ns = w.ns_window().unwrap() as *const objc2::runtime::AnyObject;
            let id: isize = unsafe { objc2::msg_send![&*ns, windowNumber] };
            let _ = std::process::Command::new("screencapture")
                .args(["-x", "-o", "-l", &id.to_string(), &path])
                .status();
        }
        app.exit(0);
    });
}

fn main() {
    #[cfg(target_os = "macos")]
    no_press_and_hold();
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            fn_f_fullscreen();
            open_window(app.handle(), "main", None, false)?;
            #[cfg(target_os = "macos")]
            if let Ok(path) = std::env::var("MATHTERM_SHOT") {
                shot_after_delay(app, path);
            }
            Ok(())
        })
        .manage(Session::default())
        .manage(Foreground::default())
        // Closing a window drops its pty, which hangs up its shell.
        .on_window_event(|window, event| {
            #[cfg(target_os = "macos")]
            if let tauri::WindowEvent::Focused(true) = event {
                refocus_webview(window);
            }
            if let tauri::WindowEvent::Destroyed = event {
                if let Some(p) = window.state::<Session>().0.lock().unwrap().remove(window.label()) {
                    p.out.0.lock().unwrap().closed = true; // a reader waiting for room would never wake
                    p.out.1.notify_one();
                }
                window.state::<Foreground>().0.lock().unwrap().remove(window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![start, ack, write, resize, open_url, config, foreground, new_window, dev, save_debug, copy, paste, pdf_read, pdf_mtime, pdf_write])
        .run(tauri::generate_context!())
        .expect("error while running mathterm");
}

#[cfg(test)]
mod tests {
    use super::{registered, write_registered};
    use std::fs;
    use std::os::unix::fs::{symlink, PermissionsExt};

    fn setup(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("mathterm-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("reg")).unwrap();
        d
    }
    const ID: &str = "0123456789abcdef";

    #[test]
    fn registered_accepts_existing_pdf() {
        let d = setup("ok");
        let pdf = d.join("x.PDF");
        fs::write(&pdf, b"%PDF").unwrap();
        fs::write(d.join("reg").join(ID), format!("{}\n", pdf.display())).unwrap();
        assert_eq!(registered(&d.join("reg"), ID).unwrap(), pdf);
    }

    #[test]
    fn registered_rejects_bad_ids_and_targets() {
        let d = setup("bad");
        let reg = d.join("reg");
        assert!(registered(&reg, "../etc").is_err());
        assert!(registered(&reg, "0123").is_err());
        assert!(registered(&reg, "0123456789ABCDEF").is_err());
        assert!(registered(&reg, ID).is_err()); // not registered
        let txt = d.join("a.txt");
        fs::write(&txt, b"x").unwrap();
        fs::create_dir_all(d.join("d.pdf")).unwrap();
        for target in [txt.display().to_string(), d.join("missing.pdf").display().to_string(),
                       "rel.pdf".into(), d.join("d.pdf").display().to_string()] {
            fs::write(reg.join(ID), format!("{target}\n")).unwrap();
            assert!(registered(&reg, ID).is_err(), "{target}");
        }
    }

    #[test]
    fn write_registered_replaces_file() {
        let d = setup("wr");
        let pdf = d.join("x.pdf");
        fs::write(&pdf, b"%PDF old").unwrap();
        fs::set_permissions(&pdf, fs::Permissions::from_mode(0o640)).unwrap();
        fs::write(d.join("reg").join(ID), format!("{}\n", pdf.display())).unwrap();
        let path = write_registered(&d.join("reg"), ID, b"%PDF new").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"%PDF new");
        assert_eq!(fs::read(&pdf).unwrap(), b"%PDF new");
        assert_eq!(fs::metadata(&pdf).unwrap().permissions().mode() & 0o777, 0o640);
        let mut names: Vec<_> = fs::read_dir(&d).unwrap().map(|e| e.unwrap().file_name()).collect();
        names.sort();
        assert_eq!(names, ["reg", "x.pdf"]);
    }

    #[test]
    fn write_registered_follows_symlink() {
        let d = setup("wl");
        fs::write(d.join("real.pdf"), b"%PDF old").unwrap();
        symlink(d.join("real.pdf"), d.join("link.pdf")).unwrap();
        fs::write(d.join("reg").join(ID), format!("{}\n", d.join("link.pdf").display())).unwrap();
        write_registered(&d.join("reg"), ID, b"%PDF new").unwrap();
        assert!(fs::symlink_metadata(d.join("link.pdf")).unwrap().file_type().is_symlink());
        assert_eq!(fs::read(d.join("real.pdf")).unwrap(), b"%PDF new");
    }

    #[test]
    fn write_registered_rejects_unregistered() {
        let d = setup("wu");
        assert!(write_registered(&d.join("reg"), "../etc", b"x").is_err());
        assert!(write_registered(&d.join("reg"), ID, b"x").is_err());
        assert_eq!(fs::read_dir(&d).unwrap().count(), 1); // only reg/
        assert_eq!(fs::read_dir(d.join("reg")).unwrap().count(), 0);
    }
}
