// Auto-detect tests: ui/automath.js runs against a real (headless) xterm buffer, with renderer.js's
// DOM helpers stubbed. Covers detection and layout decisions (findMath: what's typeset, where, how many
// rows), not pixels: overlay sizing needs the webview (`npm run shot`).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const katex = require('katex');
const { Terminal } = require('@xterm/headless');

const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8');
const THEMES = src('themes.js'), AUTOMATH = src('automath.js');

// A terminal with automath.js loaded. `screen(lines, opts)` writes them, parks the cursor and returns
// findMath()'s items, trimmed to the fields worth asserting on.
function setup({ cols = 80, rows = 24, config = {} } = {}) {
  const term = new Terminal({ cols, rows, allowProposedApi: true });
  const clock = { t: 1e6 };
  const ctx = vm.createContext({
    term, katex, config, console, setTimeout,
    INLINE_OVERFLOW: 1.0, keyBindings: [],
    cellSize: () => [8, 16], fitInk() {}, flash() {}, invoke: async () => '',
    katexFonts: new Promise(() => {}), setInterval: () => 0, requestAnimationFrame: () => 0,
    performance: { now: () => clock.t },
    document: { createElement: () => ({}) },
  });
  vm.runInContext(THEMES, ctx);
  term.options.theme = Object.fromEntries([['foreground', '#ffffff'], ['background', '#000000'],
    ...vm.runInContext('ANSI_KEYS', ctx).map((k, i) => [k, `#0000${i.toString(16).padStart(2, '0')}`])]);
  Object.defineProperty(term, 'element', { value: { querySelector: () => ({ appendChild() {} }) } });
  term.onRender = () => {};
  vm.runInContext(AUTOMATH, ctx);
  const write = (s) => new Promise((r) => term.write(s, r));
  // Values from the vm context are another realm's arrays (deepEqual rejects them), so results are cloned.
  const plain = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
  const g = (name) => {
    const v = vm.runInContext(name, ctx);
    return typeof v === 'function' ? (...a) => plain(v(...a)) : v;
  };
  // cursor: [row, col] (0-based) to leave it on; false hides it (and lets HIDE_GRACE pass). Default: on a
  // new blank row after the text, like a shell prompt.
  async function screen(lines, { cursor } = {}) {
    await write(lines.join('\r\n'));
    if (cursor === false) { await write('\x1b[?25l'); clock.t += 1000; }
    else if (cursor) await write(`\x1b[${cursor[0] + 1};${cursor[1] + 1}H`);
    else await write('\r\n');
    return plain(vm.runInContext('findMath()', ctx).map(pick));
  }
  return { term, write, screen, g };
}
const pick = (f) => Object.fromEntries(Object.entries({
  y: f.y, rows: f.rows, x0: f.x0, x1: f.x1, top: f.top, span: f.span, tex: f.tex, display: f.display,
  centered: f.centered, wrapped: f.wrapped, joined: f.joined, reflow: f.reflow,
  head: f.head, body: f.body, parts: (f.parts ?? f.segs)?.map((p) => p.tex ?? p.runs.map((r) => r.s).join('')),
}).filter(([, v]) => v !== undefined));
const texs = (found) => found.flatMap((f) => (f.joined ? f.parts.filter((_, i) => i % 2 === 0)
  : f.reflow ? f.parts.filter((p) => !p.includes(' ') && !/^[a-z]+$/.test(p)) : [f.tex]));

// ---- inline math ----

test('inline $..$ covers exactly its cells', async () => {
  const f = await setup().screen(['area is $x^2$ here']);
  assert.deepEqual(texs(f), ['x^2']);
  const j = f[0];
  assert.ok(j.joined, 'text after the math is joined into the overlay');
  assert.equal(j.x0, 8);
  assert.equal(j.x1, 18);
});

test('lone inline math at the end of a row is a plain overlay', async () => {
  const [f] = await setup().screen(['area is $x^2$']);
  assert.equal(f.joined, undefined);
  assert.deepEqual([f.x0, f.x1, f.tex, f.display], [8, 13, 'x^2', false]);
});

test('all four delimiters', async () => {
  const f = await setup().screen(['$a$', '', '\\(b\\)', '', '$$c$$', '', '\\[d\\]']);
  assert.deepEqual(f.map((x) => [x.tex, x.display]), [['a', false], ['b', false], ['c', true], ['d', true]]);
});

test('currency and spaced dollars are not math', async () => {
  assert.deepEqual(await setup().screen(['costs $5 and $10 total', 'a $ b $ c', 'escaped \\$x$']), []);
});

