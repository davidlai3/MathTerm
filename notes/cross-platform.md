# Linux support: roadmap

Status: phases 0–2 (compile, work, release) are implemented, but only built and tested in CI: never run on real
Linux hardware. Native Windows is not planned (see the end).

## Done

- macOS deps (`objc2*`, `block2`) and AppKit code (shot hooks, Fn-F, press-and-hold) are `cfg(target_os = "macos")`.
- `open_url` → `xdg-open` on Linux (URL as an argument, no shell, so the prefix check still suffices).
- `copy` and a new `paste` use `tauri-plugin-clipboard-manager` on every OS (`pbcopy` is gone).
- Shell fallback `/bin/sh` on Linux (`/bin/zsh` on macOS).
- Keybindings (below), Ctrl-Shift-C/V, font stack `Menlo, 'DejaVu Sans Mono', monospace`.
- `tauri.conf.json` keeps `targets: ["app"]`; Linux builds pass `--bundles appimage,deb`.
- CI (`ci.yml`): `cargo check`/`test` + `npm test` on `ubuntu-22.04`. `release.yml`: macOS and Linux jobs, one
  publish job (see [dev.md](dev.md)).
- `foreground` (`process_group_leader` + `ps -ww`) and `$HOME` paths needed no change.

## Open

- Run it on real hardware (X11 and Wayland). WebKitGTK is the webview; check by hand: WebGL (context loss → the
  DOM fallback; `"renderer": "dom"` is the escape hatch), KaTeX measurements (`inkBox`/`fitInk`, same engine family
  as macOS so probably fine), HiDPI scaling on Wayland.
- Clipboard on Wayland (the plugin's backend; X11 vs Wayland tools differ).
- OSC 52 `p` → primary selection (`clipboard.js` sends every selection to the clipboard).
- Nicety: `$XDG_CONFIG_HOME` instead of `~/.config`.

## Keybindings

Ctrl alone belongs to the shell, so on Linux the Cmd bindings become Ctrl-Shift (what GNOME Terminal does).
`renderer.js`: `isMac` (`navigator.platform`), `mod(e)` (`e.metaKey` on mac, `e.ctrlKey && e.shiftKey` elsewhere)
and `modKey`, used by the `keyBindings` entries, auto-detect and the PDF pane:

| macOS | Linux |
|---|---|
| Cmd-C / Cmd-V | Ctrl-Shift-C / Ctrl-Shift-V (new: `term.getSelection()` / clipboard read → `write`) |
| Cmd-F, Cmd-N | Ctrl-Shift-F, Ctrl-Shift-N |
| Cmd-Shift-M, Cmd-Shift-D | Ctrl-Shift-M, Ctrl-Shift-D (Shift is already in these, so `mod` is Ctrl here) |
| Cmd-S (PDF form) | Ctrl-Shift-S |
| Cmd +/-/0 | Ctrl +/-/0 (convention; no shell uses them) |
| Cmd-click link | Ctrl-click |
| Fn-F / Ctrl-Cmd-F | F11 |

## Not planned: native Windows (WSLg instead)

The Linux build should run on Windows 11 through WSLg (WSL's Linux GUI support), likely where Windows users
of a LaTeX terminal already work. Untested; the README points there.

What native Windows would add, if it's ever wanted:
- Shell: no `$SHELL`/`-l`; `pwsh.exe` → `powershell.exe` → `%COMSPEC%`, cwd `%USERPROFILE%`. A `"shell"`
  config option (e.g. `wsl.exe`).
- ConPTY re-renders the stream: repaints on resize (check auto-detect reflow / `isWrapped`), and older builds
  drop OSC 8 and OSC 52.
- `foreground`: `process_group_leader` is `None`, so `autoDetectIgnore` does nothing.
- `open_url`: never `cmd /c start` (`&` in a URL is command injection); use `tauri-plugin-opener`.
- WebView2 is Chromium, not WebKit: re-check KaTeX measuring.
- NSIS installer, unsigned → SmartScreen warning.

## Open questions

- Ctrl-Shift for everything, or Alt for some (Kitty-style)?
