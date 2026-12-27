// Images (ui/images.js) on a headless xterm, with automath.js loaded for paneRegions / rowCells. What an image
// looks like needs the webview: these check which rows are drawn, where, and when a file is loaded.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { Terminal } = require('@xterm/headless');

const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8');
const ID = '0123abcd', ID2 = 'fedc9876';
const mark = (id, row, rows, cols) => `[mt-img ${id} ${row}/${rows}x${cols}]`;
const at = (y, x, s) => `\x1b[${y + 1};${x + 1}H${s}`;
const clone = (v) => JSON.parse(JSON.stringify(v));

// A page with just enough DOM for overlays, and `files`: id -> { mtime, w, h, bytes }, what Rust would serve.
// w: 0 stands for a file WebKit can't decode.
async function page({ cols = 60, rows = 12, config = {} } = {}) {
  const term = new Terminal({ cols, rows, allowProposedApi: true });
  const el = () => {
    const e = { style: {}, children: [], hidden: false, className: '' };
    e.appendChild = (c) => { e.children.push(c); c.parent = e; };
    e.remove = () => { e.parent?.children.splice(e.parent.children.indexOf(e), 1); };
    return e;
  };
  const screen = el();
  Object.defineProperty(term, 'element', { value: { querySelector: () => screen } });
  term.onRender = () => {};
  term.registerLinkProvider = () => {};
  const files = {}, calls = [], urls = new Set();
  const nvim = { answer: () => [] }; // what the nvims in the window say to { owner, cell, known }
  const listeners = {}, flashes = [], body = el(), api = {};
  let blobs = 0;
  const ctx = vm.createContext({
    term, config, console, setTimeout, keyBindings: [], links: {}, katex: {}, isMac: true, mod: () => false, modKey: () => false, flash: (m) => flashes.push(m),
    cellSize: () => [8, 20], katexFonts: new Promise(() => {}), setInterval: () => 0, clearInterval() {},
    requestAnimationFrame: () => 0, performance: { now: () => 0 }, window: { addEventListener() {} },
    document: { createElement: el, hidden: false, body, addEventListener: (type, f) => { listeners[type] = f; } },
    TextDecoder,
    Blob: class { constructor([data], { type = '' } = {}) { this.data = data; this.type = type; } },
    URL: {
      createObjectURL: (b) => { const u = `blob:${++blobs}`; urls.add(u); urls[u] = b; return u; },
      revokeObjectURL: (u) => urls.delete(u),
    },
    Image: class {
      async decode() {
        const { w, h } = urls[this.src].data.file;
        if (!w) { throw new Error('cannot decode'); }
        this.naturalWidth = w;
        this.naturalHeight = h;
      }
    },
    invoke: async (cmd, args) => {
      calls.push([cmd, args]);
      const file = files[args?.id];
      if (cmd === 'nvim_images') { return nvim.answer(JSON.parse(args.args)); }
      if (cmd === 'image_register') {
        const id = Object.keys(files).find((k) => files[k].path === args.path);
        if (!id) { throw new Error('not an image'); }
        return id;
      }
      if (cmd === 'image_open') {
        if (!api.opened) { throw new Error('no such file'); }
        return Object.assign(new Uint8Array([137]).buffer, api.opened);
      }
      if (!cmd.startsWith('image_')) { return ''; }
      if (!file) { throw new Error('not registered'); }
      return cmd === 'image_mtime' ? file.mtime : Object.assign(new Uint8Array(file.bytes ?? [137]).buffer, { file: { ...file } });
    },
  });
  vm.runInContext(`${src('themes.js')}${src('automath.js')}${src('images.js')}`, ctx);
  const run = (code) => vm.runInContext(code, ctx);
  ctx.term.focus = () => {};
  const settle = () => new Promise((r) => setTimeout(r, 5));
  return Object.assign(api, {
    flashes,
    previews: () => body.children,
    key: (e) => ctx.keyBindings.some((k) => k({ preventDefault() {}, ...e })),
    run, files, calls, urls, settle, nvim,
    visibilityChanged: () => listeners.visibilitychange(),
    count: (cmd) => calls.filter(([c]) => c === cmd).length,
    write: (s) => new Promise((r) => term.write(s, r)),
    runs: () => clone(run('findImageRuns()')),
    // drawn boxes, as on screen: position and size in cells, the image's offset in rows
    drawn: () => clone(run('imageLayer').children.filter((e) => !e.hidden).map((e) => ({
      at: e.style.transform, w: e.style.width, h: e.style.height, img: e.children[0].style.transform, src: e.children[0].src }))),
  });
}

