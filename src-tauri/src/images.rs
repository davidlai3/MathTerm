//! Images (ui/images.js): files registered under a short id, which is all that screen text can name.
use crate::{run, tmux, Session};
use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::Read;
use std::os::unix::fs::{FileTypeExt, MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, SystemTime};
use tauri::{ipc::Response, State, WebviewWindow};

const EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "gif", "webp", "svg"];
const MAX_BYTES: u64 = 50 * 1024 * 1024;

/// `bin/mathterm-img` registers here too: `<dir>/<id>` holds an absolute path and a newline.
pub fn dir() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(".cache/mathterm/img")
}

/// Whether `path` is an image we'd show: an absolute path to a regular file, by extension, not too large.
fn readable(path: &Path) -> Result<(), String> {
    let known = path.extension().is_some_and(|e| EXTENSIONS.iter().any(|k| e.eq_ignore_ascii_case(k)));
    if !path.is_absolute() || !known {
        return Err(format!("not an image: {}", path.display()));
    }
    let meta = std::fs::metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if !meta.is_file() {
        return Err(format!("not a file: {}", path.display()));
    }
    if meta.len() > MAX_BYTES {
        return Err(format!("larger than 50 MB: {}", path.display()));
    }
    Ok(())
}

/// The image registered as `id`. The id comes from screen text, which any program can print.
fn resolve(dir: &Path, id: &str) -> Result<PathBuf, String> {
    if id.len() != 8 || !id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return Err(format!("bad image id {id:?}"));
    }
    let text = std::fs::read_to_string(dir.join(id)).map_err(|_| format!("image {id} not registered"))?;
    let path = PathBuf::from(text.strip_suffix('\n').unwrap_or(&text));
    readable(&path)?;
    Ok(path)
}

/// Registers an image and returns its id, which depends only on the path: registering again keeps it fresh for `prune`.
fn register(dir: &Path, path: &Path) -> Result<String, String> {
    readable(path)?;
    let text = format!("{}\n", path.to_str().ok_or("the path isn't UTF-8")?);
    let mut hasher = DefaultHasher::new();
    path.hash(&mut hasher);
    let id = format!("{:08x}", hasher.finish() as u32);
    let write = || {
        if !dir.is_dir() {
            std::fs::create_dir_all(dir)?;
            std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?; // what you look at is private
        }
        let file = dir.join(&id);
        // not rewritten when it's the same: a read at that moment would find it empty
        if std::fs::read_to_string(&file).is_ok_and(|old| old == text) {
            return std::fs::File::options().write(true).open(&file)?.set_modified(SystemTime::now());
        }
        std::fs::write(&file, &text)
    };
    write().map_err(|e: std::io::Error| e.to_string())?;
    Ok(id)
}

/// Forgets registrations older than `max_age`; images that old in the scrollback go blank.
pub fn prune(dir: &Path, max_age: Duration) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let modified = entry.metadata().and_then(|m| m.modified());
        if modified.is_ok_and(|t| t.elapsed().is_ok_and(|age| age > max_age)) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

#[tauri::command(async)]
pub fn image_register(path: String) -> Result<String, String> {
    register(&dir(), Path::new(&path))
}

/// Bytes of a registered image, as an ArrayBuffer on the JS side.
#[tauri::command(async)]
pub fn image_read(id: String) -> Result<Response, String> {
    std::fs::read(resolve(&dir(), &id)?).map(Response::new).map_err(|e| e.to_string())
}

/// Modification time (ms since the epoch) of a registered image; polled to reload it.
#[tauri::command(async)]
pub fn image_mtime(id: String) -> Result<u64, String> {
    crate::mtime_ms(&resolve(&dir(), &id)?)
}

// ---- nvim ----
// Every nvim listens on a socket, `nvim.<pid>.0` in its run directory (or `<NVIM_APPNAME>.<pid>.0`). ui/nvim-images.lua is run in each nvim shown in the
// window, through `nvim --server <socket> --remote-expr`: nothing to install or set up in nvim or tmux.

/// Whether a file (a link itself, not where it leads) belongs to this user.
fn ours(path: &Path) -> bool {
    extern "C" {
        fn getuid() -> u32;
    }
    // SAFETY: takes nothing and can't fail.
    std::fs::symlink_metadata(path).is_ok_and(|m| m.uid() == unsafe { getuid() })
}

