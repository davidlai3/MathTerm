# Auto-detect mode (`ui/automath.js`)

Works on any program's output (Claude Code, `cat`, nvim while editing). On by default; Cmd-Shift-M toggles.

- After every render, scroll, resize or cursor move (coalesced to one per animation frame), every viewport row is
  read cell by cell (with a string-index to cell-column map, so wide characters line up) and matched for
  `$..$`, `$$..$$`, `\(..\)`, `\[..\]` (no space just inside `$`, closing `$` not followed by a digit). Rows that are only `$$` or `\[` (optionally
  after an editor line number) open a multi-row block, up to 30 rows. The delimiters may share their rows with the math
  (`$$\begin{aligned}` ... `\end{aligned}$$`), but then it's only a block if the whole thing parses.
- **Position:** math on a row with text sits on that text's baseline (`textMetrics`), moved only as far as needed to
  keep its ink inside its room (`inkRoom`, `fitInk`). Ink and baseline come from KaTeX's `.katex-strut` elements
  (a class name KaTeX has renamed before: a test checks it). Math on rows of its own is centered in them.
- Inline math that would have to shrink is first rendered without `\dfrac` / `\dbinom` / `\displaystyle`
  (`drawMath`, `compact`).
- **Two layers:** every overlay's background is a separate element in `backLayer`, under all the math (`autoLayer`),
  so math reaching past its row isn't cut off by the next overlay. Overlays only center or grow over cells that
  have the source's background (`hasBg`).
- `\tag` is placed right after the equation. Automatic numbers (`align`, `equation`) aren't shown: KaTeX counts them
  per page, so they'd change while scrolling. `\label` is ignored.
- **Panes:** vertical `│` borders (tmux, editor splits), and on the alternate screen rows of `─` (tmux), split the screen
  into regions that are scanned separately, nested splits included (`paneRegions`, `findIn`). Inside a pane, a row
  reaching the pane's edge continues on the next row, unless that row starts indented (Claude Code's own break).
- **Past the window's edges:** with one pane, up to `MAX_BLOCK_ROWS` rows of scrollback above and below are read too,
  so a block reaching over an edge is drawn whole and clipped. Where nothing can be read above (alternate screen), a
  closing `$$` / `\]` whose rows up to the top look like math (`looksLikeMath`: an operator or command, no words) is
  a cut-off block (`cutBlock`); environments and `\left` opened off-screen are reopened (`reopen`).
- **Broken lines:** inline math spanning real newlines (Claude Code wraps its own text) joins up to `MAX_BROKEN` more
  rows if it parses and looks like math (`joinBroken`), then reflows within the width and indent of those rows. Line
  numbers stay visible.
- **Code:** ``` fences are tracked from the top of the scrollback (`fenceStep`). One with a language only ever opens, which also
  tells whether the screen started inside a fence. On a row with its own background (a TUI's code block, `onPanel`)
  only math with a command, `^` or `_{` is typeset.
- **Display math** is centered on the window when nothing else shares its rows (`centerDisplay`).
- **Growing:** a match may take up to `MAX_GROW` (3) empty rows above and below it (empty under its columns,
  not the cursor row, not another match). Display math uses all of them; inline math grows symmetrically so
  it stays centered on its text row. Grown math keeps `GROW_MARGIN` (0.25 row) clear top and bottom.
  A gap shared by two matches is split (upper gets floor(gap/2)), except display next to inline math takes all of it. This is
  what makes Claude Code's one-line `$$..$$` (between blank lines) render near full size instead of 1 row.
- **Soft wraps:** rows are joined with their `isWrapped` continuations before matching. nvim's wraps are cursor moves (no `isWrapped`): in a mostly line-numbered pane, an unnumbered row after a line, blank under its number gutter, is its continuation (gutter cut; the reflow hangs it by the gutter width). A match alone on its
  rows (a long display line) covers them full-width, keeping the source indent. An nvim number gutter doesn't count as
  text and stays visible. Any other wrapped line with
  math is **reflowed** (`reflow` in `findIn`, `makeReflow`): one overlay over all its rows holds the text (as
  styled runs) and the math in a `white-space: pre-wrap` flow at the line's width (whitespace across a row break collapsed to one space), so the browser re-wraps it
  at spaces. `letter-spacing` corrects the font's advance (canvas `measureText`) to the cell width. Math is
  fitted to one row. If the flow needs more rows than the source, the line stays source.
- A match becomes an absolutely positioned overlay covering the source's cells (plus grown rows), using the source cell's
  foreground/background (default palette, 256-color cube or RGB, honoring inverse). Math is scaled to fit,
  with inline allowed `INLINE_OVERFLOW`.
- Skipped: the cursor row, and any block containing it (so you can edit the source); rows inside ``` fences; matches inside `inline code` (odd backtick count before them);
  cells marked `raw`; anything KaTeX fails to parse (after one retry with `\<digit>` as `\\<digit>`: markdown
  renderers like Claude Code's print a matrix's `\\` row break as `\`); matches crossing `│` (editor splits).
- **Nothing hidden:** math that could show less than its source says stays source (`hidesText`, `MIN_SCALE`), since commands
  and diffs are read on screen before they're approved. When upgrading KaTeX, the test that tries all its commands
  says whether a new one hides its arguments.
- **Lost backslashes** (`unstrip`, `markBraces`): markdown escapes that Claude Code strips and nvim conceals are put back where
  the LaTeX, or for `\{` the brace's color, shows they were there. The other way round, `\\{F\\}` is read as `\{F\}` (`singleEscapes`).
- **Ignore list** (`autoDetectIgnore`, default `*.tex`, `*.sty`, `*.cls`): detection pauses while the
  foreground program's command line, or the window title, has an argument whose basename matches a glob.
  The terminal can't see which file an editor has open, so it asks: the Rust `foreground` command gets the
  pty's foreground process group (`process_group_leader`) and runs `ps -ww -o args=` only when that pid
  changes. The frontend asks 500ms after output (at most once per 500ms), so an idle window never asks. The title covers nvim's `:e` to another file when `set title` is on.
  Inside tmux the foreground is `tmux attach`, so `foreground` asks tmux (`list-clients`, matched on the pty's
  tty) for this client's active pane tty and reports that tty's foreground process group from `ps`. That runs on
  every check while tmux is in front. Only the default tmux socket is checked, not `-L` / `-S`.
  Limits: a file opened later without `set title` isn't seen. Output already printed (e.g. `cat x.tex`) is
  rendered again once the shell is back in the foreground. It pauses the whole screen, not regions.
- Overlays are keyed by position + tex + colors + cell size and diffed each scan. KaTeX HTML is cached by
  tex, so steady screens and blinking cursors cost only the row scan.
