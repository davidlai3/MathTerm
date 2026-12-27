// Images. Rows reserved for an image each hold a marker, `[mt-img <id> <row>/<rows>x<cols>]`: printed by
// `bin/mathterm-img`, or put into nvim as virtual lines (nvim-images.lua). Every render, this finds them and draws the
// image over them. tmux only ever carries the text, so splits, scrolling and window switches move or hide images for
// free, and a half-scrolled image shows the rows that are left. The id only names a file registered with Rust (images.rs),
// so screen text can't open arbitrary files.
// Uses `term`, `invoke`, `config`, `cellSize`, `flash`, `keyBindings`, `links`, `isMac` from renderer.js and `addLayer`, `paneRegions`, `rowCells`, `cellColor`, `moveTo`
// from automath.js.

const IMG_MARK = /\[mt-img ([0-9a-f]{8}) (\d{1,3})\/(\d{1,3})x(\d{1,4})\]/g;

function sameBackground(line, from, to) {
  const key = (cell) => (cell ? `${cell.getBgColorMode()} ${cell.getBgColor()} ${cell.isInverse()}` : '');
  const first = key(line.getCell(from));
  for (let x = from + 1; x < to; x++) {
    if (key(line.getCell(x)) !== first) { return false; }
  }
  return true;
}

// Images on screen, as runs of consecutive rows: [{ id, x, y, row, n, rows, cols, clip }] in viewport cells. `row`: the
// first row of the image that shows (from 0), `n`: how many, `clip`: the columns up to its pane's edge.
// A row counts only if its marker is whole and the rest of its box is blank and of the same background: a menu over an
// image hides those rows, the menu's own blank ones too.
function findImageRuns() {
  const b = term.buffer.active, marked = [];
  for (let y = 0; y < term.rows; y++) {
    if (b.getLine(b.viewportY + y)?.translateToString(true).includes('[mt-img ')) { marked.push(y); }
  }
  if (!marked.length) { return []; } // before paneRegions: this runs on every render
  const runs = [];
  for (const { xa, xb, ya, yb } of paneRegions()) {
    for (const y of marked) {
      if (y < ya || y >= yb) { continue; }
      const { text, col } = rowCells(b.getLine(b.viewportY + y), xa, xb);
      for (const m of text.matchAll(IMG_MARK)) {
        const [row, rows, cols] = m.slice(2).map(Number);
        if (row < 1 || row > rows || !cols) { continue; }
        const x = col[m.index], end = m.index + m[0].length;
        let i = end;
        while (i < text.length && text[i] === ' ') { i++; }
        if (i < text.length && col[i] < x + cols) { continue; }
        if (!sameBackground(b.getLine(b.viewportY + y), x, Math.min(x + cols, xb))) { continue; }
        const found = { id: m[1], x, y, row: row - 1, n: 1, rows, cols, clip: Math.min(cols, xb - x) };
        const above = runs.find((r) => r.id === found.id && r.x === x && r.rows === rows && r.cols === cols
          && r.clip === found.clip && r.y + r.n === y && r.row + r.n === found.row);
        if (above) { above.n++; } else { runs.push(found); }
      }
    }
  }
  return runs;
}

// ---- files ----
// id -> { url, w, h, mtime, failed, loading, changing }. `url` stays the last version that could be decoded; null once
// freed (releaseImages), with the size kept. `changing`: a newer mtime, seen once.
const imageCache = new Map();

// WebKit recognizes bitmaps by their bytes, but an SVG only by its type.
function blobUrl(bytes) {
  const start = new TextDecoder().decode(new Uint8Array(bytes, 0, Math.min(64, bytes.byteLength))); // drops a BOM
  const svg = start.trimStart().startsWith('<');
  return URL.createObjectURL(new Blob([bytes], svg ? { type: 'image/svg+xml' } : {}));
}

// (Re)load a registered image. On failure the entry keeps what it had, with `failed` set; `mtime` is that of the attempt,
// so it's tried again once the file changes.
function loadImage(id) {
  let entry = imageCache.get(id);
  if (!entry) {
    entry = { url: null, w: 0, h: 0, mtime: null, failed: false, loading: null };
    imageCache.set(id, entry);
  }
  entry.loading ??= (async () => {
    let url = null;
    try {
      entry.mtime = await invoke('image_mtime', { id });
      url = blobUrl(await invoke('image_read', { id }));
      const img = new Image();
      img.src = url;
      await img.decode();
      if (!img.naturalWidth || !img.naturalHeight) { throw new Error('no size'); }
      const old = entry.url;
      Object.assign(entry, { url, w: img.naturalWidth, h: img.naturalHeight, failed: false });
      placeImages(); // off the old one before it's freed
      if (old) { URL.revokeObjectURL(old); }
    } catch {
      if (url) { URL.revokeObjectURL(url); }
      entry.failed = true;
    } finally {
      entry.loading = null;
    }
    return entry;
  })();
  return entry.loading;
}