/// (pid, socket) of every nvim of this user: `<dir>/nvim.<pid>.0` ($XDG_RUNTIME_DIR), or `<dir>/nvim.<user>/<random>/...`.
/// Everything below `dir` has to be ours: the server at the other end can run commands in the nvim we connect with, and in
/// /tmp anyone can put a socket with the right name.
fn nvim_sockets(run_dirs: &[PathBuf]) -> Vec<(u32, PathBuf)> {
    fn entries(dir: &Path) -> impl Iterator<Item = (String, PathBuf)> {
        let list = std::fs::read_dir(dir).into_iter().flatten().flatten();
        list.map(|e| (e.file_name().to_string_lossy().into_owned(), e.path()))
    }
    let mut found = Vec::new();
    for dir in run_dirs {
        let nested = entries(dir)
            .filter(|(name, d)| name.starts_with("nvim.") && ours(d))
            .flat_map(|(_, d)| entries(&d))
            .map(|(_, d)| d)
            .filter(|d| ours(d));
        for d in std::iter::once(dir.clone()).chain(nested) {
            for (name, path) in entries(&d) {
                let pid = name.strip_suffix(".0").and_then(|n| n.rsplit_once('.')).and_then(|(_, pid)| pid.parse().ok());
                let is_socket = || std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_socket());
                if let (Some(pid), true) = (pid, is_socket() && ours(&path)) {
                    found.push((pid, path));
                }
            }
        }
    }
    found.sort();
    found.dedup();
    found
}

/// `root` and every process below it, from (pid, parent) pairs.
fn descendants(table: &[(u32, u32)], root: u32) -> Vec<u32> {
    let mut found = vec![root];
    let mut at = 0;
    while at < found.len() {
        for (pid, parent) in table {
            if *parent == found[at] && !found.contains(pid) {
                found.push(*pid);
            }
        }
        at += 1;
    }
    found
}

/// (pid, parent) of every process.
fn process_table() -> Vec<(u32, u32)> {
    let ps = run("ps", &["-axo", "pid=,ppid="]).unwrap_or_default();
    let pair = |l: &str| {
        let mut f = l.split_whitespace().map(|n| n.parse().ok());
        Some((f.next()??, f.next()??))
    };
    ps.lines().filter_map(pair).collect()
}

/// The tmux session that a client among `pids` shows.
/// ponytail: tmux's default server only (not `-L` / `-S`), like `foreground`.
fn tmux_session(pids: &[u32]) -> Option<String> {
    let clients = tmux(&["list-clients", "-F", "#{client_pid} #{session_id}"])?;
    clients.lines().find_map(|l| {
        let (pid, session) = l.split_once(' ')?;
        pids.contains(&pid.parse().ok()?).then(|| session.to_string())
    })
}

/// The shells in every window of that session. Hidden windows too: an nvim there would drop its rows, and show the note
/// jumping when you switch back.
fn tmux_shells(pids: &[u32]) -> Vec<u32> {
    let panes = tmux_session(pids).and_then(|s| tmux(&["list-panes", "-s", "-t", &s, "-F", "#{pane_pid}"]));
    panes.unwrap_or_default().lines().filter_map(|l| l.parse().ok()).collect()
}

/// A file of a process: `cwd`, its current folder, or `txt`, the program it runs.
fn process_file(pid: u32, which: &str) -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        // `env`: launched from Finder there's no LANG, and lsof then writes \xc3\xa9 for an é
        let files = run("env", &["LC_ALL=en_US.UTF-8", "lsof", "-a", "-p", &pid.to_string(), "-d", which, "-Fn"])?;
        files.lines().find_map(|l| l.strip_prefix('n')).map(PathBuf::from) // of `txt`, the first is the program
    } else {
        std::fs::read_link(format!("/proc/{pid}/{}", if which == "txt" { "exe" } else { which })).ok()
    }
}

/// The nvim behind a socket. The one on PATH may be another, or none: launched from the Dock, PATH is minimal.
/// A killed nvim leaves its socket, and its pid can be some other program's by now: that one is never run.
fn nvim_program(pid: u32, socket: &Path) -> Option<PathBuf> {
    static KNOWN: Mutex<Option<HashMap<PathBuf, PathBuf>>> = Mutex::new(None);
    if let Some(exe) = KNOWN.lock().unwrap().get_or_insert_default().get(socket) {
        return Some(exe.clone());
    }
    let exe = process_file(pid, "txt").filter(|exe| exe.file_name().is_some_and(|n| n.to_string_lossy().contains("nvim")))?;
    KNOWN.lock().unwrap().get_or_insert_default().insert(socket.to_path_buf(), exe.clone());
    Some(exe)
}

