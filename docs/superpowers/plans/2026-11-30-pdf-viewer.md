# PDF in a tmux pane: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `mathterm-pdf hw7.pdf` in any tmux pane shows the PDF there, vector-sharp, reloading when it changes.

**Architecture:** The program draws marker text; `ui/pdf.js` finds the marked rectangle on every xterm render and positions a lazily loaded pdf.js viewer over it. Rust maps a registration id to a file and serves bytes and mtime.

**Tech Stack:** Tauri 2, xterm.js 6, pdfjs-dist 6 (`build/pdf.min.mjs`, `build/pdf.worker.min.mjs`, `web/pdf_viewer.mjs`, `web/pdf_viewer.css`), bash.

**Spec:** `docs/superpowers/specs/2026-11-30-pdf-viewer-design.md`

## Global Constraints

- Markers: top-left `[mathterm-pdf <id>]`, bottom-right `[/<id>]`; id matches `^[0-9a-f]{16}$`.
- Registration: `~/.cache/mathterm/pdf/<id>`, content = absolute path + newline.
- Nothing PDF-related loads until the first marker is found; mtime polling (1000 ms) only while a viewer exists.
- Rust serves only files whose registration exists and whose path is an existing regular file ending `.pdf` (case-insensitive).
- Marker search runs whether auto-detect is on, off, or paused.
- Keys pass through to the pty (bindings return `false`).

## Review Focus

- Other tmux pane text on the same rows, including wide (CJK/emoji) chars left of the marker: column must be the cell column, not the string index. Task 2 test.
- Half-written PDF mid-latexmk: load fails → keep old document, retry next poll (store mtime only after success). Task 3.
- `cat`-ing a file that contains a marker with an unregistered id: nothing shown, no error spam. Task 1 + Task 2 tests.
- Top marker visible but bottom one not (pane partially off-screen, tmux popup over it): viewer hidden. Task 2 test.
- Two PDF panes at once: two independent viewers keyed by id. Task 2 test.

---

### Task 1: Rust registration commands

**Files:** Modify `src-tauri/src/main.rs` (commands + `generate_handler!`).

**Interfaces:**
- Produces: `pdf_read(id: String) -> Result<tauri::ipc::Response, String>` (bytes → `ArrayBuffer`), `pdf_mtime(id: String) -> Result<u64, String>` (ms), both via `fn registered(dir: &Path, id: &str) -> Result<PathBuf, String>`; commands pass `$HOME/.cache/mathterm/pdf`.

- [ ] **Step 1:** `#[cfg(test)]` tests for `registered` with a temp dir: ok for a registered existing `x.PDF`; Err for id `../etc`, id of wrong length, unregistered id, registration pointing at a `.txt`, at a missing `.pdf`, at a relative path, at a directory `d.pdf`.
- [ ] **Step 2:** `cd src-tauri && cargo test registered` → FAIL.
- [ ] **Step 3:** implement; register commands.
- [ ] **Step 4:** `cargo test registered` → PASS.
- [ ] **Step 5:** commit `Add pdf_read / pdf_mtime commands`.

### Task 2: `bin/mathterm-pdf` and marker finding

**Files:** Create `bin/mathterm-pdf` (executable bash), `ui/pdf.js`, `test/pdf.test.js`.

**Interfaces:**
- Produces in `ui/pdf.js` (classic-script global): `findPdfRects(buffer, rows) -> [{ id, x0, y0, x1, y1 }]` (viewport-relative, inclusive cells; `buffer` = `term.buffer.active`). Bottom marker must be in a row below the top one, ending at column ≥ x0 + top marker length − 1; take the first such.
- Script: `mathterm-pdf FILE`; missing/non-PDF file → stderr, exit 1, no registration. Draw: `\e[?1049h\e[2J`, top marker at 1;1, bottom marker ending at `$LINES;$COLUMNS` (from `tput`/`stty size`), cursor to 1;1. `trap` WINCH redraw, EXIT/INT/TERM → leave alt screen, remove registration. Loop `read -rsn1 -t 1`; `q` exits.

- [ ] **Step 1:** tests (headless xterm + vm, like `clipboard.test.js`), writing escape output directly:
  - full-screen markers at 80x24 → one rect `{x0:0,y0:0,x1:79,y1:23}`.
  - tmux-like split: left half `hello 世界 │` text on every row, markers in columns 41..79 → `x0` = 41 cell column.
  - only top marker → `[]`. Two marker pairs side by side → two rects with their ids.
  - id `xyz` (not 16 hex) → `[]`.
  - script e2e: spawn `bin/mathterm-pdf` on a temp `.pdf` with `HOME` = temp dir under `script -q /dev/null` (pty), read ~200 ms of output, kill it: registration file existed with the realpath; output fed to a headless 80x24 term gives one rect; after kill, registration gone. Missing file → exit 1.
