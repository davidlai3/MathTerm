# PDF viewer in a tmux pane: design (approved 2026-11-30)

**Why:** `nvim hw7.tex` + `latexmk -pvc` with the PDF in a tmux pane beside it, inside mathterm instead of
Skim. Seamless in tmux is the point. Must cost ~nothing until a PDF is shown.

**Approaches:**
- Placeholder pane + native overlay (picked): a tiny program fills its pane with markers; mathterm finds the
  marked rectangle each render and draws pdf.js over it. tmux only carries text, so splits, resize, zoom and
  window switches just work. Vector-sharp.
- Images through tmux (sixel/iTerm2 + `tdf`): needs `allow-passthrough`, smears on redraw, raster. Rejected.
- Native split pane in mathterm, outside tmux: sharp but not *in* tmux. Rejected (was the first plan).

**Design:**
- `bin/mathterm-pdf FILE` (bash): registers the file as `~/.cache/mathterm/pdf/<id>` (content: absolute
  path; id = 16 hex chars, random), clears its pane, draws `[mathterm-pdf <id>]` at the top-left and
  `[/<id>]` ending at the bottom-right cell, parks the cursor at the top-left cell, redraws on SIGWINCH,
  exits on `q` or Ctrl-C and removes the registration.
- mathterm, every render: finds marker pairs in the viewport (plain text search per row, independent of
  auto-detect's on/paused state) and positions a viewer over the rectangle between them. Not on screen
  (other tmux window, scrolled away) → viewer hidden but kept, so switching back doesn't reload.
- Security: pane text from any program can contain markers, so the id is only a key; Rust resolves it to a
  path via the registration file and only serves existing `.pdf` files. Text can't name a file.
- Rendering: pdf.js, imported on the first marker found; fit to the rectangle's width.
- Input, all handled by mathterm (state lives there, not in the program):
  - wheel/trackpad over the rectangle scrolls the PDF (not sent to tmux);
  - keys `j`/`k` (line), `space`/`b` (page), `g`/`G` (top/bottom), `+`/`-` (zoom) apply when the terminal
    cursor is inside the rectangle (= tmux's active pane is the PDF one). Keys still pass through to tmux;
    the program ignores them.
- Reload: poll mtime every 1s while a viewer exists; on change reload, keeping scroll position. Registration
  gone → viewer destroyed.
- Works without tmux too (the program's pane is then the whole window).
- Not now: search, SyncTeX, dark-mode inversion, ssh (file must be local), bundling `mathterm-pdf` on PATH.