// ---- drawing ----
const imageLayer = addLayer();
imageLayer.className = 'auto-layer image-layer';
const imageEls = []; // reused from render to render

// Every render: one box per run, holding the image moved up by the rows that are scrolled off.
function placeImages() {
  const runs = findImageRuns();
  if (!runs.length && !imageEls.some((el) => !el.hidden)) { return; }
  const [cw, ch] = cellSize(), b = term.buffer.active;
  let used = 0;
  for (const r of runs) {
    const entry = imageCache.get(r.id);
    if (!entry?.url && !entry?.failed) { loadImage(r.id); }
    if (!entry?.url) { continue; }
    let el = imageEls[used];
    if (!el) {
      el = document.createElement('div');
      imageEls.push(el);
      el.appendChild(document.createElement('img'));
      imageLayer.appendChild(el);
    }
    used++;
    const img = el.children[0], bg = cellColor(b.getLine(b.viewportY + r.y).getCell(r.x), false);
    // The box covers the markers too, which can be longer than the image is wide.
    const width = Math.max(r.clip, `[mt-img ${r.id} ${r.row + r.n}/${r.rows}x${r.cols}]`.length);
    moveTo(el, r.x * cw, r.y * ch);
    Object.assign(el.style, { width: `${width * cw}px`, height: `${r.n * ch}px`, background: bg });
    Object.assign(img.style, { width: `${r.cols * cw}px`, height: `${r.rows * ch}px`, transform: `translateY(${-r.row * ch}px)` });
    if (img.src !== entry.url) { img.src = entry.url; }
    el.hidden = false;
  }
  for (const el of imageEls.slice(used)) { el.hidden = true; }
}

term.onRender(placeImages);
term.onResize(placeImages);

// ---- nvim ----
// Once a second Rust runs nvim-images.lua in every nvim of this window (images.rs). It's told the images known so far and
// reserves rows for them; it answers with the images the open notes link to. Asking is also what keeps the rows: once
// `expire` ms pass without a call (mathterm quit, tmux detached) nvim drops them.
const nvimOwner = Math.random().toString(36).slice(2); // of two windows showing one nvim, the first sizes the rows
const imageIds = new Map(); // path -> id, once registered
let linkedPaths = []; // in the notes open now
let askingNvim = false;

// Bring a registered image up to date: load it if it's new or its file changed. `mtime` null: there's no file now.
async function refreshImage(id) {
  const entry = imageCache.get(id);
  const mtime = await invoke('image_mtime', { id }).catch(() => null);
  if (entry && (mtime === null || mtime === entry.mtime)) {
    entry.mtime = mtime;
    return;
  }
  // With a good version to show, wait for a new one to be whole: WebKit draws half a PNG without complaint.
  if (entry?.w && entry.mtime !== null && entry.changing !== mtime) {
    entry.changing = mtime;
    return;
  }
  await loadImage(id);
}

async function refreshLinked(path) {
  if (!imageIds.has(path)) {
    const id = await invoke('image_register', { path }).catch(() => null); // no such file (yet), or not an image
    if (id === null) { return; }
    imageIds.set(path, id);
  }
  await refreshImage(imageIds.get(path));
}

// path -> { id, w, h } of the linked images that can be shown.
function knownImages() {
  const known = {};
  for (const path of linkedPaths) {
    const id = imageIds.get(path), entry = imageCache.get(id);
    if (entry?.w && entry.mtime !== null) { known[path] = { id, w: entry.w, h: entry.h }; }
  }
  return known;
}

function pathsIn(answer) {
  try {
    return JSON.parse(answer).paths.filter((p) => typeof p === 'string');
  } catch {
    return []; // an error message, or nothing
  }
}

async function pollNvim() {
  if (config.nvimImages === false || askingNvim) { return; }
  askingNvim = true;
  try {
    for (let again = false; ; again = true) {
      const known = knownImages();
      // WebKit slows a hidden page's timers, by more than 5 s: every note would jump as its rows went and came back.
      const expire = document.hidden ? 60000 : 5000;
      const args = JSON.stringify({ owner: nvimOwner, expire, cell: cellSize(), known });
      const answers = await invoke('nvim_images', { args });
      linkedPaths = [...new Set(answers.flatMap(pathsIn))];
      await Promise.all(linkedPaths.map(refreshLinked));
      // Something new to show: tell nvim now instead of in a second.
      if (again || JSON.stringify(knownImages()) === JSON.stringify(known)) { break; }
    }
  } catch (e) {
    console.warn('nvim images', e);
  } finally {
    askingNvim = false;
  }
}