- [ ] **Step 2:** `npm test` → new tests FAIL.
- [ ] **Step 3:** implement (`translateToString(true)` per row, `indexOf('[mathterm-pdf ')`; map string index → cell column by walking `getCell(x).getChars()` only on hit rows).
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** commit `Add mathterm-pdf and marker detection`.

### Task 3: Viewer overlay

**Files:** Modify `package.json` (dep `pdfjs-dist`; `vendor` copies the four files to `ui/vendor/pdfjs/`), `ui/index.html` (CSS `.pdf-view { position:absolute; overflow:auto; z-index:6 }` inside `.xterm-screen`; load `pdf.js` after `automath.js`), `ui/pdf.js`; `tauri.conf.json` CSP only if the worker is blocked.

**Interfaces:**
- Consumes: Task 1 commands; Task 2 `findPdfRects`; renderer.js `term`, `invoke`, `flash`, `cellSize`, `keyBindings`.

Behavior:
- `term.onRender` + `term.onResize` → `findPdfRects`; for each id ensure a viewer `{ el, pdfViewer, mtime }` (no path in JS; Rust resolves the id), set `el` left/top/width/height from cells × `cellSize()`; viewers whose id isn't on screen → `el.hidden = true`.
- First viewer: inject `pdf_viewer.css`, `import('./vendor/pdfjs/pdf.min.mjs')` + `pdf_viewer.mjs`, set `workerSrc`; `getDocument({ data, isEvalSupported: false })`; `PDFViewer` with `textLayerMode: 0`, `currentScaleValue = 'page-width'` (reapply on rect width change).
- Poll (1 interval for all viewers): `pdf_mtime(id)` → changed → `pdf_read`, load, restore `scrollTop/scrollLeft` on `pagesinit`; record mtime only on success; first failure per id flashes once. `pdf_mtime` error with "not registered" → destroy viewer (`pdfDocument.destroy()`, remove `el`); stop polling when none left.
- Wheel: `document` capture listener; if pointer over a visible viewer's `el` box → `el.scrollBy(0, e.deltaY)`, `preventDefault()`, `stopPropagation()`.
- Keys: one `keyBindings` entry; if `term.buffer.active.cursorX/Y` (viewport-relative) lies in a visible rect and no modifier but Shift: `j`/`k` ±40px, `space`/`b` ± `el.clientHeight - 40`, `g`/`G` top/bottom, `+`/`-` scale ×/÷ 1.1. Always return `false`.

- [ ] **Step 1:** dep + vendor; `npm install`; `ui/vendor/pdfjs/` has the four files.
- [ ] **Step 2:** implement.
- [ ] **Step 3: screenshot, plain:** `pdflatex` a one-page sample with math into the scratchpad; `MATHTERM_SHOT=$PWD/shot.png MATHTERM_SHOT_SIZE=1200x700 MATHTERM_INIT="(sleep 4; touch \$MATHTERM_SHOT.ready) & $PWD/bin/mathterm-pdf <pdf>" npx tauri dev` → PDF fills the window.
- [ ] **Step 4: screenshot, tmux:** INIT = `tmux -L mtpdf -f /dev/null new 'nvim --clean <tex>' \; split-window -h '$PWD/bin/mathterm-pdf <pdf>'` (+ ready touch) → nvim left, PDF right, inside tmux borders. Then same with `\; resize-pane -Z` → PDF full window. Kill the `-L mtpdf` server after.
- [ ] **Step 5: reload:** INIT re-runs `pdflatex` on an edited tex 2s in; shot shows the new text.
- [ ] **Step 6:** `npm test`; commit `Add PDF viewer overlay`.

### Task 4: Docs

**Files:** `notes/architecture.md` (rows for `ui/pdf.js`, `bin/mathterm-pdf`, the registration scheme), `notes/plans.md` (idea → done; deferred items from the spec), `notes/changelog.md` (entry above the latest release marker), `README.md` (short "PDFs in tmux" section; add `bin/` to PATH).

- [ ] **Step 1:** write docs. **Step 2:** commit `Document mathterm-pdf`.