test('inline `code` is skipped, math after it is not', async () => {
  const f = await setup().screen(['run `echo $HOME$` then $y$']);
  assert.deepEqual(texs(f), ['y']);
});

test('``` fences are skipped', async () => {
  assert.deepEqual(await setup().screen(['```', '$x$', '$$', 'y', '$$', '```']), []);
});

test('fence opened above the viewport is still a fence', async () => {
  const lines = ['```', ...Array.from({ length: 30 }, (_, i) => `code ${i}`), '$x$', '$$y$$'];
  assert.deepEqual(await setup({ rows: 10 }).screen(lines), []);
});

test('cursor row shows source', async () => {
  const t = setup();
  assert.deepEqual(await t.screen(['$x$', '$y$'], { cursor: [0, 1] }).then(texs), ['y']);
});

test('hidden cursor (Claude Code) does not block its row', async () => {
  assert.deepEqual(await setup().screen(['$x$'], { cursor: false }).then(texs), ['x']);
});

test('wide characters before math keep cell columns', async () => {
  const [f] = await setup().screen(['中文 $x$']);
  assert.deepEqual([f.x0, f.x1], [5, 8]);
});

test('two matches with text between are joined, text redrawn in between', async () => {
  const [f] = await setup().screen(['$a$ and $b$ end']);
  assert.ok(f.joined);
  assert.deepEqual(f.parts, ['a', ' and ', 'b', ' end']);
});

test('matches are not joined across a box-drawn │', async () => {
  const f = await setup().screen(['│ $a$ │ text │ $b$ │']);
  assert.equal(f.length, 2);
});

// ---- growing and centering ----

test('one-line $$..$$ between blank rows grows and centers', async () => {
  const [f] = await setup().screen(['text', '', '', '', '$$E=mc^2$$', '', '', '', 'more']);
  assert.deepEqual([f.y, f.top, f.span, f.centered, f.x0, f.x1], [4, 1, 7, true, 0, 80]);
});

test('inline math grows symmetrically', async () => {
  const [f] = await setup().screen(['', '', '$x$', '', 'text']);
  assert.deepEqual([f.top, f.span], [1, 3]);
});

test('two display lines share the gap between them', async () => {
  const f = await setup().screen(['$$a$$', '', '', '', '$$b$$']);
  assert.equal(f[0].top + f[0].span, f[1].top, 'touching, not overlapping');
});

test('display math takes the whole gap it shares with inline math', async () => {
  const f = await setup().screen(['for $k$ steps', '', '$$P=Q$$', '', 'some $r$ here']);
  assert.deepEqual([f[1].top, f[1].span], [1, 3]);
});

test('display math beside text keeps its position', async () => {
  const [f] = await setup().screen(['so $$a=b$$ holds']);
  assert.equal(f.centered, undefined);
});

test('editor line-number gutter stays visible when centering', async () => {
  const [f] = await setup().screen(['  12 $$a=b$$']);
  assert.deepEqual([f.centered, f.x0], [true, 5]);
});

// ---- multi-row blocks ----

test('$$ block on its own rows', async () => {
  const [f] = await setup().screen(['$$', 'a + b', '= c', '$$']);
  assert.deepEqual([f.y, f.rows, f.tex.replace(/\s+/g, ' '), f.display], [0, 4, 'a + b = c', true]);
});

test('\\[ block', async () => {
  const [f] = await setup().screen(['\\[', 'x', '\\]']);
  assert.deepEqual([f.rows, f.tex], [3, 'x']);
});

test('block with the cursor inside shows source', async () => {
  assert.deepEqual(await setup().screen(['$$', 'x', '$$'], { cursor: [1, 0] }), []);
});

test('block whose opener scrolled off: stray closer does not shift later pairs', async () => {
  const f = await setup().screen(['x^2', '$$', 'where $a$ is real', '$$', '\\frac{a}{b}', '$$'], { cursor: false });
  assert.deepEqual(texs(f).sort(), ['\\frac{a}{b}', 'a', 'x^2'], 'both blocks, plus the inline $a$ in the prose row');
});

test('soft-wrapped block row joins without a space', async () => {
  const f = await setup({ cols: 20 }).screen(['$$', '\\underbrace{a+b}_{n}', '$$']);
  assert.deepEqual(texs(f), ['\\underbrace{a+b}_{n}']);
});

test('nvim line numbers before $$ rows', async () => {
  const [f] = await setup().screen(['  1 $$', '  2 x', '  3 $$']);
  assert.equal(f.tex, 'x');
});

// ---- soft wraps ----