test('markers of one image make one run', async () => {
  const p = await page();
  await p.write([1, 2, 3].map((r) => at(r, 4, mark(ID, r, 3, 40))).join(''));
  assert.deepEqual(await p.runs(), [{ id: ID, x: 4, y: 1, row: 0, n: 3, rows: 3, cols: 40, clip: 40 }]);
});

test('an image scrolled half out: the rows on screen, counted from the image', async () => {
  const p = await page();
  await p.write([2, 3].map((r) => at(r - 2, 0, mark(ID, r, 3, 40))).join(''));
  assert.deepEqual(await p.runs(), [{ id: ID, x: 0, y: 0, row: 1, n: 2, rows: 3, cols: 40, clip: 40 }]);
});

test('text over a row hides that row only', async () => {
  const p = await page();
  await p.write([1, 2, 3].map((r) => at(r, 0, mark(ID, r, 3, 50))).join('') + at(2, 30, 'foo'));
  assert.deepEqual((await p.runs()).map((r) => [r.y, r.row, r.n]), [[1, 0, 1], [3, 2, 1]]);
});

test('text past the image does not hide it', async () => {
  const p = await page();
  await p.write(at(1, 0, mark(ID, 1, 1, 30)) + at(1, 30, 'foo'));
  assert.equal((await p.runs()).length, 1);
});

test('text right after the marker of an image narrower than its marker hides the row', async () => {
  const p = await page();
  await p.write(at(1, 0, `${mark(ID, 1, 1, 4)}`) + at(2, 0, `${mark(ID2, 1, 1, 4)}`) + at(2, 10, 'menu'));
  assert.deepEqual((await p.runs()).map((r) => r.id), [ID]);
});

test('a marker cut by something over it: that row is not drawn', async () => {
  const p = await page();
  await p.write([1, 2].map((r) => at(r, 0, mark(ID, r, 2, 40))).join('') + at(1, 12, 'popup       '));
  assert.deepEqual((await p.runs()).map((r) => [r.y, r.row, r.n]), [[2, 1, 1]]);
});

test('a menu over an image hides its rows where the menu is blank, too', async () => {
  const p = await page();
  const menu = (y, s) => `${at(y, 34, '')}\x1b[48;5;236m${s}\x1b[0m`;
  await p.write([0, 1, 2, 3].map((r) => at(r, 0, mark(ID, r + 1, 4, 50))).join('')
    + menu(1, 'doc     ') + menu(2, '        '));
  assert.deepEqual((await p.runs()).map((r) => [r.y, r.n]), [[0, 1], [3, 1]]);
});

