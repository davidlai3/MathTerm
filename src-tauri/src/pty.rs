//! A shell in a pty: its output goes out through a callback with flow control, input comes in through a writer thread.
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::BorrowedFd;
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Condvar, Mutex};

/// Sends one chunk of output to the window; false if it couldn't be (then no ack will come).
type Emit = Arc<dyn Fn(String) -> bool + Send + Sync>;

pub struct Pty {
    /// To the pty's writer thread. A write blocks once the pty's input queue (~1 KB on macOS) is full, until
    /// the program reads it: done on the main thread (sync commands run there), a big paste froze the window.
    writer: Sender<Vec<u8>>,
    pub master: Box<dyn MasterPty + Send>,
    out: Arc<(Mutex<Out>, Condvar)>,
    emit: Emit,
    shell: Box<dyn ChildKiller + Send + Sync>,
    /// The shell's process id.
    pub pid: Option<u32>,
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
    ended: bool,  // nothing has the pty open any more, so there's nothing to hang up
}
const OUT_MAX: usize = 128 * 1024;

/// How much of `buf` can be decoded now: all of it, except a UTF-8 character still missing its last bytes.
fn complete(buf: &[u8]) -> usize {
    let mut at = 0;
    while let Err(e) = std::str::from_utf8(&buf[at..]) {
        at += e.valid_up_to();
        match e.error_len() {
            Some(invalid) => at += invalid, // becomes U+FFFD
            None => return at,
        }
    }
    buf.len()
}

/// Send what's buffered, unless an event is still unacked. A UTF-8 char split across reads stays in `buf`.
fn flush(emit: &Emit, out: &mut Out) {
    let n = complete(&out.buf);
    if out.in_flight || n == 0 {
        return;
    }
    let chunk = String::from_utf8_lossy(&out.buf[..n]).into_owned();
    out.buf.drain(..n);
    out.in_flight = emit(chunk);
}

pub fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }
}

impl Pty {
    /// Runs `cmd` in a new pty. `on_exit` is called once it has exited and its output has been read.
    pub fn spawn(
        cmd: CommandBuilder,
        size: PtySize,
        emit: impl Fn(String) -> bool + Send + Sync + 'static,
        on_exit: impl FnOnce() + Send + 'static,
    ) -> Result<Pty, String> {
        let pair = native_pty_system().openpty(size).map_err(|e| e.to_string())?;
        let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        // Not `take_writer`: when dropped, that one types Enter and Ctrl-D, so closing a window ran whatever
        // was typed at the prompt.
        let fd = pair.master.as_raw_fd().ok_or("the pty has no file descriptor")?;
        // SAFETY: `pair.master` owns the descriptor and outlives this borrow, which only duplicates it.
        let fd = unsafe { BorrowedFd::borrow_raw(fd) }.try_clone_to_owned().map_err(|e| e.to_string())?;
        let mut input = File::from(fd);
        let (writer, to_write) = channel::<Vec<u8>>();
        std::thread::spawn(move || {
            for data in to_write {
                if input.write_all(&data).is_err() {
                    break;
                }
            }
        });

        let (shell, pid) = (child.clone_killer(), child.process_id());
        let emit: Emit = Arc::new(emit);
        let out = Arc::new((Mutex::new(Out::default()), Condvar::new()));
        let (reader_out, reader_emit) = (out.clone(), emit.clone());
        std::thread::spawn(move || {
            let (lock, room) = &*reader_out;
            let mut buf = [0u8; 8192];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                let mut out = lock.lock().unwrap();
                out.buf.extend_from_slice(&buf[..n]);
                flush(&reader_emit, &mut out);
                if room.wait_while(out, |o| o.buf.len() >= OUT_MAX && !o.closed).unwrap().closed {
                    break;
                }
            }
            drop(reader); // the last descriptor once the window is gone: programs still writing get an error
            lock.lock().unwrap().ended = true;
            drop((reader_out, reader_emit));
            let _ = child.wait();
            on_exit();
        });
        Ok(Pty { writer, master: pair.master, out, emit, shell, pid })
    }

    pub fn write(&self, data: impl Into<Vec<u8>>) {
        let _ = self.writer.send(data.into());
    }

    /// The frontend is ready for more: after each `pty` event, and when a reloaded page starts over.
    pub fn acked(&self) {
        let mut out = self.out.0.lock().unwrap();
        out.in_flight = false;
        flush(&self.emit, &mut out);
        self.out.1.notify_one();
    }
}

