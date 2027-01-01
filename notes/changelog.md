# Changelog

New entries go above the latest release marker; everything below a marker shipped in that release.

## 2026-12-31: new README and demo
- User request: a better demo, for people whose programming involves math. Design: `docs/superpowers/specs/2026-12-31-readme-demo-design.md`.
- `docs/demo.gif` replaces the 70 s video: math in code comments first, then editing, Python, Claude Code, and a paper with
  its PDF. `npm run demo` records it again, along with `docs/nvim.png` (showed a removed table) and `docs/claude-code.png`
  (showed a wrong formula). It replaces `npm run shot:docs`.
- The README leads with what it's for, then install; how it works comes after.
- Found on the way: `\ ` (a control space) inside `cases` or a matrix is read as a row break. Deliberate (`unstrip` can't tell it
  from a stripped `\\`), but it splits a row when it was meant as a space; `\;` is fine.

## 2026-12-28: `\\{F\\}` in nvim's insert mode
- User report: `${A, B, C} \rightarrow {D, E} \rightarrow \\{F\\}$` looked right in normal mode but not in insert mode. nvim
  conceals one of the two backslashes in normal mode (`\{F\}`); insert mode shows both, and `\\` is a line break in LaTeX.
- A group right after `\\` that also ends in `\\` is now read as `\{..\}` (`singleEscapes`): as line breaks it makes no sense,
  and markdown that eats one backslash (GitHub's `$..$`) needs it written that way. Colors no longer mark such braces.
- Verified on nvim 0.12 screens in tmux with the user's config: both modes give the same LaTeX. Not yet looked at in the app.

## 2026-12-27: images don't flicker under smear-cursor.nvim, and can be centered
- User report: moving the cursor past an image flickered it. smear-cursor draws its trail as block characters in 1x1
  floating windows, over the markers (mostly the `[` in the first column), and a row with a damaged marker isn't drawn. Now
  block characters, and single cells with a background of their own, count as unreadable instead of as something over the
  image (`imageRow`); if they hit the id or the numbers, the rows next to it tell what those were. The trail passes behind
  the image. Smeared cells in two separate places are a box's sides, and still hide the row.
- User request: centering, per image: `![tree|center](tree.png)` in a note, `mathterm-img --center` in the shell. The
  markers are indented, so nothing changes in how images are found or drawn. In the alt text because other viewers ignore it
  there (`{.center}` after the link shows up as text on GitHub).
- Verified by replaying recorded nvim 0.12 output with the real plugin through `findImageRuns`: frames with missing rows went
  from 88 of 299 to 0, and from 88 of 308 to 0 with the user's config in tmux. Not yet looked at in the app.

## 2026-12-27: images
User request: see the images in markdown notes while editing them in nvim, in tmux, as native to mathterm as possible (no
plugin). Design: `docs/superpowers/specs/2026-12-27-images-design.md`.
- **nvim:** an image link on its own line gets the image below it. The two problems were room and the path (relative to the
  note, and hidden on screen by render-markdown.nvim). nvim solves both when asked over the socket it always listens on: it
  knows the file, and virtual lines make room without touching it. The rows hold text markers that the image is drawn over,
  like the PDF pane, so tmux needs nothing.
- **`mathterm-img FILE`** prints an image. **Cmd-click** on an image link in any other output previews it.
- `"nvimImages": false` in config.json turns the nvim part off.
- Found on the way: WebKit slows a hidden page's timers past 5 s, so the rows vanished and came back until calls from a
  hidden window asked for a minute. nvim 0.12 leaves removed virtual lines on screen if they were cut off by the window's
  bottom, so it's told to redraw.
- From the review: only sockets owned by the user are used (nvim's server can run commands in a client that connects, and
  anyone can put a socket in /tmp); images neither linked nor on screen are freed; a changed file is reloaded once it has
  stopped changing for a second, since WebKit draws half a PNG without complaint.
- Verified in the app on macOS with the user's nvim config, in a tmux split: PNG, JPEG, SVG, a missing file, half-scrolled
  images, a completion menu over one, an overwritten file, pane zoom, window switch. Cmd-click in an offscreen WebKit view
  only. Not tried: Linux.

## 2026-12-24: 0.2.1, safety fixes
User request, from the review in `notes/gap-analysis/`. Each has a test that failed first.
- **Math could hide text.** `echo "$\phantom{";touch PWNED;"}$"` was drawn with the command invisible, and bash runs it.
  Math that can show less than its source stays source (`hidesText`): `%`, `\def` and friends, `\phantom` / `\label` /
  `\rlap` around anything but plain math, colors other than a few named ones, large negative spacing, boxes over text, and anything
  that would be scaled below 0.3 (`MIN_SCALE`). The list came from trying all KaTeX commands; a test repeats that.
- **Pasted text could end bracketed paste** (`ESC[201~`) and run the rest. All pastes go through `pasteText` / `pasteSafe`.
- **Closing a window ran a half-typed command** (portable-pty's writer sends Enter and Ctrl-D when dropped), left programs
  running, and kept reading their output into memory. The shell now gets a SIGHUP and the reader stops. The pty code moved
  to `src-tauri/src/pty.rs`, with tests on real shells.
- **A bad config value could keep the shell from starting**, without a message. `ui/config.js` drops and reports it. A
  shell that can't start says so in the window.
- **Floods of math:** formulas over 5000 characters stay source, the KaTeX cache is capped, unclosed `\(` are searched once.
- Links in math are no longer real anchors, and the window can't navigate away from the app. OSC 8 `mailto:` links and
  `HTTPS://` open. Auto-detect no longer stays paused after nvim with `set title` quits.
- An invalid byte followed by a split UTF-8 character garbled that character too.

## 2026-12-24: `\{` and `\}` in nvim's normal mode
- User report: math looked different in normal and insert mode. nvim conceals the backslash of markdown escapes in normal
  mode, so `\{1, 2\}` arrived as `{1, 2}` (grouping: the braces vanished) and `\left\{` as `\left{` (invalid: stayed source).
  Until now thought unfixable (2026-11-12).
- Restored: after `\left`, `\bigl`... always; for groups holding a list or condition; and any other by color
  (`markBraces`): with treesitter, grouping braces have the bracket color, concealed ones the math's. The first two also help
  Claude Code, which strips the same backslash.
- Verified on recorded nvim 0.12 screens with the user's config: 5 of 12 formulas were wrong and 3 missing in normal mode, now
  pixel-identical to insert mode (WebKit, `ui/` with a stubbed bridge).
- Left: `\,` `\;` `\|` `\%` are concealed too and have nothing to tell them by. `conceallevel=0` avoids all of it.

**v0.2.0 released 2026-12-23** (commit `338fcc5`): everything below.

## 2026-12-18: Linux support
- User request: port to Linux, following [cross-platform.md](cross-platform.md) phases 0–2. macOS deps and AppKit code
  (shot hooks, Fn-F, press-and-hold) are gated to macOS; `open_url` uses `xdg-open`; `copy` and a new `paste` go
  through `tauri-plugin-clipboard-manager` on every OS (`pbcopy` is gone); shell fallback `/bin/sh`.
- Keys: on Linux the Cmd bindings are Ctrl-Shift (Ctrl alone belongs to the shell), plus Ctrl-Shift-C/V since there's
  no Edit menu to supply copy/paste; zoom Ctrl +/-/0, Ctrl-click for links, F11 full screen. Default font stack
  `Menlo, 'DejaVu Sans Mono', monospace`.
- New `ci.yml`: `cargo check`/`test` + `npm test` on `ubuntu-22.04` for every push and PR, so macOS-only code can't
  creep back in. `release.yml` now builds macOS and Linux (AppImage + .deb, on 22.04 for the oldest glibc) in
  separate jobs; a last job publishes all files on a tag. README: Linux install, WSLg pointer for Windows.
- Verified: macOS build and tests; Linux only via CI (not yet run).

## 2026-12-18: Claude Code in a tmux pane keeps its line breaks
- User report: in Claude Code in a tmux split (84 columns), paragraphs with math lost their 2-space indent and were
  re-wrapped to the full pane width. Claude Code breaks its text right up to the pane's edge, so the "row reaching
  the pane's edge continues" rule (`fills` in `findIn`) took its own breaks for tmux wraps and reflowed the line.
  A continuation row starting with two spaces is now the program's own break, not a wrap.
- Verified: new test in `test/automath.test.js` (failed before the fix); `npm test` passes. Not yet tried in the app.

## 2026-12-18: fill and save PDF forms
- User request: fill in fillable PDFs (a credit application: text fields, a multi-line address, a dropdown) in the
  `mathterm-pdf` pane. pdf.js's form layer draws the fields; only they take clicks (`.pdf-view` stays
  `pointer-events: none`), so clicks elsewhere still reach tmux. A focused field keeps keys, paste and right-click
  away from xterm; Esc gives focus back. Design: `docs/superpowers/specs/2026-12-18-pdf-forms-design.md`.
- Cmd-S (in a field, or with the cursor in the PDF's pane) writes `doc.saveDocument()` over the file through the new
  `pdf_write` (raw body, id in the `x-pdf-id` header): only the registered path, via a temp file + rename, symlinks
  followed, permissions kept. Its returned mtime keeps the poll from reloading our own write.
- Unsaved edits (tracked from `input`/`change`: pdf.js's `onSetModified` also fires when it draws a checked radio
  group) block reloads, with one flash per outside change, so a rebuild can't wipe a half-filled form.
- Verified: `cargo test` (5), `npm test` (87); a shot (window on screen: off-screen shots are blank again) showing the
  fields; pdf.js `saveDocument` on the form read back by pypdf. Click, type, Cmd-S not yet tried by hand.

## 2026-12-17: inline \dfrac no longer shrinks the whole formula
- User report: `$E[..] = \dfrac{\lambda}{\mu}(..)$` rendered tiny. `\dfrac` is ~1.6 rows tall and inline math usually has one,
  so the whole formula was scaled to 62%. Now `\dfrac`, `\dbinom` and `\displaystyle` are dropped when the formula doesn't
  fit at full size (the reported line: 100%), and kept where there's room.

## 2026-12-17: detection gaps
User request: solve all known ones (the 4 `todo` tests and the open detection items in plans.md). No `todo` tests are left.
- **Blocks cut off by the window's edge** are drawn: from the scrollback if there is one, else guessed from the rows on
  screen. Pairing `$$` rows also no longer counts prose between two blocks as a match.
- **Fences** are tracked over the whole scrollback (was 200 rows), with lengths and nesting, and on the alternate screen a
  fence with a language shows whether the screen started inside one.
- **Math broken by real newlines** (`$a +` / `b$`, Claude Code's own wrapping) is joined and reflowed.
- **Code without fences:** `$PATH$` in a block with its own background, and `$HOME/$USER`, `${a}${b}`, aren't math.
- **tmux:** nested splits; blocks, fences and wrapped URLs no longer run on into the pane below. Wrapped URLs also
  used the window's panes for rows outside it.
- What can't be told from the screen alone is listed in plans.md.
- Verified: `npm test`; 5,700 random formulas in WebKit, scrolled (no overlaps, reused overlays equal rebuilt ones); recorded
  nvim (scrolled into a block) and tmux (three panes). A scan takes 1.0 ms (was 0.9), 1.6 ms with a full scrollback
  (200x60). Not tried: a live Claude Code session.

## 2026-12-17: KaTeX rendering bugs
User request: find and fix all of them. Found by running the real `ui/` in WebKit with a stubbed Tauri bridge (screenshots,
measured ink, seeded random screens scrolled step by step), then fixed:
- **Math was too small and off-center.** `inkBox` looked for `.strut`, which KaTeX 0.19 calls `.katex-strut`, so it
  always fell back to the taller line box (`f(x)` drawn at 0.89). A test now checks the class against KaTeX's output.
- **Math wasn't on the text's baseline** (centered by its ink: `x^2` hung low, `g` sat high). Redrawn text was also up to
  1px off the terminal's; it now matches in 72 combinations of font, size, line height and pixel ratio.
- **`\tag` was drawn on top of the equation**, as were `align` / `equation` numbers (now hidden, see auto-detect.md).
- **Invalid LaTeX vanished** when text followed it on the row (`a $\foo$ b` showed `a  b`). Now it stays source.
- **Display math beside text overlapped the row above**; math was cut off by the next overlay's background.
- **Attributes and colors:** math ignored dim; redrawn text lost strikethrough and bold-as-bright, and *showed hidden
  text*; one match's background was painted over the rest of the row, or across the window when centered.
- **Wrapped lines:** the terminal's letter-spacing leaked into the math, and the comma of `$x$,` could wrap alone.
- **tmux panes:** a box or table reaching the pane's edge was taken for a wrapped line and reflowed into garbage.
- **Markdown tables** (`| $x$ | 2 |`) lost their column alignment.
- **Not rendered before:** `$$\begin{aligned}` with content on the delimiter rows, `\label`, `\href` / `\url` (were red source).
- Stray pixels of the source showed past an overlay's right edge.
- Verified: `npm test`; 12,000 random formulas without overlaps or ink over text; recorded nvim and tmux output; the DOM
  renderer; scan time unchanged (0.9 ms, 200x60). Overlays also checked in a system WKWebView. Not verified: the app
  window itself (off-screen shots are still blank, see dev.md).

**v0.1.6 released 2026-12-17** (commit `c3d4d1a`): everything below.

## 2026-12-11: less idle work, smaller app
- User request: more power efficient and lightweight. Measured on the running app first: the main process sat at
  3-4% CPU with ~20 wakeups/s, from auto-detect's ignore check: `setInterval(checkIgnore, 500)` called Rust's
  `foreground` twice a second per window, forever, and with tmux in front each call spawns `tmux list-clients`
  and `ps`.
- `checkIgnore` now runs 500ms after output (`term.onWriteParsed`, at most once per 500ms) and on title changes.
  A foreground program can't change without something being printed, so an idle window does no checks at all.
  Under continuous output the rate is what it was.
- One scan per frame instead of two: `onCursorMove` / `onScroll` queued a second `scan()` for the same frame as
  `onRender`'s (typing, streaming output, scrolling). `queueScan` now waits one more frame and skips if a
  render's scan ran meanwhile; scans with no render behind them (theme, Cmd-Shift-M, the hide grace) come a frame later.
- `rowCells` reuses one cell object (`getCell(x, cell)`): `findMath()` 0.80 -> 0.71 ms on a 240x65 screen of
  prose with math (node, headless xterm). The fence lookback (0.16 ms) and per-row caching are still open (plans.md).
- Release profile (`Cargo.toml`): `opt-level = "s"`, LTO, one codegen unit, stripped. Binary 16.2 -> 9.8 MB, the
  .app 9.5 MB. No `panic = "abort"`: a panic in one command thread shouldn't take every window's shell with it.
- `npm run vendor` copies only KaTeX's woff2 fonts (WebKit never fetches the woff/ttf fallbacks: 1.1 MB -> 296 KB
  embedded) and clears `ui/vendor` first (a stale `addon-web-links.js` was still being bundled).
- Verified: `npm test` passes, `tauri build` builds and the app starts. Not verified in a window: the off-screen
  shot came out blank (as since 2026-12-09), so overlays and the ignore pause (`nvim x.tex`) are untested by hand.
- Left alone: 120fps drawing and never-occluded windows (both deliberate, see below), which cost power only
  while something is printing.

## 2026-12-09: Cmd-N from a full-screen window opens full screen
- User request. `new_window` checks `window.is_fullscreen()` and `open_window` then builds the window with
  `.fullscreen(true)` plus an init script setting `window.__fullscreen`, which makes `sizeToCells` a no-op
  (resizing during the full-screen transition). Windowed Cmd-N is unchanged (cascades on the same desktop).
- Not verified by hand: compiles (`cargo check`) only. Leaving full screen in such a window gives the config's
  700x430, not `columns` x `rows`.

## 2026-12-09: 120fps drawing
- User report: scrolling still a bit choppy in nvim and Claude Code chats. Measured with a temporary probe (synthetic
  wheel events, per-frame timings; nvim, nvim in tmux, tmux copy-mode over math, plain scrollback, 1700x1050):
  no late frames anywhere, `scan()` 1-3 ms, every scroll step drawn on the next frame. But frames came every
  17 ms on a 120Hz display: WKWebView caps a page's rendering updates near 60fps (iTerm2 draws at 120).
- Fix: windows are now created by `open_window` (`main.rs`) with a `WKWebViewConfiguration` whose
  `PreferPageRenderingUpdatesNear60FPSEnabled` feature is off (private SPI `+[WKPreferences _features]` /
  `_setEnabled:forFeature:`, checked with `respondsToSelector:`). Turning it off on an existing web view was
  accepted but changed nothing, so the launch window is `"create": false` in `tauri.conf.json` and built in
  `setup`; Cmd-N uses the same function (and the config's size, instead of a copy of it).
- Verified: the same probe shows frames every 8 ms (360 in 3 s), none late. Dev build, window on top but not
  focused; not yet tried in a release build or by hand.
- Ruled out: tmux's `sync` terminal feature (same number of scroll steps split across two frames with and
  without it, so those are separate redraws by nvim, not tearing).
- Left, not ours: step size. tmux copy-mode scrolls 5 rows per wheel report and nvim 3 (`mousescroll`), and we
  send one report per row of travel, so content moves in 3-5 row jumps.

## 2026-12-09: output floods no longer outrun the window (Ctrl-C works)
- User report: a program stuck in a loop printing to stdout froze the terminal; Ctrl-C did nothing (fine in iTerm2).
- Cause: no flow control. Every pty read became an event and a `term.write`, as fast as the program printed, and
  xterm queued what it couldn't parse yet. Measured: `yes` in a 1700x1050 window for 4.5 s left 2 s of unparsed
  output at the moment of Ctrl-C, growing with run time (xterm also starts discarding at 50 MB). The program
  dies at once, but the window keeps printing the backlog. Not reproduced: an unresponsive page or app main
  thread (timers on time, main thread ~60% idle in `sample`), so "couldn't do anything" was likely the backlog.
- Fix: `Out` in `main.rs`. One `pty` event in flight; reads meanwhile are merged into a buffer, and at 128 KB the
  reader stops reading, so the program blocks. The frontend (`onPty`) acks each event, holding the ack while
  xterm has more than 256 KB unparsed. Not "ack when parsed": xterm parses on a timer, and a window that isn't
  painted gets timers once a second.
- Verified with a temporary probe (dev build, on screen): backlog at Ctrl-C 2072 ms -> 8 ms for `yes`, output
  stops 21 ms after Ctrl-C; a Python print loop got faster (99 -> 113 MB in 4.5 s: ~60x fewer events).
  `npm test` and `cargo test` pass. Not yet tried by hand.

## 2026-12-03: Cmd-Tab freeze, take two
- The 2026-11-19 freeze (hollow cursor after Cmd-Tab, typing drawn only after a click) is still happening,
  intermittently, in release builds and never in dev. Dev builds run a constant rAF loop and call
  `evaluateJavaScript` on every focus (the `DEBUG(focus)` code), either of which could keep WebKit drawing.
- Suspected cause: WebKit's window occlusion detection. While another app covers the window, the page is
  marked hidden and stops drawing, and sometimes it doesn't come back on reactivation. `backgroundThrottling`
  doesn't cover this (it only sets the inactive scheduling policy, i.e. timers).
- `refocus_webview` (`main.rs`) now calls the private `_setWindowOcclusionDetectionEnabled:NO` on each
  web view (checked with `respondsToSelector:`). Cost: a covered window keeps drawing.
- Verified: builds, and WKWebView on macOS 26 responds to the selector. No freeze in about a week of use
  (user, 2026-12-09), but that was on dev builds, which never froze anyway: still unconfirmed in a release build.

## 2026-12-02: launch window opens centered
- User request: the window opened on Mac wake (sleepwatcher `~/.wakeup` runs `open -n -a mathterm`) should be centered.
- `centerLaunchWindow` in `ui/renderer.js` centers the `main` window after `sizeToCells`, before the shell starts.
  Centers in the monitor's work area by hand: `win.center()` (NSWindow center) sat it in the upper third.
  Cmd-N windows still cascade; shot mode's off-screen window is left alone. Needs `core:window:allow-set-position`.

## 2026-12-03: big pastes no longer freeze the window
- User report: pasting 141 lines of 141 chars (an Advent of Code grid) into nvim in tmux froze mathterm for
  ~15s (fine in iTerm2). Cause: xterm's paste handler sends the text and clears its hidden textarea but doesn't
  `preventDefault`, so WebKit's default action then inserts the paste into the textarea, where it stays. On
  every rendering update WebKit finds the word around the caret there for predictive-text candidates
  (`WebPage::editorState` -> `Editor::stringForCandidateRequest` -> ICU word breaking): ~1.5s per frame over
  20 KB of unbroken `.#` text. Found with `sample` on the WebContent process during a freeze.
- Fix: `renderer.js` adds a `paste` listener on `term.textarea` that calls `preventDefault`.
- Ruled out along the way: tmux/nvim (answer the same paste in 0.04s in a plain pty), auto-detect (228ms over the
  whole paste, replayed), WebGL (DOM renderer froze the same), the Rust main thread (idle in `sample`).
  Kept anyway, since they blocked the main thread: pty writes go through a per-pty writer thread (a write blocks
  once the 1 KB input queue is full), and `foreground` (spawns tmux and ps every 500ms) is an async command.
- Verified: the same paste into nvim in tmux no longer freezes; `npm test` passes.

## 2026-12-02: Cmd-click opens URLs wrapped by tmux
- User report: Cmd-clicking a multi-row URL in a tmux pane opened only its first row. Cause: `addon-web-links`
  joins only rows xterm marks `isWrapped`; tmux breaks long lines with cursor moves, so each row was its own line.
- Fix: `ui/links.js` replaces the addon with a link provider that joins rows like auto-detect does: per pane
  (`paneRanges`), a row whose text reaches the pane's edge continues on the next. `addon-web-links` removed.
  Known ceiling: a URL ending exactly at the edge absorbs the next row's leading non-space text.
- Verified: `test/links.test.js` (cursor-move break, soft wrap, tmux side-by-side pane); not yet tried in the app.

## 2026-12-01: smoother wheel scrolling in tmux
- User report: scrolling a Claude Code chat was much choppier than iTerm2, even with no math. Cause: Claude Code
  ran inside tmux with `mouse on`, so the wheel becomes mouse reports, and tmux scrolls 5 lines per report.
  xterm sends at most one report per wheel event and scales trackpad deltas under 50px by 0.3, so reports came
  rarely and each jumped 5 lines. Not auto-detect: `findMath` measured ~0.6 ms per scroll step on a 220x60
  screen of chat text.
- Fix: a custom wheel handler sends one report per row of travel (via xterm's `coreMouseService`, private
  API), like iTerm2. Normal-buffer scrollback is unchanged. `scrollSensitivity` in config.json scales both.
- Verified: `npm test` passes; not yet tried with a real trackpad.

## 2026-12-01: mathterm-pdf on PATH
- `bin/mathterm-pdf` is bundled as a resource (`Contents/Resources/bin/`), and `start` prepends that directory
  to the shell's `PATH`. A login shell's `path_helper` keeps it (after the system paths); a tmux server started
  from mathterm inherits it, one started elsewhere doesn't.
- Verified: in `tauri dev`, `command -v mathterm-pdf` in a mathterm shell finds `target/debug/bin/mathterm-pdf`
  (executable). `tauri build` puts it, executable, in the app's `Contents/Resources/bin/`.

## 2026-12-01: PDFs in a tmux pane
- `bin/mathterm-pdf hw7.pdf` shows a PDF in its own pane (tmux or not), reloaded when the file changes, for
  `nvim hw7.tex` + `latexmk -pvc` without Skim. The program only draws two markers (`[mathterm-pdf <id>]`
  top-left, `[/<id>]` bottom-right); `ui/pdf.js` finds them on every render and puts a pdf.js viewer over the
  rectangle. tmux carries only text, so splits, resize, zoom and window switches need no special handling,
  and no `allow-passthrough`. Design: `docs/superpowers/specs/2026-11-30-pdf-viewer-design.md`.
- The id names a registration (`~/.cache/mathterm/pdf/<id>` = absolute path) that Rust resolves (`pdf_read`,
  `pdf_mtime`), so screen text can't open files. Only existing `.pdf` files are served.
- Cost while unused: one `translateToString` per viewport row per render. pdf.js (pdfjs-dist 6, ~2 MB in
  `ui/vendor/pdfjs/`) is imported on the first registered marker; mtime polling (1s) only while a viewer exists.
- Input: wheel over the PDF scrolls it; j/k, space/b, g/G, +/- while the terminal cursor is in the rectangle
  (= its tmux pane is active). Keys still reach tmux.
- Verified: `npm test` (53 pass, 4 todo), `cargo test` (2); screenshots of the plain window, nvim + PDF in a
  tmux split, and a rebuild (`pdflatex` while open) with the PDF pane zoomed (`resize-pane -Z`). Not
  exercised: the keys and scroll restore across a reload (shot mode has no keyboard or trackpad).

**v0.1.5 released 2026-12-01** (commit `835db56`): everything below.

## 2026-11-30: wrapped lines in nvim $$ blocks keep their first characters
- A long line inside a multi-row `$$` block, wrapped by nvim (`number`, `linebreak`), lost the first characters of
  its continuation row: `\underbrace` became `erbrace`. The wrap detection had already cut the number gutter
  from that row, and `blockBody` cut it again by the opener's indent. Continuation rows are no longer cut twice.
- Verified: `npm test` (46 pass, 4 todo; the new test fails without the fix), and the real screen
  (nvim in tmux, 137 columns) captured with `tmux capture-pane` gives the exact source, which KaTeX parses.

## 2026-11-29: ignore list works inside tmux
- `nvim hw8.tex` in a tmux pane still rendered: the pty's foreground was `tmux attach -t 2`, which names no file.
  `foreground` (`main.rs`) now asks tmux for this client's active pane and reports that pane's foreground command.
  Homebrew paths are tried too, since the Dock's PATH lacks them.
- Verified in shot mode: tmux running `less demo.md` with `autoDetectIgnore: ["demo.md"]` stays source; without it, it renders.

## 2026-11-29: matrices with markdown-eaten row breaks render
- Claude Code printed `$$\begin{pmatrix}0.1&0.2\\0.3&0.4\end{pmatrix}$$` as `0.2\0.3` (markdown turned `\\` into
  `\`), so KaTeX failed on `\0` and the math stayed source. `katexHtml` now retries a failed parse with
  `\<digit>` as `\\<digit>` (never valid LaTeX otherwise). Rows starting with a letter (`\\a`) still can't be recovered.
- Verified: `npm test` (45 pass, 4 todo; the new test fails without the fix).

## 2026-11-28: `npm run app` moves the bundle instead of copying it
- The copy left in `src-tauri/target/release/bundle/macos/` has the same bundle ID, so Launch Services could
  start it instead of `/Applications/mathterm.app`, and the Dock showed it as a second, unpinned icon.

## 2026-11-27: README screenshot of math in code comments
- `docs/code.png`: nvim on `demo.py` (LaTeX in Python comments), made by `npm run shot:code`.

## 2026-11-24: wrapped display math is full size in nvim
- A long `$$..$$` line wrapped by nvim (with `number`) rendered one row tall: the line number counted as text
  beside the math, so the line was reflowed. The gutter no longer counts (`alone` in `findIn`), so the math
  takes all its rows plus blank neighbors and is centered. `centerDisplay` also used `pad` without the
  pane's left column for wrapped matches.
- Open: in a short file, nvim's `~` rows count as unnumbered, so wraps aren't detected and such a line stays source.
- Verified: `npm test` (44 pass, 4 todo; new test fails without the fix) and a shot of nvim.

## 2026-11-22: windows open at 80x25 cells
- Launch and Cmd-N used a fixed 900x600 window (Cmd-N copied the current window's size). Now every new
  window is sized to 80x25 cells, like iTerm's default profile; config `columns` / `rows` override it.
  `sizeToCells` (`renderer.js`) grows or shrinks the window by whole cells after the config (font) is
  applied and before `start`, so the shell starts at the final size. Needs `core:window:allow-set-size`.
- Gotcha: Tauri's `setSize` came out 32px short in height (title bar counted), so a second pass adds the
  difference. Default window size is now 700x430, close to 80x25 at 14px Menlo, so the jump is small.
- Verified in shot mode: `stty size` gives 25 80 by default, and 30 100 with fontSize 19, lineHeight 1.4,
  columns 100, rows 30. Cmd-N runs the same code but wasn't pressed.

## 2026-11-19: Cmd-Tab focus
- Switching back with Cmd-Tab sometimes left the window frozen: hollow cursor (xterm's last frame before
  losing focus), typing reached the shell but nothing (xterm or plain DOM) was drawn until a click.
  Suspected: WebKit not resuming rendering on reactivation. Ruled out: Claude Code not redrawing after a
  focus-out report (a fake `ESC[O` via `tmux send-keys -H` left it redrawing fine).
- `refocus_webview` (`main.rs`): makes the WKWebView first responder again on `Focused(true)`, since
  wry only does it at creation. Not yet seen to be needed (the one logged case had it already).
- Gotcha: Tauri's `eval` from inside a `with_webview` callback deadlocks the main thread (the window store
  is locked); call `evaluateJavaScript:` on the WKWebView directly.
- Verified: builds, no hang at launch. The bug is intermittent and not yet reproduced with the fix.
  `DEBUG(focus)` event log in `renderer.js` / `main.rs`, dev builds only (`npm start`): after a
  freeze, click and read the bottom-left box (`vis:hidden` or a long `frames resumed after` = WebKit stopped
  drawing).

## 2026-11-18: Cmd-click opens plain URLs
- Only OSC 8 hyperlinks were clickable (mostly emitted by the removed `mdv`), so URLs printed as plain text
  (`git`, Claude Code, `ls`) did nothing. Added `@xterm/addon-web-links` (0.12.0, the xterm 6 release),
  sharing the OSC 8 handler: hover shows the URL, Cmd-click opens it via `open_url`.
- Verified: `node --check`, `npm test`, and Cmd-click on a plain URL and an OSC 8 link in the app (user).

**v0.1.4 released 2026-11-18** (commit `2900924`): everything below.

## 2026-11-17: nvim-wrapped lines join and reflow
- nvim wraps with cursor moves, not soft wraps, so its wrapped lines were matched row by row: math split
  across the break stayed source, and text after shrunk math left a gap. In a mostly numbered pane
  (`NUM_GUTTER` on at least half the non-empty rows), an unnumbered row after a line, blank under its gutter,
  is a continuation: the gutter is cut and the line joins (then reflows, with a hanging indent `hang`; `.auto-inline > div` resets the inherited `text-indent`).
- Without `number` nvim's wraps still aren't seen (nothing marks them).
- Verified: `npm test` (43 pass, 4 todo; 2 new tests). Not run in the app.

## 2026-11-17: no gap in reflowed lines wrapped by nvim
- With `linebreak`, nvim pads a wrapped row to the edge and indents the continuation by its number gutter;
  the reflow kept all of it, leaving a wide gap mid-sentence. Whitespace spanning a row break is now one
  space (`reflow` in `findIn`); a break with no whitespace (word split by a soft wrap) still joins.
- Verified: `npm test` (41 pass, 4 todo; new test fails without the fix). Not run in the app.

## 2026-11-17: display math no longer shrinks next to inline math
- `grow` split a blank row shared by two matches, so inline math on the line above/below a `$$..$$` took half
  the gap and the display rendered smaller. Display now gets the whole gap next to inline math (inline still
  grows only symmetrically); display-display and inline-inline gaps are still split.
- Verified: `npm test` (40 pass, 4 todo; new "display math takes the whole gap" test). Not run in the app.

**v0.1.3 released 2026-11-17** (commit `142d5d7`): everything below.

## 2026-11-16: removed `mdv`, OSC 7777 and table rendering
- mathterm is about typesetting LaTeX in any program's output (auto-detect), so the add-ons are gone (user
  decision): `bin/mdv` (markdown viewer) and its bundling/`PATH` setup, the OSC 7777 protocol it used (query,
  draw, rule, raw: `measure`/`place`/`relayout` in renderer.js, `notes/protocol.md`), and auto-detect's
  markdown table rendering (`tableAt`, `makeTable`, `splitCells`, `cellHtml`, `autoDetectTables`). A markdown
  table now stays text with its math typeset like any other row. Math inside Claude Code's box-drawn tables
  still doesn't shift across `│`.
- `npm run shot` cats `demo.md` instead of running mdv; `shot:docs` only makes `docs/nvim.png`
  (`docs/demo.png` was mdv's). Building no longer needs Python.
- Verified: `npm test` (39 pass, 4 todo; table/raw-span tests replaced by one "table math is typeset" test),
  `cargo check`, `node --check` on ui/. Not run in the app.

## 2026-11-16: full screen opened find; right-click menu
- Ctrl-Cmd-F (and Fn-F, user report) opened the find bar: the Cmd-F binding didn't exclude Ctrl. It does now,
  and `fn_f_fullscreen`'s AppKit monitor also catches Ctrl-Cmd-F, toggling full screen before the web view sees it.
- Right-click showed WebKit's context menu (Spelling, Font, AutoFill) for xterm's textarea: `contextmenu` is
  now prevented. Mouse-reporting programs still get the click (tmux's own pane menu is tmux's).
- Verified: `cargo check`, `npm test`. Keys and right-click not pressed in the app yet.

## 2026-11-16: OSC 52 clipboard writes
- Copying from nvim in tmux over ssh never reached the local clipboard (user report): xterm.js has no OSC 52
  handler, so the sequence was dropped. `ui/clipboard.js` handles it, and the Rust `copy` command pipes the text to
  `pbcopy` with `LANG` set (without it, a GUI app's pbcopy mangles non-ASCII: `é∫` became `√©‚à´`). Every selection
  (empty, `c`, `p`, `s`) goes to the clipboard, since macOS has no primary selection. Reads (`?`) are ignored, and
  invalid base64 / UTF-8 is dropped. xterm's OSC parser already takes BEL and ST and payloads up to 10 MB.
- Verified: `test/clipboard.test.js` (headless xterm: c / empty / p / cp, BEL and ST, 100 KB, invalid input, `?`),
  `cargo check`, pbcopy with and without `LANG`. Not run in the app or through tmux yet.

## 2026-11-14: debug capture
- Dev builds only (`cfg!(debug_assertions)`, via a Rust `dev` command): Cmd-Shift-D saves the window's pty output and current screen to `~/mathterm-debug-<time>.jsonl`;
  `test/replay.js` replays it into headless xterm and diffs (see dev.md). Rust `save_debug` writes the file.
  For the nvim stale-rows bug (plans.md), which doesn't reproduce here. Verified: captured nvim scrolling a
  vertical + horizontal split in the app, replay matched the app's screen. The user's capture then showed
  that bug comes from tmux's own pane grid, not mathterm (plans.md).

## 2026-11-14: smoother scrolling (WebGL renderer, transform-placed overlays)
- Scrolling a chat with lots of math was choppy (user report). Measured first: auto-detect's scan is
  ~0.4-0.8 ms per frame (headless, 120x40-200x60), so the cost is in drawing.
- xterm now uses `@xterm/addon-webgl` instead of its DOM renderer, which rebuilt every row as spans on each
  scroll step, on the main thread with the overlays. On WebGL context loss it disposes and xterm falls back
  to the DOM renderer.
- Auto-detect overlays are placed with `transform: translate()` (`moveTo`) instead of `left`/`top`, so moving
  reused overlays while scrolling needs no layout. Unmoved overlays aren't touched.
- Redrawn text in joined rows now gets the same `letter-spacing` correction as reflowed lines (`textStyle`):
  WebGL rounds the cell width to device pixels, so the font's advance can drift off the grid.
- `"renderer": "dom"` in config.json keeps the DOM renderer. User report (nvim, mouse-wheel scrolling):
  rows sometimes drawn stale, the same line repeated down the window; selecting them redraws them right and
  copying gives the right text, so the buffer is fine and it's a drawing bug. First seen with this build,
  so WebGL is suspected but not proven. Not reproduced: nvim against headless xterm (buffer always matches a
  `:redraw!`, `--clean` and the user's config), and in the app with timed and synthetic-wheel scrolling.
- Verified: `npm test`; screenshots of `mdv demo.md` (matches docs/demo.png) and auto-detect output scrolled
  after drawing (reused overlays land on their rows); a probe confirmed the WebGL canvas is active.
  Not measured in-app: the actual frame time while scrolling.

---
**v0.1.2 released 2026-11-13** (commit `cb369e0`): everything below.

---

## 2026-11-13: inline math wrapped mid-sentence
- A soft-wrapped line with math and text left any match straddling the edge raw. Now the whole logical line
  is reflowed: one overlay over its rows, text runs and math in a `pre-wrap` flow at the line's width, the
  browser re-wraps it (`reflow` in `findIn`, `makeReflow`). Also fixes words the terminal split at the edge
  (`f` / `or`) staying split. Falls back to source if the flow needs more rows than the source.
- Text runs shared with `joinRows` (`cellStyle`, `pushRun`, `runSpan`). Reflowed text gets `letter-spacing`
  so the font's advance matches the cell width.
- Verified: 4 new tests (the todo test now passes) and a screenshot at 520px wide (`$\frac{hc}{\lambda}$`
  and `$\sum..$` straddling the edge, prose re-wrapped). Not covered: programs that wrap with real newlines
  (Claude Code).

## 2026-11-13: auto-detect test suite
- `npm test`: `test/automath.test.js` (node:test, `@xterm/headless` dev dependency) runs automath.js against
  a real xterm buffer. 34 tests on current behavior (delimiters, fences, cursor row, wide chars, raw
  spans, joining, growing/centering, blocks, stray `$$` closers, soft wraps, tmux panes, tables, `unstrip`,
  `splitCells`, `cellHtml`, ignore list) plus 6 `todo` tests for known bugs from plans.md.
- Found while writing it: multi-row `$$` block tex keeps each row's trailing blanks (`a + b      ...  = c`).
  Harmless to KaTeX, but it's in the cache key.

---
**v0.1.1 released 2026-11-13** (commit `ff90a77`): everything below.

---
## 2026-11-13: key repeat
- Holding a letter opened macOS's accent picker instead of repeating (WebKit press-and-hold). `main.rs`
  registers `ApplePressAndHoldEnabled = NO` in the app's registration domain before the app starts
  (in-memory only; a `defaults write dev.mathterm ...` still wins).

---
**v0.1.0 released 2026-11-13** (commit `8cc9731`): everything below.

---

## 2026-11-12: math in Claude Code's box-drawn tables
- A table row with two math spans (`│ $\mathbf{f}$ │ ... $\rho\mathbf{g}$ │`, user screenshot) was joined
  into one overlay, so the `│` between the cells was redrawn shifted left. `joinRows` now never joins
  matches across a `│`. Verified by screenshot (box table row, plain row with two matches still joined).
- Same screenshot: `\underbrace{..}_{\text{..}}` labels rendered inline beside empty braces. Claude Code read the
  `}_{ .. }_` pairs as `_italic_` and dropped every `_`, and `\,` became `,`. `unstrip` now puts `_` back
  before a group right after `\underbrace{..}`, and `\,` for a comma beside `\times` / `\cdot`.
- A `$$` block whose rows soft-wrapped was joined with spaces (`\und erbrace`), failed to parse and stayed raw.
  Wrapped continuation rows now join with no space.
- Verified: unit check of `unstrip`, screenshot of the user's exact text (wrapped at 900px wide).

## 2026-11-12: tmux / editor vertical splits
- With a tmux split, `$$` blocks went raw (user screenshot): their rows also held the border and the other
  pane, so no row was "only `$$`". And the other pane's visible cursor (a shell prompt on row 0) marked
  row 0 as being edited, so its math stayed raw too.
- `paneRanges` finds full-height vertical borders (a column of `│` on all but ~3 rows) and `findIn` scans
  each pane as its own column range: own fence/block/table state, cursor only counts in its own pane.
  `grow` keeps rows taken per pane, `joinRows` groups per pane, `centerDisplay` centers within the pane.
- Inside a pane, a row whose text reaches the pane's last column (within one: tmux may break on a space)
  continues on the next row. tmux and nvim break lines there with cursor moves, not soft wraps.
- Verified by screenshot with tmux (math on row 0 next to the other pane's cursor, a multi-row block, a
  one-line block, a long display line wrapped in the pane) and without a split (no change).
- Limits: only full-height borders, so a vertical border inside one half of a top/bottom split isn't seen.
  Inline math wrapped mid-sentence at the pane edge stays raw, as at the window edge.

## 2026-11-12: matrices under nvim's conceal
- In normal mode nvim conceals markdown escapes (`\\` shows as `\`, `\{` as `{`), so a `bmatrix` arrived with no
  row breaks and rendered as one row (user screenshot; fine in insert mode, where conceal is off). `unstrip`
  now restores `\\` for a lone `\` before whitespace inside matrix-like environments (`ROWS_ENV`: matrix
  variants, `cases`, `aligned`, `align`, `array`, `gathered`, `split`, ...). Claude Code strips the same escape.
- Braces (`\{1, \ldots, m\}` -> `{1, \ldots, m}`) still can't be repaired: `{..}` is also plain grouping.
  The nvim-side fix is `conceallevel=0` for markdown.
- Verified: unit test of `unstrip` and a screenshot of the concealed matrix.

## 2026-11-12: `autoDetectTables` config
- `"autoDetectTables": false` turns off auto-detected tables (user wants nvim plugins to draw them); math in
  table rows is still typeset. Default on.

## 2026-11-12: gap with math at the row's end, nvim typing flicker
- `joinRows` skipped rows whose *last* match ends the row, so text between two matches kept its gap
  (`$X_n$ depends on $X_{n-1}, \dots, X_0$`, user screenshot). Now only a lone match at the row's end is
  skipped. Verified by screenshot.
- Typing in nvim on a line with math flickered: nvim hides the cursor during every redraw, and since the
  scroll-flicker fix a hidden cursor meant "no editing row", so a paint mid-redraw typeset the line for a
  frame. Now the row the cursor hid on still counts as the editing row for `HIDE_GRACE` (300 ms), after which a
  rescan typesets it (Claude Code keeps the cursor hidden). Not yet verified in nvim.
- Shot hook deletes a stale `$MATHTERM_SHOT.ready` at startup: a failed run's shell can outlive the app and
  touch it later, making the next run with the same path shoot immediately.

## 2026-11-12: display math centered on the window
- `centerDisplay` in `automath.js`: auto-detected display math (multi-row blocks, one-line `$$..$$`, wrapped
  lines) is centered on the window like `mdv`'s, when its rows (grown ones included) hold nothing else.
  A line-number gutter may sit to the left; the math is centered in the rest. Otherwise (a split, text
  beside `$$..$$`) it keeps its source position, since the overlay is opaque.
- Verified by screenshot with `cat` (block, one-line, indented list block, shared row, wrapped line) and nvim.

## 2026-11-12: markdown tables in auto-detect
- `tableAt` in `automath.js`: same rules as `mdv` (a row with `|`, a `TABLE_SEP` row, then rows while they
  contain `|`), with an editor's line-number gutter taken from the separator row. Drawn by `makeTable` as an
  HTML table over exactly its source rows: the header takes the header and separator rows, then one row per
  body row, borders on cell edges (`--dim`). Scaled down if it doesn't fit.
- Cells: `splitCells` (no split inside `$..$`, `` `..` `` or on `\|`), `cellHtml` (math, code in the theme's
  yellow like `mdv`, bold, italic, strikethrough).
- Cursor anywhere in the table shows the whole table as source. A soft-wrapped row leaves it as source.
- Verified by screenshot with `cat` and nvim (`set number`), including alignment, math and fractions in
  cells, an escaped `\|` line and `a | b` staying text. `docs/nvim.png` regenerated (shows the table).

## 2026-11-12: Cmd-F find
- Find bar (`@xterm/addon-search`, vendored like the other addons): incremental, Enter / Shift-Enter to
  step, Esc to close, match count. The addon marks the active match by *selecting* it, and the selection
  is drawn over its decorations; with focus in the find box that's the inactive selection, so its color
  is set to the active-match orange while the bar is open.
- Cmd-W (close window) and Ctrl-Cmd-F (full screen) come from Tauri's default macOS menu (File, View);
  xterm doesn't consume Cmd combos, so they reach it. Not pressed in testing (no keyboard in shot mode).
- Fn-F: the web view takes the key before macOS can map it to the menu's Enter Full Screen, and WebKit
  doesn't expose Fn to the page (a JS `getModifierState('Fn')` check never fired). `fn_f_fullscreen` in
  `main.rs` installs an AppKit local key monitor that toggles full screen on Fn-F and swallows the key.
- Ctrl-D not closing was the user's zsh, not mathterm: vi mode binds `^D` to `list-choices` in viins.
  `bindkey -M viins '^D' delete-char-or-list` restores exit-on-empty-line. Shell exit does close its window
  (checked with `exit`).

## 2026-11-12: Cmd-N new window, focus on launch
- One shell per window: `Session` is a map keyed by window label, and `write`/`resize`/`foreground` act on
  the calling window. Output is sent with `emit_to` to its own window, and the frontend listens through
  `getCurrentWebviewWindow().listen` (a global `listen` also receives events sent to other windows).
- A shell exiting closes only its window (the app quits after the last one); closing a window drops its
  pty, which hangs up the shell. New windows cascade 24px down-right from the current one.
- Gotchas: `capabilities/default.json` listed only `"main"`, so new windows couldn't call `start` (no shell,
  no error shown); now `"*"`. New windows need `background_throttling(Disabled)` like the config's window,
  or an off-screen window stops painting while another exists (broke shot mode).
- The terminal takes focus on launch and when the window regains focus.
- Verified with a temporary hook opening a second window in shot mode: two shells on separate ttys, and
  the main window shows only its own output. Cmd-N itself and closing windows weren't exercised.

## 2026-11-12: real Mac app
- `npm run app`: `tauri build` (`.app` bundle only) and copy to `/Applications`. Ad-hoc signed
  (`signingIdentity: "-"`), so it runs on this machine; distributing it would need a Developer ID + notarization.
- `mdv` ships as a resource (`Contents/Resources/bin`). Release builds put that on PATH; debug builds keep
  the source tree's `bin/` so edits apply without a rebuild.
- `LANG=en_US.UTF-8` when unset: apps started from Finder get no LANG and zsh/nvim fall back to ASCII.
- **Release-only CSP bug:** Tauri adds hashes for the page's inline `<style>` to the CSP in release builds,
  and with hashes present browsers ignore `'unsafe-inline'`, so the `<style>` elements xterm creates at
  runtime were blocked (black Times text, broken KaTeX). `dangerousDisableAssetCspModification: ["style-src"]`.
  Dev builds don't do this, so check `npm run app` output after touching styles or the CSP.
- Icon: `make_icon.py` also writes `icon.icns` (via `iconutil`).
- Verified with the release binary under `env -i` (Finder-like env): bundled `mdv` found, LANG set, UTF-8
  and math render.

## 2026-11-11: lineHeight config, lone-row overflow, README screenshots
- `"lineHeight"` in config.json (default 1.2).
- Auto-detect: one-row inline math may overflow its row by 10% (`LONE_OVERFLOW`) when neither neighbor row
  has math. KaTeX's parens are taller than a text row, so at 1.0 even `f(x)` shrank to ~0.86. With math on a
  neighbor row it stays at `INLINE_OVERFLOW` (1.0): a global 1.1 made `\frac{a}{b}` collide with the `\sum^n`
  on the next row, and the lower overlay's background clipped it. `mdv` keeps 1.0.
- README: Claude Code screenshot (`docs/claude-code.png`, taken by the user), regenerated `demo.png`/`nvim.png`.
- `shot:docs` nvim shot was blank: `.ready` was touched before nvim started, so the capture beat nvim's
  first draw. Now `(sleep 3; touch ...) & disown; nvim ...`. Gotcha: `&!` doesn't work there; the INIT
  is typed into interactive zsh, which history-expands the `!`.

## 2026-11-11: close gaps after inline math
- **Joined rows** (`joinRows`/`makeJoined` in `automath.js`): on a row where one-row matches are followed by
  more text, one overlay covers it from the first match to the end of its text (or a `│` split). Each
  formula is drawn at its fitted width and the text between and after is redrawn right behind it, with each
  cell's colors, bold/italic/underline/dim. Real cells stay underneath for selection and copy. Rows with
  nothing after the math keep the per-match overlay.
- `grow()` checks rows above/below from the row's leftmost match, since later math on a joined row shifts left.
- **KaTeX font bug (older than this):** KaTeX's `@font-face` fonts load lazily on first use, so overlays built
  before that were measured with fallback glyphs and kept the wrong size (they're cached). WebKit here never
  fires `loadingdone`. `renderer.js` now loads every KaTeX face at startup (`katexFonts`); auto-detect rebuilds
  its overlays when that resolves. Before, the error just disappeared into the gaps.
- Gotcha: redrawn text needs `white-space: pre`; `nowrap` strips each run's leading space.
- Verified by screenshot: `\operatorname{Re}(s) = 1`, `\mathbb{C}`, `\sigma`/`\gamma` mid-sentence and colored/bold/
  italic text after math all sit flush.

## 2026-11-11: scroll flicker, `\cmd!` unescape
- Cursor-row skip only applies while the cursor is visible (DECTCEM `?25h/l`, tracked by a CSI handler since
  xterm doesn't expose it). TUIs like Claude Code hide it while redrawing, so their rows no longer flip raw.
- Scan runs synchronously in `onRender` (inside xterm's paint frame) instead of the next rAF, so overlays
  never lag scrolled text by a frame.
- Overlays are keyed without position and moved on scroll instead of rebuilt.
- Fence state starts from up to 200 rows above the viewport (`FENCE_LOOKBACK`; normal buffer only).
- **`$$` pairing (the actual cause in the user's screenshot):** the viewport's top row was the *closing* `$$` of a
  block that started off-screen. It paired with the next opener, shifting every pair below: prose was
  taken as block bodies (KaTeX rejects them, so raw) and the real bodies were skipped. `pairBlocks` now
  pairs both ways (first `$$` as opener, or as a stray closer) and keeps the pairing whose bodies parse.
- `\sin!` / `O!` -> `\sin\!` / `O\!` (`unstrip`): Claude Code drops the backslash of `\!`.
- Verified by screenshot: hidden-cursor row typeset, `\sin!\left(` renders without "!", and a recreation of
  the user's screen (alt screen, viewport starting inside a block) renders every block and inline span.
- Seen, not fixed: glyphs of the source text can overhang the overlay's left edge by ~1px (a faint bar left
  of an indented block).

## 2026-11-11: auto-detect ignore list
- `autoDetectIgnore` globs in config.json (default `*.tex`, `*.sty`, `*.cls`: LaTeX sources usually have a PDF
  next to them). Matched against the foreground process's arguments and the window title. The status bar
  says "auto math paused for hw7.tex" when it kicks in.
- New Rust command `foreground` (cached `ps` lookup of the pty's foreground process group).
- Verified: identical content in `notes.tex` stays raw in nvim, and `notes.md` is typeset.

## 2026-11-11: README leads with auto-detect
- Auto-detect is the main feature. OSC 7777 is effectively `mdv`'s private channel (nothing else sends it),
  so the README now presents `mdv` + OSC 7777 as an add-on for exact layout. New lead screenshot
  `docs/nvim.png` (nvim editing `demo.md`); `npm run shot:docs` produces both images.
- Direction: build new features on auto-detect. Keep OSC 7777 for what detection can't do (exact layout
  in `mdv`, `raw` spans for `mdv`'s code, resize-proof `rule`s), but don't extend it. If it ever needs to
  shrink: `mdv` could drop `draw`/query, print plain `$..$` with blank rows around display math for
  detection to grow into, and remove ~200 lines of decoration code. The cost is gaps after inline math.

## 2026-11-11: color schemes, zoom
- `ui/themes.js` with `default` and `catppuccin-mocha`. Config file selects one, or supplies a custom ITheme.
  All self-drawn UI (math overlays, rules, status bar, auto-detect colors) follows the theme via CSS variables.
- Cmd-+ / Cmd-- / Cmd-0 zoom, re-laying out math at the new cell size.
- Single shared key handler (`keyBindings`); auto-detect's toggle moved onto it.
- Shot hook: waits for `$MATHTERM_SHOT.ready`; INIT typed 1.5s after the shell starts (see [dev.md](dev.md)).
- Verified with screenshots: Mocha colors on `mdv demo.md`, and font size 20 via config (the same
  `setFontSize` path the zoom keys use). The keys themselves were not exercised (no keyboard in shot mode).

## 2026-11-11: less cramped
- Terminal `lineHeight: 1.2` (was 1.0): more air between text rows, and taller rows give math more height
  without taking extra rows. All sizing reads the cell size from the DOM, so nothing else changed.
- Math that grew into neighboring rows keeps `GROW_MARGIN` (0.25 row) clear at top and bottom, so it no
  longer touches the surrounding text.
- **Inline math is fitted by ink height, not line box** (`inkBox`/`fitInk` in `renderer.js`). KaTeX's line box
  is ~22px even for a plain `x` (line-height 1.2), taller than a 19px row, so with the taller rows
  everything measured as "slightly tall": nested fractions stopped counting as tall and spilled into
  neighboring lines. The union of KaTeX's `.strut` rects is the exact height + depth. Inline math is now
  scaled so its ink fits its row (`INLINE_OVERFLOW` 1.25 -> 1.0) and centered by ink, not by box. Used by
  `measure()`, inline `draw`, and auto-detect overlays (multi-row `$$` blocks still fit by box).

## 2026-11-11: math grows into empty rows, soft-wrapped matches
- In Claude Code, display math is one `$$..$$` line between blank lines, so it got 1 row and rendered at
  ~1/3 size (user screenshot). Matches now grow into up to 3 empty rows above/below (`grow()`). Shared gaps
  are split so neighbors never overlap.
- Matches spanning soft-wrapped rows are detected when they're alone on those rows (long display lines).
- Tested with a Claude-Code-style transcript (`cat`): `\underbrace`, sums with limits, integrals and a
  wrapped display line all render near full size.

## 2026-11-11: auto-detect mode
- New `ui/automath.js`: typesets LaTeX found anywhere on screen, with no program cooperation. Verified with
  `cat demo.md` (inline, multi-row `$$` blocks, math in table cells; `$5`/`$10` untouched) and with
  `nvim --clean -c 'set number' demo.md`: line numbers are handled, math takes nvim's background, the
  cursor's row and a `$$` block containing the cursor show source.
- New `OSC 7777;raw;<len>`: `mdv` marks code spans and code-block lines literal, because its styled code has
  no backticks for auto-detect to recognize. Without it, `$x$` in code was typeset.
- Shot hook takes the capture at 6s (was 5s): `sleep 3` in `MATHTERM_INIT` plus shell startup could miss it.

## 2026-11-11: tables, syntax highlighting, clickable links
- **Tables:** GFM tables (header row + `|---|:-:|--:|` separator) render with box-drawing borders, a bold
  header and column alignment. Column widths use visible width: ANSI is stripped, and math counts as its
  measured cell width, which is why math is now sized before styling. Pipes inside math or code spans don't
  split cells. Tall math in a cell gets bordered spacer rows instead of blank lines.
- **Syntax highlighting:** fenced blocks with a language use pygments (`monokai`) if it's installed; otherwise
  a built-in highlighter colors comments (`#` or `//` and `/* */` by language), strings, numbers and common
  keywords. Blocks without a language keep the plain code color.
- **Links:** `[text](url)` is an OSC 8 hyperlink everywhere (iTerm2 supports these too). In mathterm the
  `(url)` suffix is dropped: hovering shows the URL in a status bar and Cmd-click opens it (`open_url` in
  Rust, http(s)/mailto only). Plain clicks still select text.
- Shot hook: resize moved to 2s in. Added `npm run shot:docs`.
- Bug hit along the way: `const status` shadowed `window.status`, WebKit threw, and the terminal was blank.

## 2026-11-11: rough edges: tall overlap, rules, screenshots
- **Tall inline math vs. re-wrapped text:** `place()` checks the rows above/below for text under the math
  (`rowFree`) and falls back to the 1-row size if either is occupied. Re-checked on every resize, so it
  regains full size when the window widens again.
- **Rules:** new `OSC 7777;rule;<h1|hr>`. The terminal draws a full-width line and re-places it on resize.
  `mdv` uses it for the h1 underline and `---`.
- **Centering bug:** `.math` relied on `display: flex`, which xterm's inline `display: block` overrode, so
  inline math sat at the top of its row and only spilled downward. Overlay content is now absolutely
  positioned and centered with `translate(-50%)`.
- **`npm run shot` reliability:** shots failed when the window got covered (e.g. clicking away while working).
  Disabled background throttling. Shot mode now parks the window off-screen, never activates the app,
  and no longer calls `set_focus`.

## 2026-11-11: tall inline math, resize re-placement
- **Fixed fraction shrink bug.** Drawing scaled with `scrollWidth/Height`, which also counts KaTeX's hidden
  MathML copy. WebKit lays that copy out taller for fractions, so they rendered at ~0.6x even though they fit.
  Drawing now uses `getBoundingClientRect`, like `measure()`. Simple fractions render at full size in one row.
- **Tall inline math:** if the scale would still drop below 0.85 (nested fractions, `\sum` with limits), the
  terminal reports `rows = 3` and `mdv` adds a blank line above and below that line.
- **Resize:** each drawn expression is stored with a marker on the first row of its logical line plus a
  column offset. On `term.onResize` every decoration is re-placed at `row = offset / cols`,
  `x = offset % cols`, so inline math follows its text when lines re-wrap. Display math is re-centered.
  Expressions whose marker has left the scrollback are dropped.
- `mdv` no longer pads display math with spaces (the terminal centers it). Padding was real cells that would
  wrap on narrow windows.
- Added `MATHTERM_SHOT_SIZE`. Verified at 900 and 380 px wide.

## 2026-11-11: markdown styling in mdv
- `mdv` styles headings (h1 magenta with a rule, h2+ blue), bold, italic (`*` and `_`, but not snake_case),
  strikethrough, inline code, fenced code blocks (fences dropped, indented), lists (`•`), quotes (`│`),
  horizontal rules, links (`text (url)`) and images (`[image: alt]`).
- Code spans and code blocks are never math (`` `$x$` `` stays code).
- It now also styles in other terminals, leaving math as LaTeX source there. Redirected output is still unchanged.
- Display math reuses the source's line breaks, so there are no extra blank lines around `$$..$$`.
- `npm run shot` captures by window id (`-l`, via `objc2` for `windowNumber`) after focusing the window.
  The `-R` rect capture had picked up the app switcher and other windows.
- Demo and `docs/demo.png` updated to show every style.

## 2026-11-11: inline overflow, README
- Inline math may now spill 25% past its row (`INLINE_OVERFLOW` in `renderer.js`) before shrinking, so
  superscripts like `e^{i\pi}` render at text size. Fractions still shrink (~0.6x); see plan 1.
- `npm run shot` raises the window (always-on-top) before capturing. Without it the window could open
  behind other apps, and `screencapture -R` would grab whatever was on top.
- Added `README.md` and `docs/demo.png`. Added an inline fraction line to `demo.md`.

## 2026-11-11: ported Electron -> Tauri
- Replaced `main.js` / `preload.js` with `src-tauri/src/main.rs` (`portable-pty`). Dropped `electron` and `node-pty`
  (and the `spawn-helper` chmod workaround).
- Frontend moved to `ui/`. Libraries are vendored there because Tauri serves a single directory.
- Shell spawn is now triggered by the frontend (`start`) with its real size instead of a fixed 80x24.
- `npm run shot` now captures only the window rect (the Electron version used `capturePage`).
- Verified: the size query round-trips (display `\int..` measured 11 cols vs 18 guessed), and the demo renders the same in WebKit.

## 2026-11-11: measured sizing
- Added the query/reply step: the terminal renders KaTeX into a hidden probe and reports its size in cells.
  This replaced the length-based guess, so inline math has no gaps.
- `draw` now carries an explicit `i|d` mode (it used to be inferred from `rows > 1`).
- Display math is centered by `mdv` padding the line (width is now exact).
- `mdv` only renders when stdout is a tty, so `mdv f.md > out` stays clean.
- `mdv` rewritten as a single tokenize pass, with tests on a fixed sizer.

## 2026-11-11: initial draft
- Electron + xterm.js + node-pty + KaTeX, OSC 7777 draw with sender-guessed sizes, `mdv`.
