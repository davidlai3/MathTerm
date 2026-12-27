//! Images (ui/images.js): files registered under a short id, which is all that screen text can name.
use std::hash::{DefaultHasher, Hash, Hasher};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use tauri::ipc::Response;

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
}