test('long display line wrapped alone on its rows covers them full-width', async () => {
  const tex = 'a + '.repeat(15) + 'b';
  const [f] = await setup({ cols: 40 }).screen([`  $$${tex}$$`]);
  assert.deepEqual([f.wrapped, f.rows, f.x0, f.x1, f.tex], [true, 2, 0, 40, tex]);
});

test('inline math wrapped mid-sentence reflows the whole line', async () => {
  const [f] = await setup({ cols: 20 }).screen(['some words and $x^2+y^2$ more', 'next']);
  assert.deepEqual([f.reflow, f.y, f.rows, f.x0, f.x1, f.top, f.span], [true, 0, 2, 0, 20, 0, 2]);
  assert.deepEqual(f.parts, ['some words and ', 'x^2+y^2', ' more']);
});

test('wrapped line with one-row math reflows too (no word split at the edge)', async () => {
  const [f] = await setup({ cols: 20 }).screen(['$a$ then some words for you']);
  assert.ok(f.reflow);
  assert.deepEqual(f.parts, ['a', ' then some words for you']);
});

test('whitespace across a wrap collapses to one space (nvim linebreak padding + gutter)', async () => {
  const f = await setup({ cols: 20 }).screen(['$a$ on both sides'.padEnd(20) + '    gives', 'next']);
  assert.deepEqual(f[0].parts, ['a', ' on both sides gives']);
});

test('nvim wrap (unnumbered row under a numbered gutter) joins and reflows', async () => {
  const f = await setup({ cols: 40 }).screen(['  1 intro', '  2 $P$ then $\\lim_{n \\to', '    \\infty} a$ ok', '  3 end']);
  const r = f.find((x) => x.reflow);
  assert.deepEqual([r.y, r.rows, r.parts.map((p, i) => (i === 3 ? p.replace(/\s+/g, ' ') : p))], [1, 2, ['  2 ', 'P', ' then ', '\\lim_{n \\to \\infty} a', ' ok']]);
});

test('nvim wrap without linebreak joins a split word', async () => {
  const f = await setup({ cols: 16 }).screen(['  1 intro', '  2 see $x$ abwo', '    rd', '  3 end']);
  assert.deepEqual(f.find((x) => x.reflow).parts, ['  2 see ', 'x', ' abword']);
});

test('cursor on any row of a wrapped line shows its source', async () => {
  assert.deepEqual(await setup({ cols: 20 }).screen(['some words and $x^2+y^2$ more'], { cursor: [1, 3] }), []);
});

test('inline code in a wrapped line stays text', async () => {
  const [f] = await setup({ cols: 20 }).screen(['run `$x$` and then $y$ ok']);
  assert.deepEqual(f.parts, ['run `$x$` and then ', 'y', ' ok']);
});

// ---- panes ----

test('tmux side-by-side panes are scanned separately', async () => {
  const rows = 10, lines = [];
  for (let y = 0; y < rows - 1; y++) {
    const l = y === 1 ? '$$' : y === 2 ? 'x^2' : y === 3 ? '$$' : '';
    const r = y === 5 ? '$y$' : '';
    lines.push(l.padEnd(39) + '│' + r);
  }
  const f = await setup({ rows }).screen(lines, { cursor: [0, 45] });
  assert.deepEqual(f.map((x) => [x.tex, x.x0 >= 40]), [['x^2', false], ['y', true]]);
});

// ---- markdown tables: left as text, math in cells still typeset ----

test('markdown table: only its math is typeset', async () => {
  const f = await setup().screen(['| a | b |', '|:-|-:|', '| $x$ | 2 |']);
  assert.deepEqual(texs(f), ['x']);
});

// ---- pure helpers ----

test('unstrip repairs eaten escapes', () => {
  const u = setup().g('unstrip');
  assert.equal(u('\\sin!\\left(x\\right)'), '\\sin\\!\\left(x\\right)');
  assert.equal(u('O!\\left(n\\right)'), 'O\\!\\left(n\\right)');
  assert.equal(u('n!'), 'n!');
  assert.equal(u('\\underbrace{a+b}{n}'), '\\underbrace{a+b}_{n}');
  assert.equal(u('\\underbrace{a+b}_{n}'), '\\underbrace{a+b}_{n}');
  assert.equal(u('a,\\times,b'), 'a\\,\\times\\,b');
  assert.equal(u('\\begin{bmatrix}1 & 2 \\ 3 & 4\\end{bmatrix}'), '\\begin{bmatrix}1 & 2 \\\\ 3 & 4\\end{bmatrix}');
  assert.equal(u('a\\ b'), 'a\\ b', 'control space outside environments is left alone');
});

