# Architecture

| File | Role |
|---|---|
| `src-tauri/src/main.rs` | Tauri backend. `start` spawns the login shell (`pty.rs`) and streams its output to the window as `pty` events; `write` / `resize` commands go the other way. `open_window` creates every window (launch and Cmd-N) from `tauri.conf.json`'s window settings, with WebKit's 60fps cap off so drawing follows a 120Hz display. Sets `MATHTERM=1` and puts the bundled `bin/` (resources: `mathterm-pdf`, `mathterm-img`) first on `PATH`. Shell: `$SHELL -l`, fallback `/bin/zsh` (macOS) / `/bin/sh` (Linux). `copy` / `paste` use `tauri-plugin-clipboard-manager`. AppKit code (shot hook, Fn-F, press-and-hold) is `cfg(target_os = "macos")`. |
| `src-tauri/src/pty.rs` | `Pty`: a shell in a pty (`portable-pty`). Output goes to a callback one chunk at a time with flow control (`Out`: the frontend's `onPty` acks each, reads meanwhile are merged, and past 128 KB the reader stops reading; UTF-8 split across reads is carried over). Input is queued to a writer thread, so a full pty input queue never blocks the main thread. Dropping it (window closed) sends the shell a SIGHUP. Doesn't use portable-pty's `take_writer`: that one types Enter and Ctrl-D when dropped. |
| `src-tauri/src/images.rs` | Images: registered files (`~/.cache/mathterm/img/<id>`, forgotten after 30 days), and the nvims of a window. `nvim_images` finds them by socket (`nvim.<pid>.0`) among the processes below the window's shell and its tmux session's panes, and runs `ui/nvim-images.lua` in each with `nvim --server SOCK --remote-expr`, for at most 1 s. `image_open` reads the file a clicked link names, from the pane's folder. |
| `src-tauri/tauri.conf.json` | Window, CSP, and `frontendDist = ui/`. |
| `ui/renderer.js` | xterm.js terminal (WebGL renderer, DOM fallback on context loss): config, themes, zoom, find, keybindings, OSC 8 links (Cmd-click opens via `open_url` (`open` / `xdg-open`), which only accepts `https://`, `http://` and `mailto:`), and the KaTeX measuring helpers auto-detect uses (`inkBox`, `fitInk`). Talks to Rust via `window.__TAURI__` (`withGlobalTauri`). |
| `ui/config.js` | `parseConfig`: config.json to its usable values plus a message for each bad one. |
| `ui/clipboard.js` | `pasteSafe` (control characters out of pasted text; every paste goes through `pasteText` in renderer.js). OSC 52 clipboard writes (nvim, tmux `set-clipboard on`, ssh) to the Rust `copy` command (clipboard plugin; OSC 52 `p` also goes to the clipboard, not the primary selection). Reads (`?`) are ignored. |
| `ui/themes.js` | Built-in color schemes (`default`, `catppuccin-mocha`) in xterm ITheme form. |
| `ui/automath.js` | Auto-detect mode: scans the viewport for LaTeX in any program's output and overlays typeset math on the source cells. Toggle with Cmd-Shift-M. |
| `ui/links.js` | Plain-URL links: a link provider that joins a URL across row breaks, xterm's soft wraps and, per pane (`paneRanges`), rows reaching the pane's edge (tmux and editors wrap with cursor moves). Uses auto-detect's `rowCells`, so loads after `automath.js`. |
| `ui/pdf.js` | PDF pane: finds `bin/mathterm-pdf`'s markers on every render (`findPdfRects`) and puts a lazily imported pdf.js viewer over that rectangle; polls `pdf_mtime` to reload; wheel and keys scroll it. Form fields (pdf.js form layer) are the only part that takes clicks; Cmd-S saves them through `pdf_write`, and unsaved edits block reloads. |
| `ui/images.js` | Images: finds the markers (`[mt-img <id> <row>/<rows>x<cols>]`, one per row) on every render (`findImageRuns`) and draws the image over them; a row whose box holds anything else isn't drawn, except a cursor animation's block characters (`SMEAR`), which the image covers. Polls nvim every second (`pollNvim`), reloads changed files, and previews `![..](..)` links on Cmd-click. |
| `ui/nvim-images.lua` | Runs inside nvim on each poll: returns the images a note links to and keeps rows for them as virtual lines. Removes them when the calls stop (5 s; 60 s while the window is hidden, as WebKit slows its timers). |
| `bin/mathterm-img` | Registers an image and prints its markers (`--center`: indented to the middle). |
| `bin/mathterm-pdf` | Registers a PDF (`~/.cache/mathterm/pdf/<id>` = absolute path), draws the two markers in its pane, redraws on resize and every second, `q` quits and unregisters. |
| `ui/index.html` | Loads xterm.js, KaTeX, and styles for overlays / the measuring probe. |
| `ui/vendor/` | Copied from `node_modules` by `npm run vendor` (runs on `postinstall`). Gitignored. |
| `demo.md` | Sample file for manual / screenshot checks (`npm run shot` cats it). |

Tauri (not Electron): ~10 MB instead of ~200 MB, native WebKit webview, and Rust for the pty and any later
performance work. The shell is started by the frontend calling `start` *after* it attaches the `pty`
listener, so the first prompt isn't lost.

## Config, themes, zoom

- `~/.config/mathterm/config.json` (or `$MATHTERM_CONFIG`), read by the Rust `config` command at startup and
  parsed in the frontend, so a broken file or a bad value (`ui/config.js`) shows an error in the status bar instead of failing:
  `{ "theme": "catppuccin-mocha" | { ...ITheme }, "fontSize": 14, "fontFamily": "Menlo, 'DejaVu Sans Mono', monospace",
  "lineHeight": 1.2, "columns": 80, "rows": 25, "autoDetectIgnore": ["*.tex", "*.sty", "*.cls"], "nvimImages": true, "renderer": "webgl" | "dom", "scrollSensitivity": 1 }`.
  A custom theme object is merged over `default`, so a partial one works.
- New windows (launch, Cmd-N) open at `columns` x `rows` cells (default 80x25, like iTerm), sized by
  `sizeToCells` before the shell starts. Cmd-N cascades 24px from the current window but doesn't copy its size. From a full-screen window Cmd-N opens full screen instead (`window.__fullscreen`, no `sizeToCells`). The launch window
  (`main`) is then centered on screen by `centerLaunchWindow` (skipped in shot mode, whose window is parked off-screen).
- `applyTheme` sets xterm's theme plus CSS variables (`--bg`, `--fg`, `--dim`, `--status-bg`) for
  everything drawn outside xterm: math overlays, the status bar, the find box. Auto-detect resolves palette
  indexes through the theme's 16 colors (`ANSI_KEYS`).
- Zoom: Cmd-+ / Cmd-- / Cmd-0 (back to the config's size) via `setFontSize`, which refits, resizes the pty,
  and sets `--font-size` (KaTeX overlays).
  Auto-detect overlays rebuild on their own, since cell size is part of their key.
- Wheel with mouse reporting on (tmux `mouse on`, nvim): `renderer.js`'s wheel handler sends one report per row
  of trackpad travel (times `scrollSensitivity`), like iTerm2, instead of xterm's one per event damped to 30%.
- Keybindings: xterm allows one custom key handler, so `renderer.js` owns it and features push onto
  `keyBindings` (auto-detect's Cmd-Shift-M does). Cmd-N calls the Rust `new_window` command.
  On Linux every Cmd binding is Ctrl-Shift (Ctrl alone belongs to the shell), plus Ctrl-Shift-C/V for copy/paste
  (macOS gets those from Tauri's default Edit menu); zoom is Ctrl +/-/0, links open on Ctrl-click, F11 is full
  screen. Table in [cross-platform.md](cross-platform.md).
