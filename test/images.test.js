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
  let blobs = 0;
  const ctx = vm.createContext({
    term, config, console, setTimeout, keyBindings: [], links: {}, katex: {}, isMac: true,
    cellSize: () => [8, 20], katexFonts: new Promise(() => {}), setInterval: () => 0, clearInterval() {},
    requestAnimationFrame: () => 0, performance: { now: () => 0 }, window: { addEventListener() {} },
    document: { createElement: el, hidden: false, addEventListener() {}, body: el() },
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
      if (!cmd.startsWith('image_')) { return ''; }
      if (!file) { throw new Error('not registered'); }
      return cmd === 'image_mtime' ? file.mtime : Object.assign(new Uint8Array(file.bytes ?? [137]).buffer, { file: { ...file } });
    },
  });
  vm.runInContext(`${src('themes.js')}${src('automath.js')}${src('images.js')}`, ctx);
  const run = (code) => vm.runInContext(code, ctx);
  const settle = () => new Promise((r) => setTimeout(r, 5));
  return {
    run, files, calls, urls, settle,
    write: (s) => new Promise((r) => term.write(s, r)),
    runs: () => clone(run('findImageRuns()')),
    // drawn boxes, as on screen: position and size in cells, the image's offset in rows
    drawn: () => clone(run('imageLayer').children.filter((e) => !e.hidden).map((e) => ({
      at: e.style.transform, w: e.style.width, h: e.style.height, img: e.children[0].style.transform, src: e.children[0].src }))),
  };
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
