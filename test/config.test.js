// config.json (ui/config.js): a bad value is reported and skipped, and never keeps the shell from starting.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Terminal } = require('@xterm/headless');

const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', 'config.js'), 'utf8'), ctx);
const parse = (text) => JSON.parse(JSON.stringify(ctx.parseConfig(text)));

test('a good config comes through unchanged', () => {
  const cfg = { theme: { background: '#000000' }, fontSize: 15, fontFamily: 'Menlo', lineHeight: 1.1, columns: 100, rows: 30,
    autoDetectIgnore: ['*.tex'], renderer: 'dom', scrollSensitivity: 2, nvimImages: false };
  assert.deepEqual(parse(JSON.stringify(cfg)), { cfg, errors: [] });
  assert.deepEqual(parse(''), { cfg: {}, errors: [] });
  assert.deepEqual(parse('{"theme": "x", "fontSize": "15"}'), { cfg: { theme: 'x', fontSize: 15 }, errors: [] });
});

test('not an object, or not JSON: defaults and a message', () => {
  for (const t of ['null', '[]', '3', '"x"', '{', '{"a": 1,}']) {
    const r = parse(t);
    assert.deepEqual(r.cfg, {}, t);
    assert.equal(r.errors.length, 1, t);
  }
});

test('only the bad values are dropped, each with a message', () => {
  const r = parse(JSON.stringify({ fontSize: 'big', columns: 'wide', rows: -3, lineHeight: 0.9, scrollSensitivity: -1, theme: 5,
    autoDetectIgnore: '*.tex', fontFamily: ['Menlo'], renderer: 'dom', nvimImages: 'no' }));
  assert.deepEqual(r.cfg, { renderer: 'dom' });
  assert.equal(r.errors.length, 9);
  assert.match(r.errors.join('\n'), /lineHeight.*at least 1/);
});

test('every value it lets through is one xterm accepts', () => {
  const term = new Terminal({ allowProposedApi: true });
  for (const v of [-1, 0, 0.5, 1, 1.2, 1e9, '2', null, true, {}, []]) {
    const { cfg } = parse(JSON.stringify({ lineHeight: v, scrollSensitivity: v, fontSize: v }));
    for (const k of Object.keys(cfg)) term.options[k] = cfg[k];
  }
});
