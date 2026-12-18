// Plain-URL links (ui/links.js) on a headless xterm, with automath.js loaded for rowCells / paneRegions.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Terminal } = require('@xterm/headless');

const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8');

async function setup(lines, cols = 40) {
  const term = new Terminal({ cols, rows: 10, allowProposedApi: true });
  Object.defineProperty(term, 'element', { value: { querySelector: () => ({ appendChild() {} }) } });
  term.onRender = () => {};
  term.registerLinkProvider = () => {};
  const ctx = vm.createContext({
    term, config: {}, console, setTimeout, keyBindings: [], links: {}, katex: {},
    cellSize: () => [8, 16], invoke: async () => '', katexFonts: new Promise(() => {}),
    setInterval: () => 0, requestAnimationFrame: () => 0, performance: { now: () => 0 },
    document: { createElement: () => ({}) },
  });
  vm.runInContext(src('themes.js') + src('automath.js') + src('links.js'), ctx);
  await new Promise((r) => term.write(lines.join('\r\n'), r));
  return (y) => JSON.parse(JSON.stringify(vm.runInContext(`urlLinks(${y})`, ctx)));
}

const URL = 'https://example.com/a/very/long/path?q=1&r=22';

test('URL broken across rows with cursor moves (not isWrapped) opens whole', async () => {
  const links = await setup([URL.slice(0, 40), URL.slice(40) + ' after']);
  assert.deepEqual(links(0), [{ uri: URL, xa: 0, xb: 40 }]);
  assert.deepEqual(links(1), [{ uri: URL, xa: 0, xb: URL.length - 40 }]);
});

test('URL soft-wrapped by xterm opens whole', async () => {
  const links = await setup(['see ' + URL]);
  assert.deepEqual(links(1).map((l) => l.uri), [URL]);
});

test('URL wrapped inside a tmux pane opens whole, other pane untouched', async () => {
  const u = 'https://ex.com/abcdefghijklmnopqrstuvwxyz0123';
  const rows = [u.slice(0, 19), u.slice(19, 38), u.slice(38), '', '', '', '', '', '', ''];
  const links = await setup(rows.map((l, i) => l.padEnd(19) + '│' + (i === 1 ? 'https://right.org' : '')));
  assert.deepEqual(links(1), [{ uri: u, xa: 0, xb: 19 }, { uri: 'https://right.org', xa: 20, xb: 37 }]);
  assert.deepEqual(links(2), [{ uri: u, xa: 0, xb: u.length - 38 }]);
});

test('URL ending before the edge does not join the next row', async () => {
  const links = await setup(['https://a.com x', 'https://b.com']);
  assert.deepEqual(links(0).map((l) => l.uri), ['https://a.com']);
});
