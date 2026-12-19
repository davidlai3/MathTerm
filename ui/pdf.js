// PDF pane: `bin/mathterm-pdf file.pdf` (in a tmux pane, or anywhere) fills its pane with nothing but two markers,
// `[mathterm-pdf <id>]` at the top-left and `[/<id>]` ending at the bottom-right. Every render, this finds the
// rectangle between them and draws a pdf.js viewer over it. tmux only ever carries the text, so splits, zoom
// and window switches move or hide the viewer for free. The id only names a registration Rust resolves
// (`pdf_read` / `pdf_mtime`), so screen text can't open arbitrary files.
// Uses `term`, `invoke`, `flash`, `cellSize`, `keyBindings`, `isMac`, `mod`, `modKey` from renderer.js.

const PDF_TOP = /\[mathterm-pdf ([0-9a-f]{16})\]/g;

// Cell column of string index `i` in translateToString(true) of `line` (wide chars take 2 cells, 1 char).
function cellColumn(line, i) {
  let n = 0;
  for (let x = 0; x < line.length; x++) {
    const c = line.getCell(x);
    if (c.getWidth() === 0) continue; // second half of a wide char
    if (n >= i) return x;
    n += c.getChars().length || 1;
  }
  return -1;
}

// Marked rectangles on screen: [{ id, x0, y0, x1, y1 }], viewport rows, inclusive cells.
// Both markers must be visible (a pane partly off-screen or under a popup shows nothing).
function findPdfRects(buffer, rows) {
  const lines = [], texts = [];
  for (let y = 0; y < rows; y++) {
    lines[y] = buffer.getLine(buffer.viewportY + y);
    texts[y] = lines[y]?.translateToString(true) ?? '';
  }
  const out = [];
  for (let y = 0; y < rows; y++) {
    if (!texts[y].includes('[mathterm-pdf ')) continue;
    for (const m of texts[y].matchAll(PDF_TOP)) {
      const id = m[1], x0 = cellColumn(lines[y], m.index), end = `[/${id}]`;
      for (let y1 = y + 1; y1 < rows; y1++) {
        const j = texts[y1].indexOf(end);
        if (j < 0) continue;
        const x1 = cellColumn(lines[y1], j) + end.length - 1;
        if (x1 >= x0 + m[0].length - 1) { out.push({ id, x0, y0: y, x1, y1 }); break; }
      }
    }
  }
  return out;
}

// ---- viewers ----
// id -> { el, viewer, doc, task, mtime, loading, failed, fit, rect, dirty, saving, warnedMtime }. Kept while hidden
// (another tmux window), so switching back doesn't reload; destroyed when the registration goes away (the program
// exited). `dirty`: unsaved form edits.
const pdfViews = new Map();
const pdfRejected = new Set(); // ids on screen that aren't registered (e.g. `cat` of a file with a marker)
const pdfChecking = new Set();
let pdfLib = null; // { lib, PDFViewer, EventBus } once imported: nothing loads before the first registered marker
let pdfPoll = 0;

async function loadPdfLib() {
  if (!pdfLib) pdfLib = (async () => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'vendor/pdfjs/pdf_viewer.css';
    document.head.appendChild(css);
    const lib = await import('./vendor/pdfjs/pdf.min.mjs');
    globalThis.pdfjsLib = lib; // pdf_viewer.mjs reads it from here
    lib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.mjs';
    const { PDFViewer, EventBus } = await import('./vendor/pdfjs/pdf_viewer.mjs');
    return { lib, PDFViewer, EventBus };
  })();
  return pdfLib;
}

