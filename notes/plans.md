# Plans / known issues

What a general-purpose terminal still needs, with a roadmap: [gap-analysis/README.md](gap-analysis/README.md) (2026-12-24).
Its "0.2.1" list is done.

Roughly in priority order:

## Terminal basics

- tmux split windows: done, nested splits included (see [changelog.md](changelog.md)). Left: borders that aren't plain
  `│` / `─` lines (`pane-border-lines double` / `heavy`, `pane-border-status`).

## Performance

- **Not ours: stale rows in nvim while mouse-wheel scrolling** (user report), the same line repeated down the
  window. A Cmd-Shift-D capture showed nvim was inside tmux, and replaying it reproduces the screen exactly:
  tmux itself redraws the pane with the repeated rows (`⎋[H   50⎋[112X` four times), so they were in tmux's
  own grid before mathterm saw them. Likely cause: `default-terminal "xterm-256color"` in the user's
  tmux.conf (tmux's FAQ: inside tmux, TERM must be `tmux`/`screen`-based). Suggested `tmux-256color`; not
  confirmed, since a detached tmux with the same configs didn't reproduce it with scripted scrolling.

- **Scrolling, measured 2026-12-09** (see [changelog.md](changelog.md)): no late frames and `scan()` at 1-3 ms
  in nvim, tmux and scrollback with math on a 1700x1050 window; the 60fps cap was the visible part and is
  lifted. What's left is step size, which the programs choose: tmux copy-mode scrolls 5 rows per wheel report,
  nvim 3. Not measured: a real Claude Code chat, and building many new overlays per frame.
- **User report: scrolling a Claude Code chat with LaTeX is noticeably slower** than without it. The costs
  below are still hypotheses, and the measurement above found none of them over budget.
- Likely costs, in rough order (all hypotheses until measured):
  1. *Scan blocks the paint.* `scan()` now runs synchronously in `onRender` (so overlays never lag the text),
     so every scroll frame pays for the whole scan before it can paint. The queued rAF scans from `onScroll` /
     `onCursorMove` ran a second full scan in the same frame; fixed 2026-12-11 (`queueScan` waits a frame and
     skips if a render's scan came first).
  2. *Layout thrash when overlays are built.* Each new overlay is inserted and then measured
     (`getBoundingClientRect` in `fitInk`/`inkBox`/`makeJoined`/`makeTable`), forcing a synchronous layout per
     overlay. While scrolling, rows coming into view build several per frame. Fix: insert all new overlays
     first, then measure them all, then write all transforms (one layout instead of N). Could also cache the
     measured size per `tex` + cell size, since the same equation is measured again every time it scrolls
     back into view.
  3. *Reading every cell every frame.* `rowCells` calls `getCell`/`getChars` for every cell of every row
     (~10k calls on a large window), and `joinRows` again with `cellColor` for trailing text. Fix: cache each
     row's parsed result and reuse it while the row's text is the same (`translateToString` per row as
     the key is cheaper than per-cell reads), or only rescan rows xterm reports as changed (`onRender`'s
     `start`/`end`).
  4. *Fixed costs per scan:* the fence lookback (whole scrollback, first 40 columns) (`translateToString` per row, normal buffer only),
     `pairBlocks` run twice, and `grow`/`centerDisplay` reading neighbor rows. Small each, but paid on every frame.
  5. ~~*Moving overlays.*~~ Done: placed with `transform` (2026-11-14). xterm itself now renders with WebGL.
  6. *DOM weight.* Each overlay is a full KaTeX tree. A long chat with many equations on screen means
     thousands of nodes repositioned per scroll step.
- Budget: a scan should stay well under a frame (~2-3 ms) on a full-screen window, so a scroll frame
  with no new equations costs nearly nothing.

## Auto-detect: remaining work

The mode exists (see [auto-detect.md](auto-detect.md)). Still to do:

- **Blocks cut off at the top: done** where the rest can be read or guessed. Left, as it can't be known: on the
  alternate screen, a cut inside a `{..}` argument (stays source), or a lone bare ``` fence (taken as an opener).
- **BUG (user report, screenshot): Claude Code strips backslash escapes before punctuation.** Its markdown
  renderer treats `\,` `\!` `\;` `\{` `\}` `\\` as escapes, so `\sin\!\left(` arrives as `\sin!\left(`, and
  `\frac12 s(s-1)\,\pi^{-s/2}` arrives as `...(s-1),\pi...` (rendered as a literal "!" and ","). This answers the
  open question about Claude Code: text-mode `$..$` and `$$..$$` survive, but punctuation escapes don't.
  `\cmd!` is now restored to `\cmd\!`. `\underbrace{a}{b}` (its `_` eaten as `_italic_`) gets its `_` back, and `,` beside
  `\times`/`\cdot` becomes `\,`. `\{` is restored after `\left` etc. and around lists and conditions, and by color in
  editors. `\,`, a lone `{x}` and `\|` are left alone (often meant literally). Worth asking whether Claude Code can be told not to unescape inside math.
- **Gaps after inline math: fixed by joined rows, and by reflow on soft-wrapped lines** (see [changelog.md](changelog.md)).
- **Claude Code, partly verified** (user screenshot): one-line `$$..$$` display math survives its markdown
  rendering with backslashes and `_` intact. Still unchecked: inline `$..$` and `\(..\)`. In that sample the
  model wrote inline math as Unicode (`Yₙ`) rather than LaTeX.
- **Code without fences: done** for code blocks with their own background, and for shell variables side by side
  (`$HOME/$USER`). Left: a lone `$PATH$` with no fence and no background looks exactly like the math `$AB$`, and a
  code block filling the whole pane looks like an editor theme. The cost: `$x$` in a highlighted line stays source.
- **Tight fit.** Inline math with text directly above and below has only its row.
- Stacked equations with no blank row between them get no extra room and stay small.

## Images

The feature is in (see [changelog.md](changelog.md)). Left:

- **nvim at a "Press ENTER" prompt** (user wants this in a later version). It doesn't answer there, so images stop
  updating, and after 5 s their rows go until the prompt is dismissed. `nvim_get_mode` does answer (it's api-fast), but not
  through `--remote-expr`: it would take speaking msgpack-RPC on the socket.
- A new link's image takes up to a second to show: polling. Each poll starts `ps`, tmux and one `nvim` per nvim (20-30 ms in
  all), only while an nvim is running. An RPC connection would fix that too.
- After running the same `:colorscheme` again, the markers' color is lost: another terminal attached to that tmux session
  shows them as text (mathterm draws over them).
- ssh; nvim in a tmux started with `-L` / `-S`; links in the middle of a line; `![[wiki]]` links.
- `imgcat`, sixel and kitty graphics: `@xterm/addon-image` covers the first two (see
  [gap-analysis/1-protocols.md](gap-analysis/1-protocols.md)).

## Smaller items

1. Line wrap: done for soft wraps and for real newlines inside inline math (see [auto-detect.md](auto-detect.md)).
2. **Selection / copy.** Copying a math region yields spaces. Could put the LaTeX source on the clipboard.
3. Later: tabs/splits.
4. Linux support: implemented, not yet run on real hardware; open items in [cross-platform.md](cross-platform.md).

## Ideas (undecided)

- ~~**PDF viewer pane.**~~ Done as `bin/mathterm-pdf` (see [changelog.md](changelog.md)). Left: search, SyncTeX
  jumps, dark-mode inversion, ssh (the file must be local), tmux prefix + j/k also scrolling the PDF. Original notes:
- **PDF viewer pane.** Show a PDF beside the shell, reloaded whenever the file changes. The use case is
  `nvim hw7.tex` + `latexmk -pvc` with the PDF next to it (the same assumption behind the `*.tex` default in
  `autoDetectIgnore`), replacing VimTeX + Skim. Open question: worth it at all? It's a second feature next to
  auto-detect, and `open -a Skim foo.pdf` already covers most of it.
  - *Rendering:* an `<iframe>` on `convertFileSrc(path)` (Tauri asset protocol) gets WKWebView's built-in
    PDFKit viewer for almost no code, but it's macOS only: WebKitGTK has no PDF viewer (see
    [cross-platform.md](cross-platform.md)). pdf.js (a few MB) works everywhere and allows reloading while
    keeping the scroll position, search, and SyncTeX jumps.
  - *Trigger:* a custom OSC sequence, so `mathterm-open foo.pdf` is a tiny script that prints it (works
    over ssh only if the file is sent too), or a CLI that talks to the running app (single-instance plugin
    or socket).
  - *Needs:* the asset protocol enabled and scoped (`app.security.assetProtocol` in `tauri.conf.json`, plus the `protocol-asset` Cargo feature), a file watcher (Rust `notify` or
    polling mtime), and a split layout (overlaps with "tabs/splits" above).
