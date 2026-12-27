// ui/nvim-images.lua in a real nvim (skipped when there is none): the links it reports, the rows it reserves, and that
// it leaves nothing behind.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, spawn, spawnSync } = require('node:child_process');

const skip = spawnSync('nvim', ['--version']).status !== 0 && 'nvim is not installed';
const LUA = path.join(__dirname, '..', 'ui', 'nvim-images.lua');
const running = [];
after(() => running.forEach((n) => n.kill()));

const quote = (s) => `'${s.replaceAll("'", "''")}'`;

// An nvim with `note` open, started in another folder than the note's.
async function nvim(note, { name = 'note.md', files = [], link } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mtnv-')));
  fs.mkdirSync(path.join(dir, 'notes'));
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), 'x');
  }
  let file = path.join(dir, 'notes', name);
  fs.writeFileSync(file, note);
  if (link) {
    fs.mkdirSync(path.dirname(path.join(dir, link)), { recursive: true });
    fs.symlinkSync(file, path.join(dir, link));
    file = path.join(dir, link);
  }
  const sock = path.join(dir, 's');
  const child = spawn('nvim', ['--clean', '--headless', '--listen', sock, file],
    { cwd: os.tmpdir(), stdio: 'ignore', env: { ...process.env, HOME: dir } });
  running.push(child);
  while (!fs.existsSync(sock)) { await new Promise((r) => setTimeout(r, 10)); }
  const expr = (e) => new Promise((resolve, reject) => {
    execFile('nvim', ['--server', sock, '--remote-expr', e], (err, out, errOut) => (err ? reject(new Error(errOut)) : resolve(out)));
  });
  const lua = async (code) => JSON.parse(await expr(`luaeval(${quote(`vim.json.encode((function() ${code} end)())`)})`));
  const call = async (args = {}) => JSON.parse(await expr(
    `luaeval('assert(load(_A[1]))(vim.json.decode(_A[2]))', [${quote(fs.readFileSync(LUA, 'utf8'))}, ${
      quote(JSON.stringify({ owner: 'a', cell: [8, 20], known: {}, ...args }))}])`));
  await lua('vim.o.columns = 100; vim.o.lines = 42; return 1');
  return {
    dir, lua, call,
    at: (f) => path.join(dir, f),
    paths: async (args) => (await call(args)).paths,
    // [{ id: extmark, line (from 1), rows: [text] }]
    rows: () => lua(`
      local out = {}
      local ns = vim.api.nvim_create_namespace('mathterm_images')
      for _, m in ipairs(vim.api.nvim_buf_get_extmarks(0, ns, 0, -1, { details = true })) do
        local rows = {}
        for i, l in ipairs(m[4].virt_lines or {}) do rows[i] = l[1][1] end
        table.insert(out, { id = m[1], line = m[2] + 1, rows = rows })
      end
      return #out > 0 and out or vim.empty_dict()`).then((r) => (Array.isArray(r) ? r : [])),
    untouched: () => lua('return { vim.bo.modified, vim.fn.undotree().seq_last }'),
  };
}
const ID = '0123abcd';
const boxOf = (row) => row.rows[0]?.match(/\/(\d+x\d+)\]$/)[1];

test('paths come from the folder of the note, not from where nvim was started', { skip }, async () => {
  const n = await nvim('# Hi\n\n![a](img/a.png)\n');
  assert.deepEqual(await n.paths(), [n.at('notes/img/a.png')]);
});

test('a symlinked note: from the folder of the link', { skip }, async () => {
  const n = await nvim('![a](a.png)\n', { link: 'other/note.md' });
  assert.deepEqual(await n.paths(), [n.at('other/a.png')]);
});

test('ways to write a path', { skip }, async () => {
  const n = await nvim([
    '![a](my pic.png)', '![a](my%20plot.png)', '![a](<angle pic.png>)', "![a](it's.png)", '![a](~/x.png)',
    '![a](title.png "A title")', '  ![a](indented.png)  ', '![a](/abs/b.png)', '![a](../up.png)', '![a](100%25.png)', '![](é.png)', '![a](v(1).png)',
  ].join('\n'), { files: ['notes/100%25.png'] });
  assert.deepEqual(await n.paths(), [
    'notes/my pic.png', 'notes/my plot.png', 'notes/angle pic.png', "notes/it's.png", 'x.png', 'notes/title.png',
    'notes/indented.png', null, 'up.png', 'notes/100%25.png', 'notes/é.png', 'notes/v(1).png',
  ].map((f) => (f ? n.at(f) : '/abs/b.png')));
});

test('not shown: links in a sentence, on the web, or in a code block', { skip }, async () => {
  const n = await nvim([
    'See ![a](a.png)', '![a](a.png) and more', '![a](a.png) (note)', '![a](a.png) ![b](a.png)', '![a]()', '![a](https://x.org/a.png)', '![a](data:image/png;base64,AA)', '[a](a.png)',
    '```', '![a](a.png)', '```', '~~~md', '![a](a.png)', '```', '![a](a.png)', '~~~', '![real](b.png)',
  ].join('\n'));
  assert.deepEqual(await n.paths(), [n.at('notes/b.png')]);
});

test('only in markdown', { skip }, async () => {
  const n = await nvim('![a](a.png)\n', { name: 'note.txt' });
  assert.deepEqual(await n.paths(), []);
});