/// Runs nvim-images.lua in the nvim listening on `socket`; its answer, or None if it gave none within a second. (At a
/// "Press ENTER" prompt nvim doesn't answer, and drops the call once we're gone.)
fn call_nvim(exe: &Path, socket: &Path, args: &str) -> Option<String> {
    let quote = |s: &str| format!("'{}'", s.replace('\'', "''"));
    let script = include_str!("../../ui/nvim-images.lua");
    let expr = format!("luaeval('assert(load(_A[1]))(vim.json.decode(_A[2]))', [{}, {}])", quote(script), quote(args));
    let mut child = Command::new(exe)
        .arg("--server")
        .arg(socket)
        .args(["--remote-expr", &expr])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let (done, answer) = mpsc::channel();
    std::thread::spawn(move || {
        let mut text = String::new();
        let _ = done.send(stdout.read_to_string(&mut text).map(|_| text));
    });
    let answer = answer.recv_timeout(Duration::from_secs(1));
    if answer.is_err() {
        let _ = child.kill();
    }
    let ok = child.wait().is_ok_and(|status| status.success());
    answer.ok()?.ok().filter(|_| ok)
}

/// The answers of all nvims below the processes `roots`, in tmux too.
fn ask_nvims(roots: &[u32], run_dirs: &[PathBuf], args: &str) -> Vec<String> {
    let sockets = nvim_sockets(run_dirs);
    if sockets.is_empty() {
        return Vec::new(); // asked every second: without an nvim there's no need for ps
    }
    let table = process_table();
    let below = |roots: &[u32]| roots.iter().flat_map(|r| descendants(&table, *r)).collect::<Vec<_>>();
    let mut shown = below(roots);
    shown.extend(below(&tmux_shells(&shown)));
    std::thread::scope(|scope| {
        let calls: Vec<_> = sockets
            .iter()
            .filter(|(pid, _)| shown.contains(pid))
            .map(|(pid, socket)| scope.spawn(move || call_nvim(&nvim_program(*pid, socket)?, socket, args)))
            .collect();
        calls.into_iter().filter_map(|c| c.join().ok().flatten()).collect()
    })
}

/// Runs nvim-images.lua in every nvim of this window. `args` and the answers are JSON, passed through as they are.
#[tauri::command(async)]
pub fn nvim_images(window: WebviewWindow, session: State<Session>, args: String) -> Vec<String> {
    let shell = session.0.lock().unwrap().get(window.label()).and_then(|p| p.pid);
    let Some(shell) = shell else {
        return Vec::new();
    };
    let env = ["XDG_RUNTIME_DIR", "TMPDIR"].iter().filter_map(std::env::var_os).map(PathBuf::from);
    let mut run_dirs: Vec<PathBuf> = env.chain([PathBuf::from("/tmp")]).collect();
    run_dirs.dedup();
    ask_nvims(&[shell], &run_dirs, &args)
}

// ---- preview ----
// `![alt](path)` in any program's output, opened with a click: relative to the folder of the pane it's in.

/// What `pane_at` reads. The number of status lines above the panes, whether one is zoomed, then the pane.
const PANES: &str = "#{?#{==:#{status-position},top},#{?#{==:#{status},on},1,#{?#{==:#{status},off},0,#{status}}},0} \
    #{window_zoomed_flag} #{pane_active} #{pane_left} #{pane_top} #{pane_width} #{pane_height} #{pane_current_path}";

/// The folder of the tmux pane at a cell of the window.
fn pane_at(list: &str, col: u16, row: u16) -> Option<PathBuf> {
    list.lines().find_map(|l| {
        let f: Vec<&str> = l.splitn(8, ' ').collect();
        let n: Vec<u16> = f.get(..7)?.iter().map(|n| n.parse().ok()).collect::<Option<_>>()?;
        let [above, zoomed, active, left, top, width, height] = n[..] else { return None };
        let top = top + above;
        let inside = (left..left + width).contains(&col) && (top..top + height).contains(&row);
        (inside && (zoomed == 0 || active == 1)).then(|| PathBuf::from(f[7]))
    })
}