test('an image on a colored background is drawn', async () => {
  const p = await page();
  await p.write(`\x1b[48;5;236m${at(0, 0, `${mark(ID, 1, 1, 50)}\x1b[K`)}`);
  assert.equal((await p.runs()).length, 1);
});

test('panes: clipped at the edge, and text in the other pane does not hide a row', async () => {
  const p = await page();
  let s = '';
  for (let y = 0; y < 12; y++) { s += at(y, 30, '│other pane'); }
  await p.write(s + [1, 2].map((r) => at(r, 2, mark(ID, r, 2, 40))).join(''));
  assert.deepEqual(await p.runs(), [{ id: ID, x: 2, y: 1, row: 0, n: 2, rows: 2, cols: 40, clip: 28 }]);
});

test('the same image in two panes side by side: two runs', async () => {
  const p = await page();
  let s = '';
  for (let y = 0; y < 12; y++) { s += at(y, 30, '│'); }
  await p.write(s + [1, 2].map((r) => at(r, 0, mark(ID, r, 2, 26)) + at(r, 31, mark(ID, r, 2, 26))).join(''));
  assert.deepEqual((await p.runs()).map((r) => [r.x, r.n]), [[0, 2], [31, 2]]);
});

test('not markers: a bad id, a row past the last, no size', async () => {
  const p = await page();
  await p.write(['[mt-img XYZ 1/2x30]', mark(ID, 4, 3, 30), mark(ID, 0, 3, 30), mark(ID, 1, 1, 0), `[mt-img ${ID}]`].join('\r\n'));
  assert.deepEqual(await p.runs(), []);
});

// ---- cursor animations (smear-cursor.nvim) ----
// They draw block characters over the markers for some frames; the image must not blink.
const rows = (n, from = 0, x = 0) => Array.from({ length: n }, (_, i) => at(from + i, x, mark(ID, i + 1, n, 50))).join('');

test('a smear down the first column, over every row of an image, does not hide it', async () => {
  const p = await page();
  await p.write(rows(4, 1) + ['▄', '█', '🮂', '\x1b[7m▃\x1b[0m'].map((c, i) => at(1 + i, 0, c)).join(''));
  assert.deepEqual(await p.runs(), [{ id: ID, x: 0, y: 1, row: 0, n: 4, rows: 4, cols: 50, clip: 50 }]);
});

test('a smear over the id and the numbers: the other rows tell what was there', async () => {
  const p = await page();
  await p.write(rows(5, 1) + at(1, 18, '▟█') + at(2, 14, '𜵅▛') + at(4, 9, '▐▘') + at(5, 40, '██'));
  assert.deepEqual((await p.runs()).map((r) => [r.y, r.row, r.n]), [[1, 0, 5]]);
});

test('a smear cell can be a blank with a background of its own', async () => {
  const p = await page();
  await p.write(rows(3) + at(0, 0, '\x1b[48;5;200m \x1b[0m') + at(1, 30, '\x1b[48;5;200m \x1b[0m'));
  assert.deepEqual((await p.runs()).map((r) => [r.y, r.n]), [[0, 3]]);
});

test('a box drawn with block characters is no smear: it hides its rows', async () => {
  const p = await page();
  await p.write(rows(5) + at(1, 30, '▛▀▀▀▀▜') + at(2, 30, '▌    ▐') + at(3, 30, '▌ hi ▐'));
  assert.deepEqual((await p.runs()).map((r) => [r.y, r.n]).filter(([y, n]) => y <= 2 && y + n > 2), []);
  assert.deepEqual((await p.runs()).map((r) => [r.y, r.n]).filter(([y, n]) => y <= 3 && y + n > 3), []);
});

test('the image keeps its background under a smear', async () => {
  const p = await page();
  p.files[ID] = { mtime: 1, w: 400, h: 40 };
  await p.write(rows(2));
  p.run('placeImages()');
  await p.settle();
  const background = () => p.run('imageLayer').children[0].style.background;
  const before = background();
  await p.write(at(0, 0, '\x1b[48;5;200m▃\x1b[0m'));
  p.run('placeImages()');
  assert.equal(p.drawn().length, 1);
  assert.equal(background(), before);
});

// ---- drawing ----
test('an image is drawn once loaded: placed, clipped and offset in cells', async () => {
  const p = await page();
  p.files[ID] = { mtime: 1, w: 320, h: 60 };
  await p.write([2, 3].map((r) => at(r - 2, 5, mark(ID, r, 3, 40))).join(''));
  p.run('placeImages()');
  assert.deepEqual(p.drawn(), []); // nothing to show yet: the markers stay
  await p.settle();
  assert.deepEqual(p.drawn(), [{ at: 'translate(40px, 0px)', w: '320px', h: '40px', img: 'translateY(-20px)', src: 'blob:1' }]);
});

test('an image that leaves the screen is hidden, and not loaded again when it returns', async () => {
  const p = await page();
  p.files[ID] = { mtime: 1, w: 320, h: 20 };
  await p.write(at(0, 0, mark(ID, 1, 1, 40)));
  p.run('placeImages()');
  await p.settle();
  await p.write('\x1b[2J');
  p.run('placeImages()');
  assert.deepEqual(p.drawn(), []);
  await p.write(at(3, 0, mark(ID, 1, 1, 40)));
  p.run('placeImages()');
  assert.deepEqual(p.drawn().map((d) => d.at), ['translate(0px, 60px)']);
  assert.equal(p.calls.filter(([c]) => c === 'image_read').length, 1);
});

test('an id that is not registered is asked for once, not on every render', async () => {
  const p = await page();
  await p.write(at(0, 0, mark(ID, 1, 1, 40)));
  for (let i = 0; i < 3; i++) {
    p.run('placeImages()');
    await p.settle();
  }
  assert.equal(p.calls.filter(([c]) => c.startsWith('image_')).length, 1);
  assert.deepEqual(p.drawn(), []);
});

test('an SVG gets its type (WebKit only guesses bitmaps)', async () => {
  const p = await page();
  p.files[ID] = { mtime: 1, w: 10, h: 10, bytes: [...Buffer.from('<svg/>')] };
  p.files[ID2] = { mtime: 1, w: 10, h: 10 };
  await p.run(`Promise.all([loadImage('${ID}'), loadImage('${ID2}')])`);
  const types = [...p.urls].map((u) => p.urls[u].type).sort();
  assert.deepEqual(types, ['', 'image/svg+xml']);
});

test('an SVG may start with a byte order mark or blank lines', async () => {
  const p = await page();
  p.files[ID] = { mtime: 1, w: 10, h: 10, bytes: [0xef, 0xbb, 0xbf, ...Buffer.from('<?xml version="1.0"?><svg/>')] };
  p.files[ID2] = { mtime: 1, w: 10, h: 10, bytes: [...Buffer.from('\n  <svg/>')] };
  await p.run(`Promise.all([loadImage('${ID}'), loadImage('${ID2}')])`);
  assert.deepEqual([...p.urls].map((u) => p.urls[u].type), ['image/svg+xml', 'image/svg+xml']);
});

// ---- memory ----
test('an image that leaves the screen is freed, and loaded again when it returns', async () => {
  const p = await page();
  p.files[ID] = { mtime: 1, w: 320, h: 20 };
  await p.write(at(0, 0, mark(ID, 1, 1, 40)));
  p.run('placeImages()');
  await p.settle();
  await p.run('pollTick()');
  assert.equal(p.urls.size, 1, 'on screen: kept');
  await p.write('\x1b[2J');
  p.run('placeImages()');
  await p.run('pollTick()');
  assert.equal(p.urls.size, 0);
  await p.write(at(3, 0, mark(ID, 1, 1, 40)));
  p.run('placeImages()');
  await p.settle();
  assert.deepEqual(p.drawn().map((d) => d.src), ['blob:2']);
});

test('nvim: images are freed when their note is closed, and known at once when it is opened again', async () => {
  const p = await page();
  p.files[ID] = { path: '/n/a.png', mtime: 1, w: 400, h: 200 };
  p.nvim.answer = linking('/n/a.png');
  await p.run('pollTick()');
  assert.equal(p.urls.size, 1, 'linked: kept, on screen or not');
  p.nvim.answer = linking();
  await p.run('pollTick()');
  await p.run('pollTick()');
  assert.equal(p.urls.size, 0);
  let known;
  p.nvim.answer = (args) => { known = args.known; return linking('/n/a.png')(); };
  await p.run('pollTick()');
  assert.deepEqual(known, { '/n/a.png': { id: ID, w: 400, h: 200 } });
  await p.write(at(0, 0, mark(ID, 1, 1, 50)));
  p.run('placeImages()');
  await p.settle();
  assert.equal(p.drawn().length, 1);
});

test('a reload shows the new image and frees the old one', async () => {
  const p = await page();
  p.files[ID] = { mtime: 1, w: 320, h: 20 };
  await p.write(at(0, 0, mark(ID, 1, 1, 40)));
  p.run('placeImages()');
  await p.settle();
  p.files[ID] = { mtime: 2, w: 100, h: 20 };
  await p.run(`loadImage('${ID}')`);
  assert.deepEqual(p.drawn().map((d) => d.src), ['blob:2']);
  assert.deepEqual([...p.urls], ['blob:2']);
});

// ---- nvim ----
const linking = (...paths) => () => [JSON.stringify({ paths })];

test('nvim: a linked image is registered, loaded, and told to nvim right away', async () => {
  const p = await page();
  p.files[ID] = { path: '/n/a.png', mtime: 1, w: 400, h: 200 };
  const told = [];
  p.nvim.answer = (args) => { told.push(args); return linking('/n/a.png')(); };
  await p.run('pollNvim()');
  assert.deepEqual(told.map((t) => t.known), [{}, { '/n/a.png': { id: ID, w: 400, h: 200 } }]);
  assert.deepEqual(told[0].cell, [8, 20]);
  assert.ok(told[0].owner && told[0].owner === told[1].owner);
  await p.run('pollNvim()');
  assert.equal(told.length, 3); // nothing new: one call
  assert.equal(p.count('image_register'), 1);
});

test('nvim: images of several nvims in one window', async () => {
  const p = await page();
  p.files[ID] = { path: '/n/a.png', mtime: 1, w: 8, h: 20 };
  p.files[ID2] = { path: '/m/b.png', mtime: 1, w: 8, h: 20 };
  let known;
  p.nvim.answer = (args) => { known = args.known; return ['/n/a.png', '/m/b.png'].flatMap((f) => linking(f)()); };
  await p.run('pollNvim()');
  assert.deepEqual(Object.keys(known).sort(), ['/m/b.png', '/n/a.png']);
});

test('nvim: an answer that makes no sense is skipped', async () => {
  const p = await page();
  p.files[ID] = { path: '/n/a.png', mtime: 1, w: 8, h: 20 };
  p.nvim.answer = () => ['', 'E5108: no', '{}', '{"paths": [7]}', ...linking('/n/a.png')()];
  await p.run('pollNvim()');
  assert.equal(p.run('imageCache').get(ID).w, 8);
});

test('nvim: nvimImages false never asks', async () => {
  const p = await page({ config: { nvimImages: false } });
  await p.run('pollNvim()');
  assert.equal(p.count('nvim_images'), 0);
});

// WebKit slows the timers of a hidden page, so its rows have to last longer than 5 s: they'd come and go otherwise.
test('nvim: a hidden window asks less often, and has its rows kept for a minute', async () => {
  const p = await page();
  const expires = [];
  p.nvim.answer = (args) => { expires.push(args.expire); return []; };
  const ticks = async (n) => { for (let i = 0; i < n; i++) { await p.run('pollTick()'); } };
  await ticks(3);
  p.run('document.hidden = true');
  await ticks(6);
  assert.deepEqual(expires, [5000, 5000, 5000, 60000, 60000]);
});

test('nvim: hiding or showing the window tells nvim at once, not at the next tick', async () => {
  const p = await page();
  const expires = [];
  p.nvim.answer = (args) => { expires.push(args.expire); return []; };
  p.run('document.hidden = true');
  await p.visibilityChanged();
  p.run('document.hidden = false');
  await p.visibilityChanged();
  assert.deepEqual(expires, [60000, 5000]);
});

test('nvim: an image that was deleted loses its rows, and gets them back with the file', async () => {
  const p = await page();
  const file = { path: '/n/a.png', mtime: 1, w: 8, h: 20 };
  p.files[ID] = file;
  let known;
  p.nvim.answer = (args) => { known = args.known; return linking('/n/a.png')(); };
  await p.run('pollNvim()');
  delete p.files[ID];
  await p.run('pollNvim()');
  assert.deepEqual(known, {});
  p.files[ID] = file;
  await p.run('pollNvim()');
  assert.deepEqual(known, { '/n/a.png': { id: ID, w: 8, h: 20 } });
});

test('nvim: not asked again while a call is still running', async () => {
  const p = await page();
  let answer;
  p.nvim.answer = () => new Promise((r) => { answer = r; });
  const first = p.run('pollNvim()');
  await p.run('pollNvim()');
  assert.equal(p.count('nvim_images'), 1);
  answer([]);
  await first;
  p.nvim.answer = () => [];
  await p.run('pollNvim()');
  assert.equal(p.count('nvim_images'), 2);
});

test('nvim: a missing image is looked for again, and shown once it exists', async () => {
  const p = await page();
  let known;
  p.nvim.answer = (args) => { known = args.known; return linking('/n/plot.png')(); };
  await p.run('pollNvim()');
  assert.deepEqual(known, {});
  p.files[ID] = { path: '/n/plot.png', mtime: 1, w: 8, h: 20 };
  await p.run('pollNvim()');
  assert.deepEqual(known, { '/n/plot.png': { id: ID, w: 8, h: 20 } });
});

test('nvim: a file that cannot be decoded is not read again until it changes', async () => {
  const p = await page();
  p.files[ID] = { path: '/n/a.png', mtime: 1, w: 0 };
  let known;
  p.nvim.answer = (args) => { known = args.known; return linking('/n/a.png')(); };
  await p.run('pollNvim()');
  await p.run('pollNvim()');
  assert.deepEqual(known, {});
  assert.equal(p.count('image_read'), 1);
  p.files[ID] = { path: '/n/a.png', mtime: 2, w: 8, h: 20 };
  await p.run('pollNvim()');
  assert.deepEqual(known, { '/n/a.png': { id: ID, w: 8, h: 20 } });
});

test('nvim: a plot being rewritten keeps its last good version until the new one is whole', async () => {
  const p = await page();
  p.files[ID] = { path: '/n/a.png', mtime: 1, w: 400, h: 200 };
  let known;
  p.nvim.answer = (args) => { known = args.known; return linking('/n/a.png')(); };
  await p.run('pollNvim()');
  const { url } = clone(p.run('imageCache').get(ID));
  const old = { '/n/a.png': { id: ID, w: 400, h: 200 } };
  // WebKit decodes half a PNG without complaint: only a file that has stopped changing is whole
  for (const mtime of [2, 3, 4]) {
    p.files[ID] = { path: '/n/a.png', mtime, w: 80, h: 20 };
    await p.run('pollNvim()');
    assert.deepEqual(known, old);
  }
  assert.equal(p.run('imageCache').get(ID).url, url);
  assert.ok(p.urls.has(url));
  await p.run('pollNvim()');
  assert.deepEqual(known, { '/n/a.png': { id: ID, w: 80, h: 20 } });
  // and one that can't be decoded at all leaves the last good version
  p.files[ID] = { path: '/n/a.png', mtime: 5, w: 0 };
  await p.run('pollNvim()');
  await p.run('pollNvim()');
  assert.deepEqual(known, { '/n/a.png': { id: ID, w: 80, h: 20 } });
});

test('an image printed in the shell is reloaded when its file changes', async () => {
  const p = await page({ config: { nvimImages: false } });
  p.files[ID] = { mtime: 1, w: 320, h: 20 };
  await p.write(at(0, 0, mark(ID, 1, 1, 40)));
  p.run('placeImages()');
  await p.settle();
  await p.run('pollImages()');
  assert.equal(p.count('image_read'), 1);
  p.files[ID] = { mtime: 2, w: 320, h: 20 };
  await p.run('pollImages()');
  await p.run('pollImages()');
  assert.equal(p.count('image_read'), 2);
});

// ---- links in other output ----
const linksOn = async (p, line, y = 0) => { await p.write(line); return clone(p.run(`imageLinks(${y})`)); };

test('preview: image links in a line, with their columns', async () => {
  const p = await page();
  assert.deepEqual(await linksOn(p, 'see ![a](p.png) and ![b](q.jpg "t")'),
    [{ path: 'p.png', xa: 4, xb: 15 }, { path: 'q.jpg', xa: 20, xb: 35 }]);
});

test('preview: paths with spaces, escapes and parentheses, and columns after wide characters', async () => {
  const p = await page();
  assert.deepEqual(await linksOn(p, '世界 ![a](<my pic.png>)\r\n![](v(1).png)\r\n![x](~/a%20b.svg)'),
    [{ path: 'my pic.png', xa: 5, xb: 23 }]);
  assert.deepEqual(clone(p.run('imageLinks(1)')), [{ path: 'v(1).png', xa: 0, xb: 13 }]);
  assert.deepEqual(clone(p.run('imageLinks(2)')), [{ path: '~/a%20b.svg', xa: 0, xb: 17 }]);
});

test('preview: not a plain link, the web, or another kind of file', async () => {
  const p = await page();
  assert.deepEqual(await linksOn(p, '[a](p.png) ![a](https://x/y.png) ![a](notes.txt) ![a]()'), []);
});

test('preview: a link in one pane does not run into the next', async () => {
  const p = await page();
  let s = '';
  for (let y = 0; y < 12; y++) { s += at(y, 30, '│'); }
  assert.deepEqual(await linksOn(p, `${s}${at(2, 20, '![a](p')}${at(2, 31, '.png)')}`, 2), []);
});

test('preview: opens the file, from the folder of the pane under the link; keys close it, and only Esc stays out of the shell', async () => {
  const p = await page();
  p.opened = { file: { w: 100, h: 50 } };
  await p.run("openPreview('p.png', 7, 3)");
  assert.deepEqual(p.calls.filter(([c]) => c === 'image_open').map(([, a]) => clone(a)), [{ path: 'p.png', col: 7, row: 3 }]);
  assert.equal(p.previews().length, 1);
  assert.equal(p.urls.size, 1);
  p.key({ type: 'keydown', key: 'Meta' });
  assert.equal(p.previews().length, 1, 'a modifier alone is not typing');
  assert.equal(p.key({ type: 'keydown', key: 'Escape' }), true);
  assert.equal(p.previews().length, 0);
  assert.equal(p.urls.size, 0);
  await p.run("openPreview('p.png', 7, 3)");
  assert.equal(p.key({ type: 'keydown', key: 'a' }), false, 'typing goes on in the shell');
  assert.equal(p.previews().length, 0);
  assert.equal(p.key({ type: 'keydown', key: 'Escape' }), false, 'with none open, Esc is the shell\'s');
});

test('preview: a file that is missing or no image says so', async () => {
  const p = await page();
  p.opened = null;
  await p.run("openPreview('p.png', 0, 0)");
  p.opened = { file: { w: 0 } };
  await p.run("openPreview('p.png', 0, 0)");
  assert.equal(p.previews().length, 0);
  assert.equal(p.flashes.length, 2);
  assert.equal(p.urls.size, 0);
});

// ---- bin/mathterm-img ----
const SCRIPT = path.join(__dirname, '..', 'bin', 'mathterm-img');
const PNG = path.join(__dirname, '..', 'src-tauri', 'icons', '32x32.png');

// Runs the script without a terminal (so 80x24 is assumed) in a home of its own.
function mathtermImg(args, size) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mtimg-')));
  const file = path.join(home, "it's a plot.png");
  fs.copyFileSync(PNG, file);
  fs.writeFileSync(path.join(home, 'notes.txt'), 'x');
  const env = { ...process.env, HOME: home, ...(size && { MATHTERM_IMG_SIZE: size }) };
  const r = spawnSync(SCRIPT, args ?? [file], { env, cwd: home, encoding: 'utf8' });
  const reg = path.join(home, '.cache/mathterm/img');
  return { ...r, file, reg, ids: fs.existsSync(reg) ? fs.readdirSync(reg) : [] };
}
const boxOf = (out) => out.match(/\/(\d+x\d+)\]/)[1];