async function openPdfView(id) {
  pdfChecking.add(id);
  try {
    const mtime = await invoke('pdf_mtime', { id });
    const { lib, PDFViewer, EventBus } = await loadPdfLib();
    const el = document.createElement('div');
    el.className = 'pdf-view';
    el.innerHTML = '<div class="pdfViewer"></div>';
    term.element.querySelector('.xterm-screen').appendChild(el);
    const eventBus = new EventBus();
    const viewer = new PDFViewer({ container: el, viewer: el.firstChild, eventBus, textLayerMode: 0,
      annotationMode: lib.AnnotationMode.ENABLE_FORMS });
    const v = { id, el, viewer, eventBus, doc: null, mtime: 0, loading: false, failed: false, fit: true, rect: null };
    // Only form fields take pointer events (index.html). xterm's mousedown would preventDefault and take focus
    // back, so a click in a field stops here; a click on the terminal then returns focus to it.
    el.addEventListener('mousedown', (e) => e.stopPropagation());
    // Keys typed in a field stay out of the window's handlers (xterm only reads its own textarea).
    el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') term.focus();
      else if (modKey(e, 's')) { e.preventDefault(); savePdf(v); }
    });
    // xterm listens on its whole element: a paste in a field would also go to the pty, a right-click would focus
    // xterm's textarea. Clipboard events also stay with the field.
    for (const t of ['paste', 'copy', 'cut']) el.addEventListener(t, (e) => e.stopPropagation());
    el.addEventListener('contextmenu', (e) => { e.stopPropagation(); e.preventDefault(); }); // no WebKit menu either
    // Unsaved edits: pdf.js updates its storage on these same events. (Its onSetModified hook also fires when it
    // draws a checked radio group, and misses edits typed during a save.)
    for (const t of ['input', 'change']) el.addEventListener(t, () => { v.dirty = true; });
    el.addEventListener('click', (e) => e.target.closest('a') && e.preventDefault()); // Tab + Enter on a link would navigate the webview away
    pdfViews.set(id, v);
    placePdfViews();
    await loadPdf(v, mtime);
    if (!pdfPoll) pdfPoll = setInterval(pollPdfs, 1000);
  } catch (e) {
    pdfRejected.add(id); // not registered, or pdf.js failed to load: don't retry on every render
    if (!String(e).includes('not registered')) flash(`pdf: ${e}`, 4000);
  } finally {
    pdfChecking.delete(id);
  }
}

// (Re)load the file. On failure (latexmk mid-write) keep the old document; mtime isn't recorded, so the next
// poll retries.
async function loadPdf(v, mtime) {
  v.loading = true;
  try {
    const data = await invoke('pdf_read', { id: v.id });
    const task = (await loadPdfLib()).lib.getDocument({ data: new Uint8Array(data), isEvalSupported: false });
    const doc = await task.promise;
    if (!pdfViews.has(v.id) || v.dirty || v.saving) return task.destroy(); // closed, or a form edited, meanwhile
    const old = v.doc, oldTask = v.task, top = v.el.scrollTop, left = v.el.scrollLeft, scale = v.viewer.currentScaleValue;
    v.eventBus.on('pagesinit', () => {
      v.viewer.currentScaleValue = old ? scale : 'page-width';
      v.el.scrollTop = top;
      v.el.scrollLeft = left;
    }, { once: true });
    v.viewer.setDocument(doc);
    v.doc = doc;
    v.dirty = false;
    v.task = task;
    oldTask?.destroy(); // pdf.js 6: documents are freed through their loading task
    v.mtime = mtime;
    v.failed = false;
  } catch (e) {
    // a rebuild caught mid-write (pdflatex writes the catalog last) fails routinely: only a first load says why
    if (!v.doc && !v.failed) flash(`pdf: ${e.message || e}`, 4000);
    v.failed = true;
  } finally {
    v.loading = false;
  }
}

async function pollPdfs() {
  for (const v of pdfViews.values()) {
    if (v.loading) continue;
    if (v.el.hidden) continue; // other tmux window: a hidden reload would lose the scroll position (no layout)
    try {
      const mtime = await invoke('pdf_mtime', { id: v.id });
      if (mtime === v.mtime || v.saving) continue; // our own write: savePdf records its mtime
      if (!v.dirty) await loadPdf(v, mtime);
      else if (v.warnedMtime !== mtime) {
        v.warnedMtime = mtime;
        flash(`pdf changed on disk; unsaved form edits kept (${isMac ? 'Cmd-S' : 'Ctrl-Shift-S'} overwrites)`, 4000);
      }
    } catch (e) {
      // registration gone: the program exited. A missing file (rm + rebuild) keeps the old document.
      if (String(e).includes('not registered')) closePdfView(v);
    }
  }
}