/// The file a link names: `%20` and the like only count when there's no file by the name as written.
fn preview_path(path: &str, from: &Path, home: &Path) -> PathBuf {
    let absolute = |p: &str| match p.strip_prefix("~/") {
        Some(rest) => home.join(rest),
        None => from.join(p),
    };
    let as_written = absolute(path);
    if as_written.exists() {
        return as_written;
    }
    let (bytes, mut decoded, mut i) = (path.as_bytes(), Vec::new(), 0);
    while i < bytes.len() {
        let hex = bytes.get(i + 1..i + 3).filter(|h| bytes[i] == b'%' && h.iter().all(u8::is_ascii_hexdigit));
        match hex.and_then(|h| u8::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok()) {
            Some(b) => { decoded.push(b); i += 3; }
            None => { decoded.push(bytes[i]); i += 1; }
        }
    }
    String::from_utf8(decoded).map_or(as_written, |p| absolute(&p))
}

/// Bytes of the image a link at cell (`col`, `row`) names.
#[tauri::command(async)]
pub fn image_open(window: WebviewWindow, session: State<Session>, path: String, col: u16, row: u16) -> Result<Response, String> {
    let (shell, front) = match session.0.lock().unwrap().get(window.label()) {
        Some(p) => (p.pid, p.master.process_group_leader()),
        None => (None, None),
    };
    let tmux_session = shell.and_then(|pid| tmux_session(&descendants(&process_table(), pid)));
    let from = match tmux_session {
        Some(s) => tmux(&["list-panes", "-t", &s, "-F", PANES]).and_then(|list| pane_at(&list, col, row)),
        None => front.and_then(|pid| process_file(pid as u32, "cwd")),
    };
    let home = PathBuf::from(std::env::var("HOME").unwrap_or_default());
    let file = preview_path(&path, &from.unwrap_or_else(|| home.clone()), &home);
    readable(&file)?;
    std::fs::read(file).map(Response::new).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn setup(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("mathterm-images-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }
    const ID: &str = "0123abcd";

    #[test]
    fn register_then_resolve() {
        let d = setup("ok");
        let (reg, img) = (d.join("reg"), d.join("my é plot.png"));
        fs::write(&img, b"x").unwrap();
        let id = register(&reg, &img).unwrap();
        assert_eq!(id.len(), 8);
        assert_eq!(resolve(&reg, &id).unwrap(), img);
        assert_eq!(register(&reg, &img).unwrap(), id);
        assert_eq!(fs::read_dir(&reg).unwrap().count(), 1);
        assert_eq!(fs::metadata(&reg).unwrap().permissions().mode() & 0o777, 0o700);
    }

    #[test]
    fn accepts_extensions() {
        let d = setup("ext");
        for name in ["a.PNG", "a.jpeg", "a.jpg", "a.gif", "a.webp", "a.svg"] {
            fs::write(d.join(name), b"x").unwrap();
            assert_eq!(readable(&d.join(name)), Ok(()), "{name}");
        }
    }

    #[test]
    fn rejects_bad_ids_and_targets() {
        let d = setup("bad");
        fs::write(d.join("a.png"), b"x").unwrap();
        fs::write(d.join("a.txt"), b"x").unwrap();
        fs::create_dir_all(d.join("d.png")).unwrap();
        let big = fs::File::create(d.join("big.png")).unwrap();
        big.set_len(50 * 1024 * 1024 + 1).unwrap(); // sparse
        // these name a real registration, so only the id itself can be what's refused
        for id in ["../etc", "0123", "ABCDEF01"] {
            if !id.contains('/') {
                fs::write(d.join(id), format!("{}\n", d.join("a.png").display())).unwrap();
            }
            assert!(resolve(&d, id).is_err(), "{id}");
        }
        assert!(resolve(&d, ID).is_err()); // not registered
        for target in ["a.txt", "missing.png", "d.png", "big.png"] {
            fs::write(d.join(ID), format!("{}\n", d.join(target).display())).unwrap();
            assert!(resolve(&d, ID).is_err(), "{target}");
            assert!(register(&d.join("reg"), &d.join(target)).is_err(), "{target}");
        }
        fs::write(d.join(ID), "a.png\n").unwrap();
        assert!(resolve(&d, ID).is_err(), "relative");
    }

    #[test]
    fn prune_removes_old() {
        let d = setup("prune");
        let day = Duration::from_secs(24 * 3600);
        fs::write(d.join("0000000a"), b"/a.png\n").unwrap();
        fs::write(d.join("0000000b"), b"/b.png\n").unwrap();
        let old = fs::File::options().write(true).open(d.join("0000000a")).unwrap();
        old.set_modified(SystemTime::now() - day * 31).unwrap();
        prune(&d, day * 30);
        assert!(!d.join("0000000a").exists());
        assert!(d.join("0000000b").exists());
    }

    #[test]
    fn the_pane_under_a_link() {
        // status lines on top, zoomed, active, left, top, width, height, folder
        let split = "0 0 1 0 0 40 24 /left dir\n0 0 0 41 0 39 11 /top\n0 0 0 41 12 39 12 /bottom\n";
        assert_eq!(pane_at(split, 0, 0), Some("/left dir".into()));
        assert_eq!(pane_at(split, 41, 10), Some("/top".into()));
        assert_eq!(pane_at(split, 79, 12), Some("/bottom".into()));
        assert_eq!(pane_at(split, 40, 3), None); // the border
        assert_eq!(pane_at(split, 0, 24), None); // the status line
        // the status line on top moves everything down by one
        let top = "1 0 0 0 0 80 11 /upper\n1 0 1 0 12 80 11 /lower\n";
        assert_eq!(pane_at(top, 0, 0), None);
        assert_eq!(pane_at(top, 0, 11), Some("/upper".into()));
        assert_eq!(pane_at(top, 0, 13), Some("/lower".into()));
        // a zoomed pane covers the others, which still have their places
        let zoomed = "0 1 0 0 0 40 24 /hidden\n0 1 1 0 0 80 24 /zoomed\n";
        assert_eq!(pane_at(zoomed, 5, 5), Some("/zoomed".into()));
        assert_eq!(pane_at("", 0, 0), None);
    }

    #[test]
    fn preview_paths() {
        let (at, home) = (Path::new("/work"), Path::new("/home/me"));
        assert_eq!(preview_path("a.png", at, home), Path::new("/work/a.png"));
        assert_eq!(preview_path("~/a.png", at, home), Path::new("/home/me/a.png"));
        assert_eq!(preview_path("/x/a.png", at, home), Path::new("/x/a.png"));
        // %20 only where there's no file by the name as written
        let d = setup("escapes");
        fs::write(d.join("a%20b.png"), b"x").unwrap();
        assert_eq!(preview_path("a%20b.png", &d, home), d.join("a%20b.png"));
        assert_eq!(preview_path("c%20%C3%A9.png", &d, home), d.join("c é.png"));
        assert_eq!(preview_path("100%.png", &d, home), d.join("100%.png"));
    }

    #[test]
    fn the_folder_of_a_process() {
        let here = fs::canonicalize(std::env::current_dir().unwrap()).unwrap();
        assert_eq!(process_file(std::process::id(), "cwd"), Some(here));
    }

    #[test]
    fn a_folder_with_an_accent() {
        let d = fs::canonicalize(setup("accent")).unwrap().join("été");
        fs::create_dir_all(&d).unwrap();
        let mut child = Command::new("sleep").arg("5").current_dir(&d).spawn().unwrap();
        let found = process_file(child.id(), "cwd");
        let _ = child.kill();
        let _ = child.wait();
        assert_eq!(found, Some(d));
    }

    #[test]
    fn descendants_of_the_shell() {
        let table = [(1, 0), (10, 1), (11, 10), (12, 11), (20, 1), (21, 20)];
        let mut found = descendants(&table, 10);
        found.sort();
        assert_eq!(found, [10, 11, 12]);
        assert_eq!(descendants(&table, 99), [99]);
        // ps isn't a snapshot: a reused pid can make a loop
        assert_eq!(descendants(&[(10, 12), (12, 10)], 10).len(), 2);
    }

    #[test]
    fn nvim_sockets_are_found_in_both_layouts() {
        use std::os::unix::{fs::symlink, net::UnixListener};
        let d = std::env::temp_dir().join(format!("mtsock{}", std::process::id())); // short: socket paths are limited
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("tmp/nvim.me/Ab12")).unwrap();
        fs::create_dir_all(d.join("run")).unwrap();
        let (a, b) = (d.join("tmp/nvim.me/Ab12/nvim.123.0"), d.join("run/nvim.45.0"));
        let _open = (UnixListener::bind(&a).unwrap(), UnixListener::bind(&b).unwrap());
        let named = d.join("tmp/nvim.me/Ab12/lazyvim.77.0"); // NVIM_APPNAME=lazyvim
        let _named = UnixListener::bind(&named).unwrap();
        fs::write(d.join("run/nvim.67.0"), b"not a socket").unwrap();
        symlink(&a, d.join("run/nvim.68.0")).unwrap();
        fs::write(d.join("run/nvim.log"), b"").unwrap();
        let mut found = nvim_sockets(&[d.join("tmp"), d.join("run"), d.join("missing")]);
        found.sort();
        assert_eq!(found, [(45, b), (77, named), (123, a)]);
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn only_our_own_files_are_trusted() {
        let d = setup("mine");
        assert!(ours(&d));
        assert!(!ours(Path::new("/")), "root's");
        std::os::unix::fs::symlink(&d, d.join("link")).unwrap();
        assert!(ours(&d.join("link"))); // our link; whose folder it leads to is asked separately
        assert!(!ours(&d.join("missing")));
    }

    #[test]
    fn a_stale_socket_never_starts_another_program() {
        // the pid of a socket left behind now belongs to this test
        assert_eq!(nvim_program(std::process::id(), Path::new("/stale/nvim.1.0")), None);
    }

    /// A program standing in for nvim: writes its pid to `<dir>/pid`, then runs `then`.
    fn stand_in(name: &str, then: &str) -> (PathBuf, PathBuf) {
        let d = setup(name);
        let exe = d.join("nvim");
        fs::write(&exe, format!("#!/bin/sh\necho $$ > '{}'\n{then}\n", d.join("pid").display())).unwrap();
        fs::set_permissions(&exe, fs::Permissions::from_mode(0o755)).unwrap();
        (d, exe)
    }

    #[test]
    fn an_nvim_that_does_not_answer_is_given_up_on() {
        let (d, exe) = stand_in("hang", "exec sleep 5");
        let start = std::time::Instant::now();
        assert_eq!(call_nvim(&exe, Path::new("/x"), "{}"), None);
        assert!(start.elapsed() < Duration::from_millis(1500), "{:?}", start.elapsed());
        let pid = fs::read_to_string(d.join("pid")).unwrap();
        let alive = std::process::Command::new("kill").args(["-0", pid.trim()]).status().unwrap();
        assert!(!alive.success(), "still running");
    }

    #[test]
    fn a_failed_call_is_no_answer() {
        assert_eq!(call_nvim(&stand_in("fail", "echo oops; exit 1").1, Path::new("/x"), "{}"), None);
        assert_eq!(call_nvim(Path::new("/no/such/nvim"), Path::new("/x"), "{}"), None);
    }

    #[test]
    fn an_answer_longer_than_a_pipe_holds_comes_through() {
        let answer = call_nvim(&stand_in("long", "head -c 200000 /dev/zero | tr '\\0' x").1, Path::new("/x"), "{}");
        assert_eq!(answer.map(|a| a.len()), Some(200_000));
    }

    /// The real thing, where there is an nvim: found below a shell of ours, asked, answers.
    #[test]
    fn a_running_nvim_is_found_and_answers() {
        if std::process::Command::new("nvim").arg("--version").output().is_err() {
            return; // CI has none
        }
        let d = fs::canonicalize(setup("real")).unwrap();
        fs::write(d.join("it's.md"), b"![a](a.png)\n").unwrap();
        // `; true` keeps the shell as nvim's parent. The run directory has to be short, and ours only.
        let run = PathBuf::from(format!("/tmp/mtrun{}", std::process::id()));
        fs::create_dir_all(&run).unwrap();
        let mut shell = std::process::Command::new("sh")
            .args(["-c", "nvim --clean --headless \"it's.md\"; true"])
            .current_dir(&d)
            .env("XDG_RUNTIME_DIR", &run)
            .spawn()
            .unwrap();
        let args = r#"{"owner":"t","cell":[8,20],"known":{}}"#;
        let answers = (0..50).find_map(|_| {
            std::thread::sleep(Duration::from_millis(100));
            Some(ask_nvims(&[shell.id()], &[run.clone()], args)).filter(|a| !a.is_empty())
        });
        let elsewhere = ask_nvims(&[u32::MAX], &[run.clone()], args);
        for (pid, _) in nvim_sockets(&[run.clone()]) {
            let _ = std::process::Command::new("kill").arg(pid.to_string()).status();
        }
        let _ = shell.wait();
        let _ = fs::remove_dir_all(&run);
        let want = format!(r#"{{"paths": ["{}"]}}"#, d.join("a.png").display());
        assert_eq!(answers, Some(vec![want]));
        assert!(elsewhere.is_empty(), "an nvim of another window was asked");
    }
}