test('script: registers the file and prints its markers', () => {
  const r = mathtermImg();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.ids.length, 1);
  assert.equal(fs.readFileSync(path.join(r.reg, r.ids[0]), 'utf8'), `${r.file}\n`);
  assert.equal(fs.statSync(r.reg).mode & 0o777, 0o700);
  assert.equal(r.stdout, `[mt-img ${r.ids[0]} 1/2x4]\n[mt-img ${r.ids[0]} 2/2x4]\n`);
});

test('script: --center puts the image in the middle of the terminal', async () => {
  const r = mathtermImg(['--center', "it's a plot.png"], '400x100');
  assert.equal(r.status, 0, r.stderr);
  const p = await page({ cols: 80, rows: 24 });
  await p.write(r.stdout.replaceAll('\n', '\r\n'));
  assert.deepEqual((await p.runs()).map((i) => [i.x, i.n, i.cols]), [[15, 5, 50]]);
  // wider than the terminal: nothing to center
  assert.match(mathtermImg(['--center', "it's a plot.png"], '4000x100').stdout, /^\[mt-img/);
});

test('script: a relative path is registered as an absolute one', () => {
  const r = mathtermImg(["./it's a plot.png"]);
  assert.equal(fs.readFileSync(path.join(r.reg, r.ids[0]), 'utf8'), `${r.file}\n`);
});

test('script: what it prints is what the terminal draws', async () => {
  const r = mathtermImg(null, '400x100');
  const p = await page({ cols: 80, rows: 24 });
  await p.write(r.stdout.replaceAll('\n', '\r\n'));
  assert.deepEqual(await p.runs(), [{ id: r.ids[0], x: 0, y: 0, row: 0, n: 5, rows: 5, cols: 50, clip: 50 }]);
});

test('script: shrunk to the terminal\'s width and half its height', () => {
  const box = (size) => boxOf(mathtermImg(null, size).stdout);
  assert.equal(box('4000x1000'), '8x80');
  assert.equal(box('1800x1400'), '12x38');
  assert.equal(box('100x9000'), '12x1');
});

// In a terminal of its own size. python3 for the pty, as in pdf.test.js.
const IN_PTY = `
import fcntl, os, pty, struct, sys, termios
rows, cols = int(sys.argv[1]), int(sys.argv[2])
pid, fd = pty.fork()
if pid == 0:
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
    os.execv(sys.argv[3], sys.argv[3:])
out = b''
try:
    while True:
        b = os.read(fd, 4096)
        if not b: break
        out += b
except OSError: pass
os.waitpid(pid, 0)
os.write(1, out)
`;
test('script: sized to the terminal it runs in', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mtimg-'));
  const box = (rows, cols, size) => boxOf(spawnSync('python3', ['-c', IN_PTY, rows, cols, SCRIPT, PNG],
    { env: { ...process.env, HOME: home, MATHTERM_IMG_SIZE: size }, encoding: 'utf8' }).stdout);
  assert.equal(box(60, 200, '1600x400'), '20x200');
  assert.equal(box(20, 45, '1600x400'), '5x45');
  assert.equal(box(0, 0, '1600x400'), '8x80'); // a terminal that doesn't say
});

test('script: CDPATH does not get into the path', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mtimg-')));
  fs.mkdirSync(path.join(home, 'img'));
  fs.copyFileSync(PNG, path.join(home, 'img', 'a.png'));
  const r = spawnSync(SCRIPT, ['img/a.png'], { cwd: home, env: { ...process.env, HOME: home, CDPATH: home }, encoding: 'utf8' });
  const reg = path.join(home, '.cache/mathterm/img');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(reg, fs.readdirSync(reg)[0]), 'utf8'), `${path.join(home, 'img', 'a.png')}\n`);
});

test('script: a file whose size is not known still gets a box', () => {
  assert.equal(boxOf(mathtermImg(null, 'none').stdout), '12x40');
});

test('script: no image, no registration', () => {
  for (const args of [[], ['nope.png'], ['notes.txt'], ['.'], ["it's a plot.png", 'extra']]) {
    const r = mathtermImg(args);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /usage: mathterm-img/);
    assert.equal(r.stdout, '');
    assert.deepEqual(r.ids, []);
  }
});
