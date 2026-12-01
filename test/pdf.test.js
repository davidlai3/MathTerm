// PDF pane (ui/pdf.js, bin/mathterm-pdf): finding the marked rectangle in a real headless xterm, and the
// script's registration + drawing. The viewer itself needs the webview (see notes/dev.md, shots).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn, spawnSync } = require('node:child_process');
const { Terminal } = require('@xterm/headless');

const SCRIPT = path.join(__dirname, '..', 'bin', 'mathterm-pdf');
// only findPdfRects is exercised; the viewer's hooks get inert stubs
const ctx = vm.createContext({ console, keyBindings: [], window: { addEventListener() {} },
  term: { onRender() {}, onResize() {} } });
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', 'pdf.js'), 'utf8'), ctx);

const ID = '0123456789abcdef', ID2 = 'fedcba9876543210';
const at = (y, x, s) => `\x1b[${y + 1};${x + 1}H${s}`;
async function rects(s, cols = 80, rows = 24) {
  const term = new Terminal({ cols, rows, allowProposedApi: true });
  await new Promise((r) => term.write(s, r));
  return JSON.parse(JSON.stringify(ctx.findPdfRects(term.buffer.active, rows)));
}
const top = (id) => `[mathterm-pdf ${id}]`, bottom = (id) => `[/${id}]`;

test('full screen markers', async () => {
  assert.deepEqual(await rects(at(0, 0, top(ID)) + at(23, 80 - bottom(ID).length, bottom(ID))),
    [{ id: ID, x0: 0, y0: 0, x1: 79, y1: 23 }]);
});

test('tmux-like split with wide chars left of the marker: cell columns', async () => {
  let s = '';
  for (let y = 0; y < 24; y++) s += at(y, 0, 'hello 世界') + at(y, 40, '│');
  s += at(0, 41, top(ID)) + at(23, 80 - bottom(ID).length, bottom(ID));
  assert.deepEqual(await rects(s), [{ id: ID, x0: 41, y0: 0, x1: 79, y1: 23 }]);
});

test('only the top marker on screen: nothing', async () => {
  assert.deepEqual(await rects(at(3, 0, top(ID))), []);
});

test('two panes side by side', async () => {
  const s = at(0, 0, top(ID)) + at(23, 39 - bottom(ID).length, bottom(ID))
    + at(0, 40, top(ID2)) + at(23, 80 - bottom(ID2).length, bottom(ID2));
  assert.deepEqual(await rects(s), [
    { id: ID, x0: 0, y0: 0, x1: 38, y1: 23 }, { id: ID2, x0: 40, y0: 0, x1: 79, y1: 23 }]);
});

test('id that is not 16 hex chars: nothing', async () => {
  assert.deepEqual(await rects(at(0, 0, top('xyz')) + at(23, 70, bottom('xyz'))), []);
});

// Runs argv in an 80x24 pty, relaying stdin/stdout (macOS `script` needs a tty on stdin; node has no pty).
const PTY = `
import os, pty, sys, select, fcntl, termios, struct
pid, fd = pty.fork()
if pid == 0:
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack('HHHH', 24, 80, 0, 0))
    os.execv(sys.argv[1], sys.argv[1:])
while True:
    r, _, _ = select.select([fd, 0], [], [])
    try:
        if fd in r:
            b = os.read(fd, 4096)
            if not b: break  # child gone (macOS: EOF; Linux: EIO below)
            os.write(1, b)
        if 0 in r: os.write(fd, os.read(0, 4096))
    except OSError:
        break
os.waitpid(pid, 0)
`;

function tmpHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mtpdf-'));
  const pdf = path.join(home, 'a b.pdf');
  fs.writeFileSync(pdf, '%PDF-1.4\n');
  return { home, pdf: fs.realpathSync(pdf) };
}

