# Dev

Needs Rust (`brew install rust`, or rustup on Linux) and Node. Linux also needs
`sudo apt install build-essential libwebkit2gtk-4.1-dev` (plus `librsvg2-dev patchelf` to bundle an AppImage);
it pulls in GTK, libsoup and wayland. No tray icon, openssl or libxdo in the dep tree, so Tauri's longer list isn't needed.

```sh
npm install        # also copies vendor files into ui/
npm start          # tauri dev: build + run
npm run app        # release .app, installed to /Applications (macOS only; Linux: npx tauri build --bundles deb)
npm run shot       # launch, `cat demo.md`, screenshot just the window to shot.png, quit
npm run demo       # record docs/demo.gif, docs/nvim.png and docs/claude-code.png for the README (macOS, needs uv)
npm run shot:code  # nvim on demo.py at 900x700, saved as docs/code.png for the README
npm test           # auto-detect + OSC 52 tests (test/, headless xterm)
```

- Dev hooks (in `main.rs`; `MATHTERM_SHOT` / `MATHTERM_SHOT_SIZE` are macOS-only, so are `npm run shot*`): `MATHTERM_INIT` (command typed 1.5s after the shell starts), `MATHTERM_SHOT`
  (screenshot to that path once the INIT command runs `touch $MATHTERM_SHOT.ready`, or after ~20s, then quit),
  `MATHTERM_CONFIG` (config file to use instead of `~/.config/mathterm/config.json`), `MATHTERM_SHOT_SIZE=WxH` (resize 2s in, shot at 6s: print before that to test reflow, or put `sleep 3`
  in `MATHTERM_INIT` to print at the new size).
- Shot mode never touches the screen. The window is parked off-screen, the app uses the Accessory
  activation policy (no Dock icon, no focus steal), and the capture is `screencapture -l <window id>`.
  This relies on `backgroundThrottling: "disabled"` in `tauri.conf.json`: without it, WebKit stops painting
  a window that isn't visible (e.g. when you click away) and the shot comes out blank or missing.
- The window sometimes captures blank (no text at all), roughly 1 run in 6. Rerun.
  On 2026-12-09 every off-screen shot was blank (3 of 3, also before that day's changes): the parked window got
  3 animation frames in 6 s and timers once a second, so `backgroundThrottling` no longer keeps it painting.
  A window kept on screen and on top (`set_always_on_top`, still not focused) painted normally.
- Earlier "missing" and "prompt only" shots were two races: INIT was typed before zsh finished starting
  (it sometimes dropped the Enter), and a fixed shot delay could beat `sleep N; <command>`. Fixed with the 1.5s
  INIT delay and the `.ready` signal.
- README demo: `docs/demo/record.py` runs the release build with a scene (nvim on `knapsack.cpp`, Claude Code, ...) in place of
  the shell, takes one window screenshot per step, and sets the GIF's timing itself. `uv run docs/demo/record.py paper`
  retakes one scene and reuses the others' frames (`docs/demo/frames/`, gitignored). The window has to be on an unlocked
  screen, but may be covered. The claude scene asks one real question, so check its formulas after a retake.
- Gotcha: don't name a top-level `const` after a `window` property (`status`, `name`, ...). WebKit throws a
  SyntaxError and the whole script, and so the terminal, never runs.
- Gotcha: xterm sets an inline `display: block` on decoration elements, so CSS `display: flex` on them is
  ignored. Overlay children are absolutely positioned instead.
- App icon: `src-tauri/icons/icon.png` (1024px) and `icon.icns`, both written by `make_icon.py` (Pillow, KaTeX's
  own fonts) on the macOS grid (824px rounded square, transparent margin). Embedded at compile time, so
  restart `npm start` after changing it. Linux bundles also use `32x32.png`, `128x128.png`, `128x128@2x.png`
  (hicolor sizes), resized from `icon.png` with `sips -z`: redo them when the icon changes.

- `test/automath.test.js` loads `ui/themes.js` + `ui/automath.js` into a `vm` context with a real
  `@xterm/headless` terminal and stubs for renderer.js's DOM helpers, writes text and asserts on `findMath()`.
  It tests detection and layout decisions, not pixels (use `npm run shot` for those). Values from the vm are another
  realm's arrays, so the harness JSON-clones them before `deepEqual`.
- `test/nvim-images.test.js` runs `ui/nvim-images.lua` in a real nvim, and skips where there is none (CI).
- Trying something in the app that starts tmux: `env -u TMUX -u TMUX_PANE TMUX_TMPDIR=/tmp/x <app>`. From inside tmux the app
  inherits `$TMUX`, and its tmux commands then go to your real server.
- Debug capture (dev builds only, `npm start`; `npm run app` has none): Cmd-Shift-D (Linux: Ctrl-Shift-D) saves every chunk of pty output since the window opened (with the size it
  arrived at) plus the current screen to `~/mathterm-debug-<time>.jsonl`. `node test/replay.js <file>` replays
  it into `@xterm/headless` and diffs against the saved screen: same screen means the bytes produce it
  (emulation or the program), different means the app's xterm went somewhere the bytes don't lead (drawing,
  lost bytes). Stops recording after 32 MB. The file holds everything printed in that window.

## CI

`.github/workflows/ci.yml`, every push and PR, `ubuntu-22.04`: `cargo check`, `cargo test` (both `--locked`) and
`npm test`. Keeps macOS-only code from creeping back in; there's no macOS CI (the release job is the macOS build).

## Releasing

- `.github/workflows/release.yml` builds a universal `mathterm.app` on `macos-latest` (`mathterm-macos.zip`) and an
  AppImage + .deb on `ubuntu-22.04` (`mathterm-linux-x86_64.AppImage`, `mathterm-linux-amd64.deb`; 22.04 because
  an AppImage only runs on glibc ≥ the build machine's). On a tag, a last job attaches all three to a GitHub Release. Bump `version` in `package.json`, `src-tauri/tauri.conf.json` and
  `src-tauri/Cargo.toml`, commit, then `git tag v0.1.0 && git push origin v0.1.0`. Running the workflow
  by hand (Actions tab) builds the files as artifacts without releasing.
- The app is ad-hoc signed (`signingIdentity: "-"`), not notarized, so users have to allow it in System Settings > Privacy & Security
  the first time (README says so; right-click → Open stopped working in macOS 15). Notarizing needs an Apple Developer ID; Tauri picks it up from the
  `APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID` (or API key) env vars, which would go in repo secrets.
- The runner is `macos-latest`. A pinned image (`macos-14`) failed with "The configuration
  'macos-14-arm64-us-default' is not supported" once GitHub retired it.
- A tag-triggered run uses the workflow file *as of the tagged commit*, so a workflow fix needs a new tag
  (or the tag moved). Moving a tag is fine only while no release was published from it.
- After a release, add a `vX.Y.Z released <date>` marker at the top of `notes/changelog.md`.