test('unstrip puts back the backslash of \{ and \}', () => {
  const u = setup().g('unstrip');
  // a delimiter has to follow these, and a bare brace isn't one
  assert.equal(u('f(x) = \\left{ x \\right.'), 'f(x) = \\left\\{ x \\right.');
  assert.equal(u('\\bigl{ a \\bigr}'), '\\bigl\\{ a \\bigr\\}');
  assert.equal(u('\\big{(} a \\big{)}'), '\\big{(} a \\big{)}', 'a delimiter in braces is valid LaTeX');
  // braces around a list or a condition, which grouping never needs
  assert.equal(u('{1, \\ldots, m}'), '\\{1, \\ldots, m\\}');
  assert.equal(u('x \\in {0, 1}'), 'x \\in \\{0, 1\\}');
  assert.equal(u('S = { x \\in \\mathbb{R} : x^{2} < 2 }'), 'S = \\{ x \\in \\mathbb{R} : x^{2} < 2 \\}');
  assert.equal(u('{ x | x > 0 }'), '\\{ x | x > 0 \\}');
  assert.equal(u('\\{1, 2\\}'), '\\{1, 2\\}', 'already escaped');
  for (const t of ['x^{a, b}', 'x_{i, j}', '\\frac{a, b}{c, d}', '\\mathbf {a, b}', '\\sqrt[3]{a, b}', '1{,}000', '{n \\choose k}',
    '{x}', '{\\bf a, b}', '{f(a, b)}', '\\begin{array}{c|c}a, b\\end{array}', '{\\displaystyle a, b}']) assert.equal(u(t), t);
});

// `\\{F\\}` is how markdown that eats one backslash wants `\{F\}` written: nvim shows it that way in normal mode, and both
// backslashes in insert mode.
test('doubled backslashes on a pair of braces are one', async () => {
  const u = setup().g('unstrip');
  assert.equal(u('{A, B}  \\rightarrow  \\\\{F\\\\}'), '\\{A, B\\}  \\rightarrow  \\{F\\}');
  assert.equal(u('\\\\{ \\\\{a\\\\}, x_{n} \\\\}'), '\\{ \\{a\\}, x_{n} \\}');
  assert.equal(u('\\left\\\\{ x \\right\\\\}'), '\\left\\{ x \\right\\}');
  for (const t of ['a \\\\{b} c', 'a \\\\\\{b\\}', '\\\\{a', '\\substack{a\\\\b\\\\}', '\\begin{matrix}a\\\\{b}\\\\c\\end{matrix}']) assert.equal(u(t), t);
  const math = '\x1b[38;2;137;180;250m', br = '\x1b[38;2;147;153;178m';
  const f = await setup().screen([`${math}$x_${br}{${math}n${br}}${math}$`, '', `${math}$a \\\\{F\\\\}$\x1b[0m`]);
  assert.deepEqual(texs(f), ['x_{n}', 'a \\{F\\}']);
});