// Cmd-S (Ctrl-Shift-S off macOS): write the filled-in form over the file (Rust writes only the registered path, atomically).
async function savePdf(v) {
  if (v.saving) return;
  if (!v.dirty) return flash('nothing to save');
  v.saving = true;
  v.dirty = false; // before saving: an edit typed meanwhile sets it again
  try {
    const bytes = await v.doc.saveDocument();
    v.mtime = await invoke('pdf_write', bytes, { headers: { 'x-pdf-id': v.id } });
    flash('saved');
  } catch (e) {
    v.dirty = true; // the edits still block reloads, and Cmd-S retries
    flash(`pdf: save failed: ${e.message || e}`, 4000);
  } finally {
    v.saving = false;
  }
}

function closePdfView(v) {
  pdfViews.delete(v.id);
  v.task?.destroy();
  v.el.remove();
  if (!pdfViews.size) { clearInterval(pdfPoll); pdfPoll = 0; }
}

// Every render: put each viewer over its rectangle, hide the ones not on screen, open new ones.
function placePdfViews() {
  const rects = findPdfRects(term.buffer.active, term.rows);
  if (!rects.length && !pdfViews.size) return;
  const [cw, ch] = cellSize();
  const shown = new Set();
  for (const r of rects) {
    const v = pdfViews.get(r.id);
    if (!v) {
      if (!pdfRejected.has(r.id) && !pdfChecking.has(r.id)) openPdfView(r.id);
      continue;
    }
    shown.add(r.id);
    const s = v.el.style, w = (r.x1 - r.x0 + 1) * cw;
    const widthChanged = !v.rect || v.rect.w !== w;
    v.rect = { ...r, w };
    s.left = `${r.x0 * cw}px`; s.top = `${r.y0 * ch}px`;
    s.width = `${w}px`; s.height = `${(r.y1 - r.y0 + 1) * ch}px`;
    v.el.hidden = false;
    if (widthChanged && v.fit && v.doc) v.viewer.currentScaleValue = 'page-width';
  }
  for (const v of pdfViews.values()) if (!shown.has(v.id)) { v.el.hidden = true; v.rect = null; }
}

// The visible viewer under cell (x, y), or null.
function pdfViewAt(x, y) {
  for (const v of pdfViews.values()) {
    const r = v.rect;
    if (r && x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) return v;
  }
  return null;
}

term.onRender(placePdfViews);
term.onResize(placePdfViews);

// Trackpad / wheel over a PDF scrolls it, instead of reaching tmux. Viewers have pointer-events: none so clicks
// still go to the terminal (tmux selects the pane).
window.addEventListener('wheel', (e) => {
  if (!pdfViews.size) return;
  const box = term.element.querySelector('.xterm-screen').getBoundingClientRect();
  const [cw, ch] = cellSize();
  const v = pdfViewAt(Math.floor((e.clientX - box.left) / cw), Math.floor((e.clientY - box.top) / ch));
  if (!v) return;
  v.el.scrollBy(e.deltaX, e.deltaY);
  e.preventDefault();
  e.stopPropagation();
}, { capture: true, passive: false });

// Keys while the PDF's pane is active (tmux puts the cursor in the active pane; mathterm-pdf parks it inside).
// They still reach the program, which ignores them. Cmd-S / Ctrl-Shift-S saves form edits and is consumed.
keyBindings.push((e) => {
  if (!pdfViews.size || (isMac && e.ctrlKey) || e.altKey) return false;
  const b = term.buffer.active, v = pdfViewAt(b.cursorX, b.cursorY);
  if (!v?.doc) return false;
  if (mod(e)) return modKey(e, 's') && (savePdf(v), true);
  if (e.ctrlKey) return false;
  const page = v.el.clientHeight - 40;
  const act = { j: () => v.el.scrollBy(0, 40), k: () => v.el.scrollBy(0, -40), ' ': () => v.el.scrollBy(0, page),
    b: () => v.el.scrollBy(0, -page), g: () => { v.el.scrollTop = 0; }, G: () => { v.el.scrollTop = v.el.scrollHeight; },
    '+': () => { v.fit = false; v.viewer.currentScale *= 1.1; }, '=': () => { v.fit = false; v.viewer.currentScale *= 1.1; },
    '-': () => { v.fit = false; v.viewer.currentScale /= 1.1; } }[e.key];
  act?.();
  return false;
});