// Images printed in the shell: reload the ones on screen whose file changed.
async function pollImages() {
  const linked = new Set(linkedPaths.map((p) => imageIds.get(p))); // pollNvim looks after these
  const ids = new Set(findImageRuns().map((r) => r.id).filter((id) => imageCache.has(id) && !linked.has(id)));
  await Promise.all([...ids].map(refreshImage));
}

// Free the images that are neither linked in an open note nor on screen. placeImages loads them again when they're back.
function releaseImages() {
  const used = new Set([...linkedPaths.map((p) => imageIds.get(p)), ...findImageRuns().map((r) => r.id)]);
  for (const [id, entry] of imageCache) {
    if (entry.url && !entry.loading && !used.has(id)) {
      URL.revokeObjectURL(entry.url);
      entry.url = null;
    }
  }
}

let hiddenTicks = 0;
async function pollTick() {
  if (document.hidden && ++hiddenTicks % 3) { return; }
  await Promise.all([pollNvim(), pollImages()]);
  releaseImages();
}
setInterval(pollTick, 1000);
document.addEventListener('visibilitychange', pollNvim); // the time the rows are kept changes

// ---- links in other output ----
// `![alt](path)` that some program printed (`cat note.md`): there are no rows for the image, so Cmd-click (Ctrl-click off
// macOS) shows it over the terminal.
// ponytail: a link broken across rows isn't found; join rows like links.js if that comes up.
const IMAGE_LINK = /!\[[^\]]*\]\((<[^<>]*>|(?:[^()<>]|\([^()]*\))+?)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;

// Image links on buffer row by (0-based): [{ path, xa, xb }], columns xa..xb of that row.
function imageLinks(by) {
  const b = term.buffer.active, y = by - b.viewportY, out = [];
  const line = b.getLine(by);
  if (!line?.translateToString(true).includes('![')) { return out; }
  for (const { xa, xb, ya, yb } of paneRegions()) {
    if (y < ya || y >= yb) { continue; }
    const { text, col, wid } = rowCells(line, xa, xb);
    for (const m of text.matchAll(IMAGE_LINK)) {
      const path = m[1].replace(/^<(.*)>$/, '$1').trim(), last = m.index + m[0].length - 1;
      if (/^[a-z][a-z0-9+.-]*:/i.test(path) || !/\.(png|jpe?g|gif|webp|svg)$/i.test(path)) { continue; }
      out.push({ path, xa: col[m.index], xb: col[last] + wid[last] });
    }
  }
  return out;
}

let closePreview = null; // while one is open

// Rust looks a relative path up from the folder of the pane at this cell.
async function openPreview(path, col, row) {
  closePreview?.();
  let url = null;
  try {
    url = blobUrl(await invoke('image_open', { path, col, row }));
    const img = document.createElement('img');
    const probe = new Image();
    probe.src = url;
    await probe.decode();
    if (!probe.naturalWidth) { throw new Error('no size'); }
    img.src = url;
    const box = document.createElement('div');
    box.id = 'image-preview';
    box.appendChild(img);
    closePreview?.(); // another one opened meanwhile
    closePreview = () => {
      box.remove();
      URL.revokeObjectURL(url);
      closePreview = null;
    };
    box.onclick = () => closePreview?.();
    box.onmousedown = (e) => e.preventDefault(); // the terminal keeps the focus
    document.body.appendChild(box);
  } catch (e) {
    if (url) { URL.revokeObjectURL(url); }
    flash(`image: ${typeof e === 'string' ? e : `can't show ${path}`}`, 4000); // Rust's errors are strings
  }
}

// Any key closes it. Esc only does that; the rest is typing, and goes on to the shell.
keyBindings.push((e) => {
  if (!closePreview || ['Meta', 'Control', 'Alt', 'Shift'].includes(e.key)) { return false; }
  closePreview();
  return e.key === 'Escape';
});

term.registerLinkProvider({
  provideLinks(y, done) { // y: 1-based buffer row
    done(imageLinks(y - 1).map(({ path, xa, xb }) => ({
      text: path,
      range: { start: { x: xa + 1, y }, end: { x: xb, y } },
      activate: (e) => {
        if (isMac ? e.metaKey : e.ctrlKey) { openPreview(path, xa, y - 1 - term.buffer.active.viewportY); }
      },
      hover: (e) => links.hover(e, path),
      leave: links.leave,
    })));
  },
});