// nvim in normal mode conceals the backslash of `\{` in markdown. With treesitter, grouping braces have the bracket
// color and the concealed ones the math's, as captured from nvim 0.12 (catppuccin).
test('concealed \\{ is told from grouping by its color', async () => {
  const math = '\x1b[38;2;137;180;250m', br = '\x1b[38;2;147;153;178m';
  const lines = [`${math}$x_${br}{${math}n${br}}${math}$`, '', `${math}$\\{y_n\\}$`.replace(/\\/g, ''), '', `${math}$${br}{${math}z${br}}${math}$`, '',
    `${math}$$`, `A = {`, `y_${br}{${math}n${br}}${math} }`, '$$', '\x1b[0m'];
  const got = async (l) => texs(await setup().screen(l)).map((t) => t.replace(/\s+/g, ' ')).sort();
  assert.deepEqual(await got(lines), ['A = \\{ y_{n} \\}', '\\{y_n\\}', 'x_{n}', '{z}']);
  const plainText = lines.map((l) => l.replace(/\x1b\[[\d;]*m/g, ''));
  assert.deepEqual(await got(plainText), ['A = { y_{n} }', 'x_{n}', '{y_n}', '{z}'], 'no colors: nothing to go by');
});

test('marked braces are redrawn as braces in the text around math', async () => {
  const math = '\x1b[38;2;137;180;250m', br = '\x1b[38;2;147;153;178m';
  const f = await setup({ cols: 30 }).screen([`${math}$x_${br}{${math}n${br}}${math}$ and {b} then some more words here`]);
  assert.ok(f[0].parts.join('').endsWith(' and {b} then some more words here'), JSON.stringify(f));
});

test('compact drops display-size commands only', () => {
  const c = setup().g('compact');
  assert.equal(c('\\dfrac{\\lambda}{\\mu}x + \\dbinom{n}{k}'), '\\frac{\\lambda}{\\mu}x + \\binom{n}{k}');
  assert.equal(c('\\displaystyle\\sum_i x_i'), '\\sum_i x_i');
  assert.equal(c('\\tfrac12 \\delta'), '\\tfrac12 \\delta');
});

test('ignore list matches argument basenames', () => {
  const t = setup();
  const m = t.g('ignoreMatch');
  assert.equal(m('nvim /home/u/hw7.tex'), 'hw7.tex');
  assert.equal(m('nvim notes.md'), null);
  assert.equal(m('vim My Paper.TEX'), 'Paper.TEX', 'ps does not quote: a name with spaces still matches');
});

test('invalid LaTeX does not render', () => {
  assert.equal(setup().g('katexHtml')('\\frac{', false), null);
});

test('a row break printed as one backslash (markdown ate one) still renders', () => {
  const k = setup().g('katexHtml');
  assert.ok(k('\\begin{pmatrix}0.1&0.2\\0.3&0.4\\end{pmatrix}', true));
  assert.equal(k('\\0', false), k('\\\\0', false)); // only ever retried as \\, never altered otherwise
});

// ---- KaTeX rendering ----

test('invalid LaTeX stays source, beside valid math too', async () => {
  const f = await setup().screen(['bad $\\foo$ then $x$ end']);
  assert.deepEqual(f.map((x) => x.parts), [['x', ' end']]);
});

test('ink is measured with a class KaTeX really uses', () => {
  const sel = /querySelectorAll\('\.(katex-strut)'\)/.exec(src('renderer.js'))?.[1];
  assert.ok(katex.renderToString('x').includes(`class="${sel}"`));
});

test('\\label is dropped, links are styled but no anchors, other untrusted commands stay source', () => {
  const k = setup().g('katexHtml');
  assert.ok(k('a=b \\label{eq:1}', true));
  assert.ok(!k('a=b \\label{eq:1}', true).includes('>eq'));
  for (const t of ['\\href{http://a.b}{x}', '\\url{https://a.b/c}']) {
    assert.ok(k(t, false), t);
    assert.doesNotMatch(k(t, false), /<a\b|href=/, 'the window could be navigated through it');
  }
  assert.equal(k('\\href{javascript:alert(1)}{x}', false), null);
  assert.equal(k('\\includegraphics{x.png}', false), null);
});

// What's on screen must be readable: a command an agent asks to run, or a diff, could hide a part of itself in math.
test('math that could hide text stays source', () => {
  const k = setup().g('katexHtml');
  for (const t of ['\\phantom{";touch PWNED;"}', '\\hphantom{touch}', '\\vphantom{a;b}', '\\phantom{\\text{not}}', 'x \\label{;touch PWNED;}',
    'x % touch PWNED', '\\def\\x#1{}\\x{touch PWNED}', '\\newcommand{\\x}{y} z', '\\let\\x y', '\\mathchoice{a}{b}{touch}{d}',
    '\\@secondoftwo{touch}{x}', '\\TextOrMath{touch}{x}', '\\message{touch}x', '\\show x', '\\html@mathml{a}{b}', '\\smash[touch]{x}',
    '\\color{transparent}touch', '\\textcolor{black}{touch}', '\\color{#1e1e1e}touch', '\\colorbox{red}{\\color{red}touch}',
    '\\hspace{-50em}touch', '\\kern-40em x', '\\rlap{touch}\\rule{9em}{1em}', '\\href{https://a.b/;touch}{x}',
    'ab\\mkern-9mu\\rule{9em}{1em}', 'touch \\\\[-2em] x', '\\!'.repeat(200) + 'x']) assert.equal(k(t, false), null, t);
  for (const t of ['\\phantom{-}1', '\\vphantom{\\frac{a}{b}} x', '\\hphantom{x_1 +} y', '\\color{red} x', '\\textcolor{blue}{x + y}', '50\\%',
    'a\\!\\left(b\\right)', '\\mathrel{\\perp\\mkern-9mu\\perp}', '\\smash{x}', '\\smash[b]{x}', 'x \\hspace{1cm} \\text{if } x > 0',
    '\\rlap{/}p', '\\begin{matrix} a \\\\[-3pt] b \\end{matrix}', '\\rule{1em}{1pt}']) assert.ok(k(t, false), t);
});

test('every KaTeX command that drops its arguments is covered', (t0) => {
  t0.mock.method(console, 'warn', () => {}); // KaTeX's notes on text-only accents
  const k = setup().g('katexHtml');
  const all = [...fs.readFileSync(require.resolve('katex/dist/katex.js'), 'utf8').matchAll(/["'`]\\\\([a-zA-Z@]+\*?)["'`]/g)].map((m) => `\\${m[1]}`);
  assert.ok(all.length > 900);
  for (const c of new Set(all)) {
    for (const t of [`${c}{QQQ}{WWW}{ZZZ}{JJJ}`, `${c}{QQQ}{WWW}`, `${c}{QQQ}`, `${c}[QQQ]{WWW}`, `${c}{1em}{QQQ}`, `${c}{\\x}{QQQ}`, `\\text{${c}{QQQ}{WWW}}`]) {
      const h = k(t, false);
      if (h === null) continue;
      const seen = h.replace(/<span[^>]*color:transparent[^>]*>[^<]*<\/span>|<span class="katex-mathml">.*?<\/math><\/span>/g, '').replace(/<[^>]*>/g, '');
      for (const w of t.match(/QQQ|WWW|ZZZ|JJJ/g)) assert.ok(seen.split(w[0]).length > 3, `${t} hides ${w}`);
    }
  }
});

test('floods of math stay cheap', async () => {
  const t = setup({ cols: 400, rows: 110 });
  await t.write('\\('.repeat(400 * 100 / 2));
  const t0 = performance.now();
  t.g('findMath')();
  assert.ok(performance.now() - t0 < 150, `${performance.now() - t0} ms`);
  const t1 = performance.now();
  t.g('unstrip')(`${'{a, '.repeat(20000)}b${'}'.repeat(20000)}`);
  assert.ok(performance.now() - t1 < 150, `nested sets: ${performance.now() - t1} ms`);
  const k = t.g('katexHtml');
  assert.equal(k('x+'.repeat(5000) + 'x', false), null, 'too long');
  for (let i = 0; i < 2500; i++) k(`x_{${i}}`, false);
  assert.ok(t.g('htmlCache').size <= 2000);
});

test('\\[ .. \\] with a row spacing \\\\[2pt] is still one match', async () => {
  assert.deepEqual(texs(await setup().screen(['\\[ \\begin{matrix} a \\\\[2pt] b \\end{matrix} \\]'])), ['\\begin{matrix} a \\\\[2pt] b \\end{matrix}']);
});

test('$$ block with content on its delimiter rows', async () => {
  const [f] = await setup().screen(['$$\\begin{aligned}', 'a &= b \\\\', 'c &= d', '\\end{aligned}$$']);
  assert.deepEqual([f.y, f.rows, f.display], [0, 4, true]);
  assert.equal(f.tex.replace(/\s+/g, ' '), '\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}');
  const g = await setup().screen(['\\[ x = y', '+ z \\]', '', '$$', 'w$$']);
  assert.deepEqual(g.map((x) => [x.y, x.rows, x.tex.replace(/\s+/g, ' ')]), [[0, 2, 'x = y + z'], [3, 2, 'w']]);
});

test('a $$ that only looks like an opener leaves the rows after it alone', async () => {
  const f = await setup().screen(['$$ is the pid \\foo', 'where $a$', 'also $$']);
  assert.deepEqual(texs(f), ['a']);
});

test('markdown table cells keep their columns', async () => {
  const f = await setup().screen(['| $x$ | 2 | $y$ z |']);
  assert.deepEqual(f.map((x) => [x.x0, x.x1]), [[2, 5], [12, 17]]);
});

test('a box reaching the pane edge is not a wrapped line', async () => {
  const rows = 8, lines = Array.from({ length: rows - 1 }, (_, y) => (
    y === 2 ? '│ see $x$ and      │' : y === 3 ? '│ more $y$ text    │' : ''.padEnd(20)) + '│ right');
  const f = await setup({ rows, cols: 40 }).screen(lines, { cursor: false });
  assert.ok(f.length === 2 && f.every((x) => x.joined));
});

test('math and redrawn text keep dim, bold-bright, strikethrough and hidden', async () => {
  const t = setup();
  await t.write('\x1b[2m$a$ d\x1b[0m\r\n\x1b[1;34m$b$ b\x1b[0m\r\n\x1b[9m$c$ s\x1b[0m\r\n\x1b[8m$d$ h\x1b[0m\r\n');
  const [dim, bold, strike, hidden] = t.g('findMath')().map((f) => f.parts);
  assert.match(dim[0].fg, /50%/);
  assert.equal(dim[0].fg, dim[1].runs[0].fg);
  assert.equal(bold[0].fg, '#00000c', 'bold blue is drawn bright, as xterm does');
  assert.equal(strike[1].runs[0].k, true);
  assert.deepEqual([hidden[0].fg, hidden[1].runs[0].fg], ['transparent', 'transparent']);
});

test('a joined row keeps each part\'s own background', async () => {
  const t = setup();
  await t.write('\x1b[41m$a$\x1b[0m ok \x1b[44m$b$\x1b[0m end\r\n');
  const [f] = t.g('findMath')();
  assert.equal(f.bg, '#000000');
  assert.deepEqual(f.parts.filter((p) => p.tex).map((p) => p.bg), ['#000001', '#000004']);
});

test('display math does not spread its background over other cells', async () => {
  const [f] = await setup().screen(['', '\x1b[44m $$x^2$$ \x1b[0m', '']);
  assert.deepEqual([f.centered, f.x0, f.x1, f.top, f.span], [undefined, 1, 8, 1, 1]);
});

test('a number gutter with its own background does not stop centering', async () => {
  const [f] = await setup().screen(['\x1b[48;5;236m  12 \x1b[0m$$a=b$$']);
  assert.deepEqual([f.centered, f.x0, f.x1], [true, 5, 80]);
});

// ---- math the screen gives only part of, or hints at ----

test('fence opened far up in the scrollback', async () => {
  const lines = ['```', ...Array.from({ length: 900 }, (_, i) => `code ${i}`), '$x$'];
  assert.deepEqual(await setup({ rows: 10 }).screen(lines), []);
});

test('a fence with a language always opens: the screen started inside another one', async () => {
  const f = await setup().screen(['\x1b[?1049h\x1b[Hcode $a$', '```', 'then $x$', '```sh', 'echo $b$', '```', '$y$'], { cursor: false });
  assert.deepEqual(texs(f), ['x', 'y']);
});

test('$$ block cut off at the top of the screen', async () => {
  const f = await setup().screen(['\\frac{a}{b}', '$$', 'text'], { cursor: false });
  assert.deepEqual(f.map((x) => [x.y, x.rows, x.tex]), [[0, 2, '\\frac{a}{b}']]);
});

test('\\[ block whose \\[ is off-screen', async () => {
  const f = await setup().screen(['x^2', '\\]', 'text'], { cursor: false });
  assert.deepEqual(f.map((x) => [x.y, x.rows, x.tex]), [[0, 2, 'x^2']]);
});

test('cut-off block: environments and \\left opened above are reopened, line numbers are not math', async () => {
  const f = await setup().screen(['  7 c &= d \\\\', '  8 e &= f', '  9 \\end{aligned} \\right)', ' 10 $$', ' 11 text'], { cursor: false });
  assert.equal(f[0].tex.replace(/\s+/g, ' '), '\\left.\\begin{aligned}c &= d \\\\ e &= f \\end{aligned} \\right)');
});

test('text above a $$ still being written is not a cut-off block', async () => {
  assert.deepEqual(await setup().screen(['The result is x = 1', '$$', '\\frac{a'], { cursor: false }), []);
  assert.deepEqual(await setup().screen(['结果 = 1', '$$', '\\frac{a'], { cursor: false }), []);
});

test('scrolled back: a block reaching past the top or bottom of the window is whole', async () => {
  const t = setup({ rows: 6 });
  const lines = ['intro', '$$', '\\begin{aligned}', 'a &= b \\\\', 'c &= d', '\\end{aligned}', '$$', ...Array(12).fill('text')];
  await t.screen(lines);
  const at = (top) => { t.term.scrollToLine(top); return t.g('findMath')().map((f) => [f.y, f.rows]); };
  assert.deepEqual(at(3), [[-2, 6]]);
  assert.deepEqual(at(0), [[1, 6]]);
  assert.deepEqual(at(7), [], 'fully off-screen: nothing to draw');
});

test('code block without fences (own background): variables are not math, real math is', async () => {
  const bg = '\x1b[48;5;236m';
  assert.deepEqual(await setup().screen([`${bg}echo $PATH$ ok\x1b[0m`, `${bg}x=$y$\x1b[0m`]), []);
  assert.deepEqual(texs(await setup().screen(['text', `${bg}is $x^2$ ok\x1b[0m`, 'text'])), ['x^2']);
});

test('a background painted everywhere (an editor theme) is not a code block', async () => {
  const f = await setup({ rows: 4, cols: 20 }).screen(Array(4).fill(`\x1b[48;5;236m${'see $x$'.padEnd(20)}\x1b[0m`), { cursor: false });
  assert.equal(f.length, 4);
});

test('shell variables side by side are not math', async () => {
  assert.deepEqual(await setup().screen(['cd $HOME/$USER', 'echo "$a"."$b" ${x}${y} $(p)/$(q)', 'scp $host:$dir .']), []);
  assert.deepEqual(texs(await setup().screen(['the $n$th and $k$-means'])), ['n', 'k']);
});

test('inline math broken over rows by a real newline reflows, keeping the indent', async () => {
  const [f, ...rest] = await setup({ cols: 60 }).screen(['● We know that $\\alpha + \\beta', '  = \\gamma$ holds here.', '  Next row.']);
  assert.equal(rest.length, 0);
  assert.deepEqual([f.reflow, f.y, f.rows, f.x0, f.x1], [true, 0, 2, 0, 30]);
  assert.deepEqual(f.parts.map((p) => p.replace(/\s+/g, ' ')), ['● We know that ', '\\alpha + \\beta = \\gamma', ' holds here.']);
});

test('math broken over rows in a numbered editor keeps the line numbers', async () => {
  const [f] = await setup({ cols: 60 }).screen(['  1 Intro', '  2 so $a^2 +', '  3 b^2$ ok', '  4 end']);
  assert.deepEqual([f.reflow, f.y, f.rows, f.x0], [true, 1, 2, 4]);
  assert.deepEqual(f.parts.map((p) => p.replace(/\s+/g, ' ')), ['so ', 'a^2 + b^2', ' ok']);
});

test('a dollar amount does not pair with math on the next row', async () => {
  assert.deepEqual(texs(await setup().screen(['it costs $5 or', 'so, not$ much, $x$'])), ['x']);
  assert.deepEqual(await setup().screen(['> so $a +', '> b$ ok']), [], 'a quote marker would end up in the math');
});

test('tmux: panes split inside one half, and blocks on both sides of a horizontal split', async () => {
  const t = setup({ rows: 21, cols: 41 });
  const row = (y) => (y === 10 ? '─'.repeat(20) + '┴' + '─'.repeat(20)
    : y < 10 ? (['$$', 'x^2', '$$'][y - 2] ?? '').padEnd(20) + '│' + (['$$', 'y^2', '$$'][y - 3] ?? '')
      : y === 12 ? '```' : y === 13 ? '$no$' : y === 20 ? '[0] status' : '');
  const f = await t.screen(['\x1b[?1049h\x1b[H' + row(0), ...Array.from({ length: 20 }, (_, y) => row(y + 1))], { cursor: false });
  assert.deepEqual(f.map((x) => [x.tex, x.y, x.x0 >= 21]), [['x^2', 2, false], ['y^2', 3, true]]);
  const u = setup({ rows: 21, cols: 41 });
  const g = await u.screen(['\x1b[?1049h\x1b[H```', 'code', ...Array(6).fill(''), '─'.repeat(41), 'see $z$'], { cursor: false });
  assert.deepEqual(texs(g), ['z'], 'a fence does not reach into the pane below');
});

test('wrapped display math alone on an nvim-numbered line gets its full rows and the blank lines', async () => {
  const a = '$$i \\text{ recurrent} \\iff \\sum_{n=0}^{\\infty} P_{ii}^{(n)} = \\infty \\qquad\\';
  const z = 'qquad i \\text{ transient} \\iff \\sum_{n=0}^{\\infty} P_{ii}^{(n)} < \\infty$$';
  const [f] = await setup().screen(['  1 Theorem', '  2 ', `  3 ${a}`, `    ${z}`, '  4 ', '  5 Proof', '  6 x']);
  assert.equal(f.reflow, undefined);
  assert.deepEqual([f.y, f.rows, f.top, f.span, f.x0, f.x1, f.centered], [2, 2, 1, 4, 4, 80, true]);
});

test('a $$ block line wrapped by nvim (linebreak) keeps the start of its continuation row', async () => {
  const row1 = '  1 \\alpha + \\beta \\;-\\;'.padEnd(40), row2 = '    \\underbrace{x}_{y}';
  const f = (await setup({ cols: 40 }).screen(['  3 Text', '  2 ', '  1 $$', row1, row2, '  1 $$', '  2 ', '  3 Text']))
    .find((x) => x.display);
  assert.equal(f.tex.replace(/\s+/g, ' '), '\\alpha + \\beta \\;-\\; \\underbrace{x}_{y}');
});

test('Claude Code text broken at a tmux pane edge keeps its own breaks and indent', async () => {
  // right pane is 30 wide; the paragraph's first row reaches its edge, the next is indented like Claude Code's
  const right = ['  mod $k$, of the digits so far', '  positions 0 to n.'];
  const rows = 6, lines = Array.from({ length: rows - 1 }, (_, y) => ''.padEnd(19) + '│' + (right[y] ?? ''));
  const f = await setup({ rows, cols: 50 }).screen(lines, { cursor: false });
  assert.deepEqual([texs(f), f.some((x) => x.reflow)], [['k'], false]);
});