test('script: registers, draws markers, cleans up', async () => {
  const { home, pdf } = tmpHome();
  const child = spawn('python3', ['-c', PTY, SCRIPT, pdf], { env: { ...process.env, HOME: home } });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  await new Promise((r) => setTimeout(r, 700));
  const reg = path.join(home, '.cache/mathterm/pdf');
  const files = fs.readdirSync(reg);
  assert.equal(files.length, 1);
  assert.match(files[0], /^[0-9a-f]{16}$/);
  assert.equal(fs.readFileSync(path.join(reg, files[0]), 'utf8'), `${pdf}\n`);
  assert.deepEqual(await rects(out), [{ id: files[0], x0: 0, y0: 0, x1: 79, y1: 23 }]);
  child.stdin.write('q');
  await new Promise((r) => child.on('exit', r));
  assert.deepEqual(fs.readdirSync(reg), []);
});

test('script: missing or non-PDF file exits 1 without registering', () => {
  const { home } = tmpHome();
  fs.writeFileSync(path.join(home, 'x.txt'), 'x');
  for (const f of ['nope.pdf', path.join(home, 'x.txt')]) {
    const r = spawnSync(SCRIPT, [f], { env: { ...process.env, HOME: home } });
    assert.equal(r.status, 1, f);
    assert.equal(r.stdout.length, 0);
  }
  assert.ok(!fs.existsSync(path.join(home, '.cache/mathterm/pdf')) || fs.readdirSync(path.join(home, '.cache/mathterm/pdf')).length === 0);
});

// Viewer logic with invoke/pdf.js stubbed (no webview): what reloads and what flashes.
function viewerCtx(getDocument) {
  const calls = [], flashes = [];
  const c = vm.createContext({ console, keyBindings: [], window: { addEventListener() {} },
    term: { onRender() {}, onResize() {} }, flash: (m) => flashes.push(m), setInterval: () => 1, clearInterval() {},
    invoke: async (cmd) => { calls.push(cmd); return cmd === 'pdf_mtime' ? 2 : new ArrayBuffer(4); } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', 'pdf.js'), 'utf8'), c);
  c.getDocument = getDocument;
  vm.runInContext('pdfLib = Promise.resolve({ lib: { getDocument } })', c);
  const view = (o) => ({ id: ID, el: { hidden: false, scrollTop: 0, scrollLeft: 0 }, viewer: { setDocument() {} },
    eventBus: { on() {} }, doc: { old: true }, task: null, mtime: 1, loading: false, failed: false, fit: true, ...o });
  return { c, calls, flashes, view };
}

test('rebuild caught mid-write: old document kept, no error flash', async () => {
  const { c, flashes, view } = viewerCtx(() => ({ promise: Promise.reject(new Error('Invalid PDF structure.')) }));
  const v = view();
  await c.loadPdf(v, 2);
  assert.deepEqual(flashes, []);
  assert.deepEqual({ ...v.doc }, { old: true });
  assert.equal(v.mtime, 1); // retried next poll
});

test('first load failing still says why', async () => {
  const { c, flashes, view } = viewerCtx(() => ({ promise: Promise.reject(new Error('Invalid PDF structure.')) }));
  await c.loadPdf(view({ doc: null }), 2);
  assert.equal(flashes.length, 1);
});

test('hidden viewer (other tmux window) is not reloaded until shown', async () => {
  const { c, calls, view } = viewerCtx(() => ({ promise: Promise.reject(new Error('x')) }));
  const v = view({ el: { hidden: true } });
  vm.runInContext('pdfViews', c).set(ID, v);
  await c.pollPdfs();
  assert.ok(!calls.includes('pdf_read'), calls.join());
});

test('script: registration is private to the user', async () => {
  const { home, pdf } = tmpHome();
  const child = spawn('python3', ['-c', PTY, SCRIPT, pdf], { env: { ...process.env, HOME: home } });
  await new Promise((r) => setTimeout(r, 700));
  const reg = path.join(home, '.cache/mathterm/pdf');
  const mode = fs.statSync(path.join(reg, fs.readdirSync(reg)[0])).mode & 0o777;
  child.kill('SIGTERM');
  await new Promise((r) => child.on('exit', r));
  assert.equal(mode & 0o077, 0, mode.toString(8));
});