test('rows are reserved below the link, one marker each', { skip }, async () => {
  const n = await nvim('text\n![a](a.png)\nmore\n');
  await n.call({ known: { [n.at('notes/a.png')]: { id: ID, w: 400, h: 200 } } });
  const rows = await n.rows();
  assert.deepEqual(rows.map((r) => r.line), [2]);
  assert.deepEqual(rows[0].rows, Array.from({ length: 10 }, (_, i) => `[mt-img ${ID} ${i + 1}/10x50]`));
});

test('sized to the width and half the height of the window', { skip }, async () => {
  const n = await nvim('![a](a.png)\n');
  const size = async (w, h, setup) => {
    await n.lua(`${setup} return 1`);
    await n.call({ known: { [n.at('notes/a.png')]: { id: ID, w, h } } });
    return boxOf((await n.rows())[0] ?? { rows: [] });
  };
  assert.equal(await size(400, 200, 'vim.cmd("vsplit | enew | wincmd p | vertical resize 30")'), '6x30');
  assert.equal(await size(400, 200, 'vim.cmd("only | set columns=100")'), '10x50');
  // a 40-row window: at most 20 rows, and the width in proportion
  assert.equal(await size(400, 4000, 'vim.cmd("resize 40")'), '20x5');
  assert.equal(await size(1, 1, ''), '1x1');
  // no room for a marker: nothing
  assert.equal(await size(400, 200, 'vim.cmd("vsplit | enew | wincmd p | vertical resize 20")'), undefined);
});

test('the number column is not room for the image', { skip }, async () => {
  const n = await nvim('![a](a.png)\n');
  await n.lua('vim.wo.number = true; vim.wo.numberwidth = 10; return 1');
  await n.call({ known: { [n.at('notes/a.png')]: { id: ID, w: 4000, h: 800 } } });
  assert.equal(boxOf((await n.rows())[0]), '8x90');
});

test('a note in two windows is sized for the narrower one', { skip }, async () => {
  const n = await nvim('![a](a.png)\n');
  await n.lua('vim.cmd("vsplit | vertical resize 30"); return 1');
  await n.call({ known: { [n.at('notes/a.png')]: { id: ID, w: 400, h: 200 } } });
  assert.deepEqual((await n.rows()).map(boxOf), ['6x30']);
});

test('rows follow the link, and an unchanged call touches nothing', { skip }, async () => {
  const n = await nvim('![a](a.png)\n\n![b](b.png)\n');
  const known = { [n.at('notes/a.png')]: { id: ID, w: 400, h: 200 }, [n.at('notes/b.png')]: { id: 'fedc9876', w: 400, h: 40 } };
  await n.call({ known });
  const first = await n.rows();
  assert.deepEqual(first.map((r) => [r.line, boxOf(r)]), [[1, '10x50'], [3, '2x50']]);
  await n.call({ known });
  assert.deepEqual(await n.rows(), first);
  await n.lua('vim.api.nvim_buf_set_lines(0, 0, 0, false, { "new", "lines" }); return 1');
  await n.call({ known });
  assert.deepEqual(await n.rows(), first.map((r) => ({ ...r, line: r.line + 2 })));
  // the first link now names the second image, the second link is gone
  await n.lua('vim.api.nvim_buf_set_lines(0, 2, 5, false, { "![a](b.png)", "", "text" }); return 1');
  await n.call({ known });
  assert.deepEqual((await n.rows()).map((r) => [r.line, boxOf(r), r.rows[0].slice(8, 16)]), [[3, '2x50', 'fedc9876']]);
});

test('an image no longer known loses its rows', { skip }, async () => {
  const n = await nvim('![a](a.png)\n');
  await n.call({ known: { [n.at('notes/a.png')]: { id: ID, w: 400, h: 200 } } });
  await n.call();
  assert.deepEqual(await n.rows(), []);
});

test('two mathterm windows on one nvim: the first keeps its size, the second still gets the paths', { skip }, async () => {
  const n = await nvim('![a](a.png)\n');
  const known = { [n.at('notes/a.png')]: { id: ID, w: 400, h: 200 } };
  await n.call({ owner: 'a', known });
  const first = await n.rows();
  assert.deepEqual(await n.paths({ owner: 'b', cell: [16, 40], known }), [n.at('notes/a.png')]);
  assert.deepEqual(await n.rows(), first);
});

test('the note, its modified flag and its undo history are not touched', { skip }, async () => {
  const n = await nvim('![a](a.png)\n');
  await n.call({ known: { [n.at('notes/a.png')]: { id: ID, w: 400, h: 200 } } });
  assert.equal((await n.rows()).length, 1);
  assert.deepEqual(await n.untouched(), [false, 0]);
  assert.deepEqual(await n.lua('return vim.api.nvim_buf_get_lines(0, 0, -1, false)'), ['![a](a.png)']);
});

test('everything is gone 5 seconds after the last call, and another window can take over', { skip }, async () => {
  const n = await nvim('![a](a.png)\n');
  const known = { [n.at('notes/a.png')]: { id: ID, w: 400, h: 200 } };
  await n.call({ owner: 'a', known });
  await new Promise((r) => setTimeout(r, 3500));
  await n.call({ owner: 'a', known }); // still there: the 5 seconds start over
  await new Promise((r) => setTimeout(r, 3500));
  assert.equal((await n.rows()).length, 1);
  await new Promise((r) => setTimeout(r, 2500));
  assert.deepEqual(await n.rows(), []);
  await n.call({ owner: 'b', cell: [16, 40], known });
  assert.deepEqual((await n.rows()).map(boxOf), ['5x25']);
});