/// Closing the window. The reader thread's descriptor keeps the pty open while it waits for output, so dropping ours
/// doesn't hang up the shell: send the SIGHUP. An interactive shell passes it on to its jobs and exits.
impl Drop for Pty {
    fn drop(&mut self) {
        let mut out = self.out.0.lock().unwrap();
        out.closed = true; // a reader waiting for room would never wake
        if !out.ended { // else the shell's pid may already belong to another process
            let _ = self.shell.kill(); // only a SIGHUP, despite the name
        }
        self.out.1.notify_one();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::time::{Duration, Instant};

    /// A real interactive shell, acking all its output.
    struct Shell {
        pty: Option<Pty>,
        screen: Arc<Mutex<String>>,
        exited: Arc<Mutex<bool>>,
        dir: PathBuf,
    }

    fn wait_for(what: &str, secs: u64, mut done: impl FnMut() -> bool) {
        let end = Instant::now() + Duration::from_secs(secs);
        while !done() {
            assert!(Instant::now() < end, "timed out: {what}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn shell(name: &str) -> Shell {
        let dir = std::env::temp_dir().join(format!("mathterm-pty-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mut cmd = CommandBuilder::new("/bin/sh");
        cmd.arg("-i");
        cmd.cwd(&dir);
        cmd.env("PS1", "ready> ");
        cmd.env_remove("ENV");
        let screen = Arc::new(Mutex::new(String::new()));
        let exited = Arc::new(Mutex::new(false));
        let (s, e) = (screen.clone(), exited.clone());
        let emit = move |t: String| { s.lock().unwrap().push_str(&t); false }; // false: nothing to wait for
        let pty = Pty::spawn(cmd, size(80, 24), emit, move || *e.lock().unwrap() = true).unwrap();
        let sh = Shell { pty: Some(pty), screen, exited, dir };
        sh.wait_screen("ready> ");
        sh
    }

    impl Shell {
        fn wait_screen(&self, text: &str) {
            wait_for(text, 10, || self.screen.lock().unwrap().contains(text));
        }
        fn write(&self, s: &str) {
            self.pty.as_ref().unwrap().write(s);
        }
        fn close(&mut self) {
            self.pty = None; // what closing a window does
        }
        fn wait_exit(&self) {
            wait_for("the shell's exit", 10, || *self.exited.lock().unwrap());
        }
    }

    #[test]
    fn closing_does_not_run_a_half_typed_command() {
        let mut sh = shell("half");
        sh.write("touch EXECUTED");
        sh.wait_screen("touch EXECUTED");
        sh.close();
        std::thread::sleep(Duration::from_millis(800));
        assert!(!sh.dir.join("EXECUTED").exists());
    }

    #[test]
    fn closing_ends_the_running_program() {
        let mut sh = shell("running");
        sh.write("sh -c 'echo $$ > pid; exec sleep 300'\r");
        let pid = || std::fs::read_to_string(sh.dir.join("pid")).unwrap_or_default().trim().to_string();
        wait_for("the pid", 10, || !pid().is_empty());
        let pid = pid();
        let alive = || {
            let ps = std::process::Command::new("ps").args(["-o", "stat=", "-p", &pid]).output().unwrap();
            let stat = String::from_utf8_lossy(&ps.stdout).trim().to_string();
            !stat.is_empty() && !stat.starts_with('Z')
        };
        assert!(alive());
        sh.close();
        wait_for("sleep to end", 10, || !alive());
        sh.wait_exit();
    }

    #[test]
    fn closing_stops_reading_a_program_that_ignores_the_hangup() {
        let mut sh = shell("flood");
        sh.write("trap '' HUP; while :; do echo spam || exit; done\r");
        sh.wait_screen("spam\r\nspam");
        let out = sh.pty.as_ref().unwrap().out.clone();
        sh.close();
        // the reader thread lets go of the output, and the program's next write fails
        wait_for("the reader to stop", 10, || Arc::strong_count(&out) == 1);
        sh.wait_exit();
    }

    #[test]
    fn exit_is_reported() {
        let sh = shell("exit");
        sh.write("exit\r");
        sh.wait_exit();
    }

    #[test]
    fn a_missing_shell_is_an_error() {
        assert!(Pty::spawn(CommandBuilder::new("/no/such/shell"), size(80, 24), |_| true, || {}).is_err());
    }

    #[test]
    fn a_split_character_waits_for_its_rest() {
        assert_eq!(complete("aé".as_bytes()), 3);
        assert_eq!(complete(b"a\xe2\x82"), 1);
        assert_eq!(complete(b"a\xff"), 2);
        assert_eq!(complete(b"\xffa\xe2\x82"), 2, "also after an invalid byte");
        assert_eq!(complete(b""), 0);
    }
}
