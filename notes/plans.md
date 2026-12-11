# Plans / known issues

Roughly in priority order:

## Terminal basics

- **tmux split windows: fixed for side-by-side panes** (see [changelog.md](changelog.md)). Left: vertical
  borders inside one half of a top/bottom split and fences/blocks across a horizontal split (rows above and
  below a `─` border are still one column range).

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
  4. *Fixed costs per scan:* the 200-row fence lookback (`translateToString` per row, normal buffer only),
     `pairBlocks` run twice, and `grow`/`centerDisplay` reading neighbor rows. Small each, but paid on every frame.
  5. ~~*Moving overlays.*~~ Done: placed with `transform` (2026-11-14). xterm itself now renders with WebGL.
  6. *DOM weight.* Each overlay is a full KaTeX tree. A long chat with many equations on screen means
     thousands of nodes repositioned per scroll step.
- Budget: a scan should stay well under a frame (~2-3 ms) on a full-screen window, so a scroll frame
  with no new equations costs nearly nothing.

## Auto-detect: remaining work

The mode exists (see [auto-detect.md](auto-detect.md)). Still to do:

- **Scroll flicker in Claude Code: fixed for `$$` blocks cut off at the top** (see [changelog.md](changelog.md)). Still open: a
  block cut off at the top shows its partial body raw; a `\[` block whose `\[` is off-screen; on the alt
  screen there's no scrollback to recover fence state from.
- **BUG (user report, screenshot): Claude Code strips backslash escapes before punctuation.** Its markdown
  renderer treats `\,` `\!` `\;` `\{` `\}` `\\` as escapes, so `\sin\!\left(` arrives as `\sin!\left(`, and
  `\frac12 s(s-1)\,\pi^{-s/2}` arrives as `...(s-1),\pi...` (rendered as a literal "!" and ","). This answers the
  open question about Claude Code: text-mode `$..$` and `$$..$$` survive, but punctuation escapes don't.
  `\cmd!` is now restored to `\cmd\!`. `\underbrace{a}{b}` (its `_` eaten as `_italic_`) gets its `_` back, and `,` beside
  `\times`/`\cdot` becomes `\,`. `\,` `\{` `\\` are left alone (`,\alpha` and `{x}` are often meant
  literally). Worth asking whether Claude Code can be told not to unescape inside math.
- **Gaps after inline math: fixed by joined rows, and by reflow on soft-wrapped lines** (see [changelog.md](changelog.md)).
- **Claude Code, partly verified** (user screenshot): one-line `$$..$$` display math survives its markdown
  rendering with backslashes and `_` intact. Still unchecked: inline `$..$` and `\(..\)`. In that sample the
  model wrote inline math as Unicode (`Yₙ`) rather than LaTeX.
- **Code without fences.** TUIs that render code blocks without backticks (Claude Code included) give no hint,
  so `$var$`-like text inside them can be typeset. Possible heuristic: skip rows whose cells share a
  code-block background color.
- **Tight fit.** Inline math with text directly above and below has only its row.
- Stacked equations with no blank row between them get no extra room and stay small. Wrapped inline math
  (sharing rows with prose) is still skipped.

## Smaller items

1. **Line wrap.** Auto-detect: fixed for soft wraps (reflow, see [changelog.md](changelog.md)). Not handled:
   programs that wrap with real newlines (Claude Code's own wrapping), where `$x+` / `y$` never match.
   Untested there.
2. **Selection / copy.** Copying a math region yields spaces. Could put the LaTeX source on the clipboard.
3. Later: tabs/splits.
4. Linux support: see [cross-platform.md](cross-platform.md).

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
