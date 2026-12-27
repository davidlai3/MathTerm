// Images. Rows reserved for an image each hold a marker, `[mt-img <id> <row>/<rows>x<cols>]`: printed by
// `bin/mathterm-img`, or put into nvim as virtual lines (nvim-images.lua). Every render, this finds them and draws the
// image over them. tmux only ever carries the text, so splits, scrolling and window switches move or hide images for
// free, and a half-scrolled image shows the rows that are left. The id only names a file registered with Rust (images.rs),
// so screen text can't open arbitrary files.
// Uses `term`, `invoke`, `cellSize` from renderer.js and `addLayer`, `paneRegions`, `rowCells`, `cellColor`, `moveTo`
// from automath.js.

const IMG_MARK = /\[mt-img ([0-9a-f]{8}) (\d{1,3})\/(\d{1,3})x(\d{1,4})\]/g;

// Images on screen, as runs of consecutive rows: [{ id, x, y, row, n, rows, cols, clip }] in viewport cells. `row`: the
// first row of the image that shows (from 0), `n`: how many, `clip`: the columns up to its pane's edge.
// A row counts only if its marker is whole and the rest of its box is blank: a menu over an image hides those rows.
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
// id -> { url, w, h, mtime, failed, loading }. `url` stays the last version that could be decoded.
const imageCache = new Map();

// WebKit recognizes bitmaps by their bytes, but an SVG only by its type.
function blobUrl(bytes) {
  const svg = new Uint8Array(bytes)[0] === 0x3c; // <
  return URL.createObjectURL(new Blob([bytes], svg ? { type: 'image/svg+xml' } : {}));
}

// (Re)load a registered image. On failure the entry keeps what it had, with `failed` set; `mtime` is that of the attempt,
// so a file caught half-written is tried again once it changes.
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
    if (!entry) { loadImage(r.id); }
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
