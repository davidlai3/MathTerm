// Auto-detect mode: find LaTeX in whatever is on screen ($..$, $$..$$, \(..\), \[..\]) and typeset it over
// the source's own cells. Works with any program: Claude Code, cat, nvim while editing.
// Overlays are screen-positioned and rebuilt from the viewport after every render, diffed by key, so
// unchanged math is left alone. The cursor row (or a block containing it) keeps showing the source.
// Toggle: Cmd-Shift-M (Ctrl-Shift-M off macOS). Ignore list: `autoDetectIgnore` in config.json.
// Uses `term`, `invoke`, `config`, `flash`, `keyBindings`, `mod`, `isMac`, `cellSize`, `INLINE_OVERFLOW`, `fitInk` from renderer.js
// and `ANSI_KEYS` from themes.js.

let autoMath = true;
function addLayer() {
  const layer = document.createElement('div');
  layer.className = 'auto-layer';
  term.element.querySelector('.xterm-screen').appendChild(layer);
  return layer;
}
// The overlays' backgrounds, all below all of the math: math may reach a little past its row, and the next
// overlay's background would cut it off.
const backLayer = addLayer();
const autoLayer = addLayer();
let autoEls = new Map(); // key (everything but position) -> [{ el, back, top, x0 }] currently shown
const htmlCache = new Map(); // `${display}|${tex}` -> KaTeX HTML, or null if it doesn't parse
const HTML_CACHE_MAX = 2000;
const MAX_TEX = 5000; // characters: a full 30-row block fits

// No space just inside $, closing $ not followed by a digit (so "$5 and $10" is text).
// Nor is a closing $ that starts a shell variable: `${a}${b}`, or one after punctuation (`$HOME/$USER`, `"$a"."$b"`).
// No `│` inside a match, so math can't span an editor's vertical split.
// No second \( or \[ inside either: a row of openers would otherwise each be searched to the end of the text.
const INLINE_RX = /\$\$([^$│]+?)\$\$|(?<![\\$])\$(?=[^\s$])([^$│]+?)(?<=\S)\$(?!\$|\d|\{)(?!(?<=[/:;,.=@"'-]\$)[A-Za-z_(])|\\\(((?:(?!(?<!\\)\\\().)+?)\\\)|\\\[((?:(?!(?<!\\)\\\[).)+?)\\\]/g;
// A row starting with a block delimiter, optionally after an editor's line number: "  12 $$"
const BLOCK_OPEN = /^(\s*(?:\d+\s+)?)(\$\$|\\\[)(.*)$/;
const MAX_BLOCK_ROWS = 30;
// Inline math left open at the end of a row (complete matches taken out), and how many more rows it may run on.
const UNCLOSED = /(?<![\\$])\$\$?(?=[^\s$])[^$]*$|\\[([](?!.*\\[)\]])/;
const MAX_BROKEN = 3;
// An editor's line number at the start of a row: "  12 "
const NUM_GUTTER = /^\s*\d+ /;
// Math may grow into this many empty rows above and below its source (programs like Claude Code put a
// one-line $$..$$ between blank lines). Display math uses all of it; inline math grows symmetrically so it
// stays centered on its text row.
const MAX_GROW = 3;
// When math grew into neighboring rows, keep this much (in rows) clear at the top and bottom so it
// doesn't touch the text around it.
const GROW_MARGIN = 0.25;
// One-row inline math may overflow its row by this much when neither neighbor row has math: KaTeX's
// parentheses are taller than a text row, so at 1.0 `f(x)` shrinks to ~0.86. Text rows have spare padding
// (lineHeight 1.2); a neighbor's math would collide, so with one it stays at INLINE_OVERFLOW.
const LONE_OVERFLOW = 1.1;
// Markdown code: skip rows inside ``` fences and `inline code`.
const FENCE = /^\s*(?:\d+\s+)?(`{3,})([^`]*)$/;
const FENCE_COLS = 40; // a fence is recognized by its row's start: reading only that keeps the whole scrollback cheap
// The fences open after one more fence row `m`. One with a language (```sh) only ever opens; a bare one closes
// the innermost fence if it's at least as long, or opens one.
function fenceStep(open, m) {
  const len = m[1].length, lang = !!m[2].trim(), top = open[open.length - 1];
  if (lang) return top?.lang ? [...open, { len, lang }] : [{ len, lang }];
  if (!top) return [{ len, lang }];
  return len >= top.len ? open.slice(0, -1) : open;
}

// Whether LaTeX-looking text really is math, for guesses that have no delimiters of their own: it has an operator
// or a command, and no words outside \text{..} and the like.
const WORD_ARGS = /\\(?:text\w*|math\w+|operatorname\*?|begin|end|label|tag|color)\s*\{[^{}]*\}|\\[a-zA-Z]+/g;
const isProse = (tex) => /\p{L}{3,}|[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u.test(tex.replace(WORD_ARGS, ' '));
const looksLikeMath = (tex) => /[\\^_=<>+*/-]/.test(tex) && !isProse(tex);
// Text that's math even inside a code block: a command, or a superscript or braced subscript (not `$PATH$`, `$a_b$`).
const STRONG_MATH = /\\[a-zA-Z]|\^|_\{/;

// TUIs (Claude Code) hide the cursor and move it around while redrawing; only a visible cursor marks the
// row being edited. But editors hide it briefly during every redraw too (nvim on each keystroke), and a paint
// in that window would typeset the line being typed for a frame. So for HIDE_GRACE ms after the cursor hides,
// the row it was on still counts as the editing row. DECTCEM is tracked here because xterm doesn't expose
// it; returning false keeps xterm's own handling.
const HIDE_GRACE = 300;
let cursorVisible = true, hiddenAt = 0, hiddenRow = 0, hiddenCol = 0; // hiddenRow: absolute buffer row
for (const [final, vis] of [['h', true], ['l', false]]) {
  term.parser.registerCsiHandler({ prefix: '?', final }, (params) => {
    if (!params.includes(25)) return false;
    if (cursorVisible && !vis) {
      const b = term.buffer.active;
      hiddenAt = performance.now();
      hiddenRow = b.baseY + b.cursorY;
      hiddenCol = b.cursorX;
      setTimeout(queueScan, HIDE_GRACE + 20); // still hidden then (Claude Code): typeset that row too
    }
    cursorVisible = vis;
    queueScan();
    return false;
  });
}
// The editing position: { row (buffer coordinates), x }, or null when there's none.
function editPos() {
  const b = term.buffer.active;
  if (cursorVisible) return { row: b.baseY + b.cursorY, x: b.cursorX };
  return performance.now() - hiddenAt < HIDE_GRACE ? { row: hiddenRow, x: hiddenCol } : null;
}

// The theme's 16 colors and the 256-color cube, to give math its source's colors.
function palette(i) {
  if (i < 16) return term.options.theme[ANSI_KEYS[i]];
  if (i < 232) {
    const v = [0, 95, 135, 175, 215, 255];
    i -= 16;
    return `rgb(${v[Math.floor(i / 36)]},${v[Math.floor(i / 6) % 6]},${v[i % 6]})`;
  }
  const g = 8 + (i - 232) * 10;
  return `rgb(${g},${g},${g})`;
}
function cellColor(cell, wantFg) {
  if (wantFg && cell.isInvisible()) return 'transparent';
  const fg = wantFg !== !!cell.isInverse(); // inverse video swaps the two
  let c;
  if (fg ? cell.isFgDefault() : cell.isBgDefault()) c = term.options.theme[fg ? 'foreground' : 'background'];
  else {
    const v = fg ? cell.getFgColor() : cell.getBgColor();
    const rgb = fg ? cell.isFgRGB() : cell.isBgRGB();
    // like xterm (drawBoldTextInBrightColors): bold text in colors 0-7 is drawn in 8-15
    c = rgb ? `#${v.toString(16).padStart(6, '0')}` : palette(wantFg && v < 8 && cell.isBold() ? v + 8 : v);
  }
  return wantFg && cell.isDim() ? `color-mix(in srgb, ${c} 50%, transparent)` : c;
}
// Whether columns xa..xb of viewport row y have background `bg`.
// ponytail: looks at both ends only, this runs on every scan; check every cell if a patch in between shows.
function hasBg(y, xa, xb, bg) {
  const line = term.buffer.active.getLine(term.buffer.active.viewportY + y);
  return [xa, xb - 1].every((x) => { const c = line?.getCell(x); return !c || cellColor(c, false) === bg; });
}
const matchBg = (f) => (f.c ? cellColor(f.c, false) : term.options.theme.background);

// Redrawn text (joined and reflowed rows): runs of cells with the same colors and attributes.
const cellStyle = (c) => ({ fg: cellColor(c, true), bg: cellColor(c, false), b: !!c.isBold(), i: !!c.isItalic(),
  u: !!c.isUnderline(), k: !!c.isStrikethrough() });
function pushRun(runs, st, s) {
  const prev = runs[runs.length - 1];
  if (prev && ['fg', 'bg', 'b', 'i', 'u', 'k'].every((k) => prev[k] === st[k])) prev.s += s;
  else runs.push({ ...st, s });
}
// `bg`: the overlay's own background, `m`: the row's textMetrics. A span's background only covers the font's
// height, so one that differs is padded out to the full row.
function runSpan(r, bg, m) {
  const sp = document.createElement('span');
  sp.textContent = r.s;
  Object.assign(sp.style, { color: r.fg, fontWeight: r.b ? 'bold' : '', fontStyle: r.i ? 'italic' : '',
    textDecoration: [r.u && 'underline', r.k && 'line-through'].filter(Boolean).join(' ') });
  if (r.bg !== bg) Object.assign(sp.style, { background: r.bg, padding: `${m.pad + m.shift}px 0 ${m.pad - m.shift}px` });
  return sp;
}

// Font for redrawn text, with letter-spacing that corrects the font's advance to the cell width (the WebGL
// renderer rounds cells to device pixels), so text stays on the grid across a whole row.
let advanceCtx = null;
function textStyle(cw) {
  const font = `${term.options.fontSize}px ${term.options.fontFamily}`;
  advanceCtx ??= document.createElement('canvas').getContext('2d');
  advanceCtx.font = font;
  return { font, letterSpacing: `${cw - advanceCtx.measureText('M').width}px` };
}
// Where text sits in a row `ch` px tall: `base` is the terminal's baseline (from the row's top), `shift` how far
// redrawn text has to move down to land on it (CSS and the WebGL renderer round differently), `pad` the space
// above and below the font's box.
let rowMetrics = { key: '' };
function textMetrics(cw, ch) {
  const st = textStyle(cw);
  const dims = webgl && term._core?._renderService?.dimensions?.device; // xterm internals, as in renderer.js
  const key = `${st.font}|${ch}|${dims?.char?.top}|${dims?.char?.height}|${devicePixelRatio}`;
  if (rowMetrics.key === key) return rowMetrics;
  const m = advanceCtx.measureText('M');
  const row = document.createElement('div'), mark = document.createElement('span');
  row.className = 'auto-math';
  Object.assign(row.style, { font: st.font, lineHeight: `${ch}px`, visibility: 'hidden' });
  Object.assign(mark.style, { display: 'inline-block', width: '1px', height: '0' }); // its bottom is on the baseline
  row.append('M', mark);
  autoLayer.appendChild(row);
  const css = mark.getBoundingClientRect().bottom - row.getBoundingClientRect().top;
  row.remove();
  // The WebGL renderer draws with textBaseline `ideographic` at the bottom of the character box.
  // It ends up on the next whole device pixel (measured with Menlo, JetBrains Mono, Courier New and Monaco).
  const base = dims?.char
    ? Math.ceil(dims.char.top + dims.char.height + m.ideographicBaseline * devicePixelRatio) / devicePixelRatio : css;
  rowMetrics = { key, base, shift: base - css, pad: Math.max(0, (ch - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2) };
  return rowMetrics;
}
// Overlays are placed with transform, not left/top: moving one while scrolling then needs no layout.
const moveTo = (el, x, y) => { el.style.transform = `translate(${x}px, ${y}px)`; };

// A row (columns xa..xb) as a string, plus the cell column where each UTF-16 unit starts and its cell's width.
let scratchCell; // reused by rowCells: a fresh cell object per getCell was most of a scan's garbage
function rowCells(line, xa = 0, xb = term.cols) {
  let text = '';
  const col = [], wid = [];
  for (let x = xa; x < xb; x++) {
    const c = scratchCell = line.getCell(x, scratchCell);
    if (!c) break;
    if (c.getWidth() === 0) continue; // right half of a wide character
    const s = c.getChars() || ' ';
    for (let k = 0; k < s.length; k++) { col.push(x); wid.push(c.getWidth()); }
    text += s;
  }
  return { text, col, wid };
}

// The index after the group whose `{` is at i, or -1 if it isn't closed.
function groupEnd(tex, i) {
  let depth = 1;
  for (i++; i < tex.length && depth; i++) {
    if (tex[i] === '\\') i++;
    else if (tex[i] === '{') depth++;
    else if (tex[i] === '}') depth--;
  }
  return depth ? -1 : i;
}

// Whether math would show less than its source says. What's on screen has to be readable: in
// `echo "$\phantom{";rm x;"}$"` the shell sees a command that the typeset version leaves blank. Such math stays source.
// The list comes from trying every KaTeX command (the test does it again); harmless uses (`\phantom{-}`) still render.
const HIDING = /(?<!\\)(?:\\\\)*%|\\[a-zA-Z]*@|\\(?:[gex]?def|let|futurelet|global|long|(?:re)?newcommand|providecommand|mathchoice|TextOrMath|message|errmessage|show|f?colorbox)(?![a-zA-Z])/;
const LINK = /\\(?:href|url)\s*\{(?:https?:\/\/|mailto:)[^\s{}\\"'`;$|<>]*\}/g;
const COLORS = 'red|blue|green|orange|purple|cyan|magenta|teal|gray|brown|pink|violet|lime|olive|yellow'; // not black, white
const BAD_COLOR = new RegExp(`\\\\(?:text)?color(?![a-zA-Z])(?!\\s*\\{(?:${COLORS})\\})`);
const BACKWARDS = /\\!|\\neg(?:thin|med|thick)space|\\(?:[mh]?skip|m?kern|[mh]space\*?|\\\*?\s*\[)\s*\{?\s*-/g;
const BACKWARDS_FAR = /\\(?:[mh]?skip|m?kern|[mh]space\*?|\\\*?\s*\[)\s*\{?\s*-(?!\s*\d?(?:\.\d*)?\s*(?:mu|pt))/; // 10 or more, or in em, cm...
function hidesText(source) {
  const tex = source.replace(LINK, '{}'); // a URL may contain %
  if (HIDING.test(tex) || /\\href(?![a-zA-Z])/.test(tex) || BAD_COLOR.test(tex) || BACKWARDS_FAR.test(tex)) return true;
  if (/\\label\s*(?!\{[\w:.-]*\})/.test(tex) || /\\smash\s*\[(?![tb]{1,2}\])/.test(tex)) return true;
  // Text printed over other text, or a box over it
  const back = tex.match(BACKWARDS)?.length ?? 0, lap = /\\(?:math)?[rlc]lap(?![a-zA-Z])/.test(tex);
  if (back > 30 || ((back || lap) && /\\rule(?![a-zA-Z])/.test(tex))) return true;
  for (const m of tex.matchAll(/\\(?:[hv]?phantom|(?:math)?[rlc]lap)\s*(?=\{)/g)) {
    const i = m.index + m[0].length, arg = tex.slice(i, groupEnd(tex, i));
    if (!/^[\w\s\\{}^+\-=.,()[\]/]*$/.test(arg) || /[a-zA-Z]{3}/.test(arg.replace(/\\[a-zA-Z]+/g, ''))) return true;
  }
  return false;
}

function katexHtml(tex, display) {
  const key = `${display}|${tex}`;
  let html = htmlCache.get(key);
  if (html !== undefined) return html;
  // \label prints nothing (KaTeX doesn't know it). Links are only styled, without the <a> (or MathML's href): one could take the
  // window to another page. KaTeX prints other untrusted commands (\includegraphics) as red source, so those throw instead.
  const render = (t) => katex.renderToString(t, { displayMode: display, throwOnError: true, maxSize: 20,
    macros: { '\\label': '\\@secondoftwo{#1}{}' },
    trust: ({ command }) => { if (/^\\(href|url)$/.test(command)) return true; throw new Error(command); },
  }).replace(/<a [^>]*>/g, '<span>').replace(/<\/a>/g, '</span>').replace(/ href="[^"]*"/g, '');
  html = null; // not valid LaTeX: leave the text alone
  if (tex.length <= MAX_TEX && !hidesText(tex)) {
    try {
      html = render(tex);
    } catch {
      // Markdown renderers (Claude Code's) print a `\\` row break as `\`, so a matrix arrives as `0.4\0.2`.
      // `\<digit>` is never valid LaTeX: retry with those as `\\`. Rows starting with a letter can't be told apart.
      try {
        if (/\\\d/.test(tex)) html = render(tex.replace(/\\(?=\d)/g, '\\\\'));
      } catch { /* stays null */ }
    }
  }
  if (htmlCache.size >= HTML_CACHE_MAX) htmlCache.clear();
  htmlCache.set(key, html);
  return html;
}

// Markdown escapes get eaten before the math reaches the screen: Claude Code's renderer unescapes them, and
// nvim conceals them in normal mode (`\\` shows as `\`, `\{` as `{`). Repairable:
// - `\!` -> `!`: so `\sin\!\left(` arrives as `\sin!\left(`. A `!` right after a command name (or big-O:
//   `O\!\left(`) is never a factorial in practice, so put the backslash back.
// - `\\` -> `\` inside matrix-like environments: a lone `\` before whitespace there is a row break, not a
//   control space, so restore `\\` (otherwise every row of a matrix lands on one line).
// - `\underbrace{a}_{b}` -> `\underbrace{a}{b}`: Claude Code reads `}_{ ... }_` pairs as _italic_ and drops
//   both underscores. `\underbrace` takes one argument, so a group right after it is its label.
// - `\,` -> `,` next to `\times` / `\cdot` (`\text{mass}\,\times\,\text{acceleration}`): a literal comma
//   beside a binary operator isn't real math.
// - `\{` -> `{`: after `\left`, `\bigl`... a bare brace isn't valid (`escapeDelims`). Elsewhere a group that isn't an
//   argument and holds a list or a condition (`{1, \ldots, m}`, `{x : x > 0}`) is a set (`escapeSets`). Others
//   (`{x_n}`) only by their color, see markBraces.
// The opposite, a backslash too many, is written for markdown that eats one: `singleEscapes`.
// The others (`\,` elsewhere, `\;`, `\|`) can't be told apart from real text.
const ROWS_ENV = /\\begin\{((?:[pbBvV]?|small)matrix|cases|aligned|alignedat|align\*?|array|gathered|gather\*?|split|eqnarray\*?)\}([\s\S]*?)\\end\{\1\}/g;
function underbraceLabels(tex) {
  const at = [];
  for (const m of tex.matchAll(/\\underbrace\s*\{/g)) {
    const i = groupEnd(tex, m.index + m[0].length - 1);
    if (i > 0 && tex[i] === '{') at.push(i);
  }
  for (const i of at.reverse()) tex = `${tex.slice(0, i)}_${tex.slice(i)}`;
  return tex;
}
// `\\{F\\}` -> `\{F\}`: a group right after a row break that ends in another one isn't a group.
function singleEscapes(tex) {
  const drop = [];
  for (const m of tex.matchAll(/\\[^]/g)) {
    const i = m.index + 2, z = m[0] === '\\\\' && tex[i] === '{' ? groupEnd(tex, i) : -1;
    if (z > 0 && tex[z - 2] === '\\') drop.push(m.index, z - 3);
  }
  return drop.length ? tex.split('').filter((_, i) => !drop.includes(i)).join('') : tex;
}
const escapeDelims = (tex) => tex.replace(/(\\(?:left|right|middle)\s*)([{}])/g, '$1\\$2')
  .replace(/(\\[bB]igg?[lrm]?\s*)(\{(?!\s*(?:\\[a-zA-Z]+|\\?[^\s{}])\s*\})|\})/g, '$1\\$2'); // `\big{(}` is valid

// Whether the `{` at i belongs to something: a script, a command's argument, or a further argument after `}` or `]`.
// Commands that stand alone (`\in {..}`) don't take one: KaTeX renders those by themselves.
function isArgument(tex, i) {
  const m = /([\^_}\]])$|([\^_]|\\[a-zA-Z]+\*?)\s+$|(\\[a-zA-Z]+\*?)$/.exec(tex.slice(Math.max(0, i - 24), i));
  const cmd = m && (m[2] ?? m[3]);
  return !!m && !(cmd?.length > 1 && katexHtml(cmd, false));
}
// A group (its text, inner groups as `.`) that LaTeX's grouping has no use for, but a set does: `a, b`, `x : ..`, `x | ..`,
// `x \in ..`. Not old-style commands that act on the rest of their group (`{\bf ..}`, `{n \choose k}`).
function isSet(body) {
  if (/\\(?:over|atop|above|choose|brace|brack|rm|bf|it|sf|tt|cal|color|\w*style|\w*size|tiny|small|large|Large|huge|Huge)(?![a-zA-Z])/.test(body)) return false;
  let flat = '', depth = 0; // without what's in parentheses
  for (const ch of body) {
    if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    if (!depth) flat += ch;
    if (ch === '(' || ch === '[') depth++;
  }
  return [/,/, /:/, /\||\\mid(?![a-zA-Z])/, /\\in(?![a-zA-Z])/].some((rx) => {
    const parts = flat.split(rx);
    return parts.length > 1 && (rx.source === ',' || parts.length === 2) && parts.every((p) => p.trim());
  });
}
// One pass: this runs on every formula in every scan.
function escapeSets(tex) {
  const open = [{ body: '' }], at = [];
  for (let i = 0; i < tex.length; i++) {
    const top = open[open.length - 1];
    if (tex[i] === '\\') top.body += tex.slice(i, ++i + 1);
    else if (tex[i] === '{') open.push({ i, body: '' });
    else if (tex[i] !== '}') top.body += tex[i];
    else if (open.length > 1) {
      open.pop();
      open[open.length - 1].body += '.';
      if (isSet(top.body) && !isArgument(tex, top.i)) at.push(top.i, i);
    }
  }
  at.sort((p, q) => p - q);
  return at.map((i, k) => `${tex.slice(at[k - 1] ?? 0, i)}\\`).join('') + tex.slice(at.at(-1) ?? 0);
}

// Braces whose backslash an editor conceals, by color: a highlighter that gives grouping braces a color of their own
// (`x_{n}`: the brace differs from what's in it) leaves an escaped one in the math's. Those are replaced by
// OPEN / CLOSE, one character for one so columns still line up; unstrip makes them `\{` and `\}`, `unmark` plain again.
// fgAt(row, i): the color of character i of a row.
const OPEN = '\ue0f0', CLOSE = '\ue0f1';
const unmark = (s) => s.replaceAll(OPEN, '{').replaceAll(CLOSE, '}');
function markBraces(rows, fgAt) {
  const grouping = new Set(), pairs = [];
  let open = [];
  rows.forEach((r, y) => {
    if (!r.text.slice(NUM_GUTTER.exec(r.text)?.[0].length ?? 0).trim()) open = []; // a formula has no blank rows
    for (let i = 0; i < r.text.length; i++) {
      const ch = r.text[i];
      if (ch === '\\' && /[{}\\]/.test(r.text[i + 1])) i++;
      else if (ch === '{') {
        const arg = isArgument(r.text, i), fg = fgAt(y, i);
        if (arg && i + 1 < r.text.length && fgAt(y, i + 1) !== fg) grouping.add(fg);
        open.push({ y, i, arg, fg });
      } else if (ch === '}' && open.length) {
        const o = open.pop();
        // After `\\` nothing was concealed: see singleEscapes
        if (!o.arg && !rows[o.y].text.endsWith('\\\\', o.i)) pairs.push([o, { y, i, fg: fgAt(y, i) }]);
      }
    }
  });
  if (!grouping.size) return;
  const set = ({ y, i }, ch) => { rows[y].text = rows[y].text.slice(0, i) + ch + rows[y].text.slice(i + 1); };
  for (const [a, z] of pairs) {
    if (grouping.has(a.fg) || grouping.has(z.fg)) continue;
    set(a, OPEN);
    set(z, CLOSE);
  }
}

// LaTeX whose start is missing: opens the environments and \left's that it closes.
function reopen(tex) {
  const open = [];
  let head = '';
  for (const m of tex.matchAll(/\\(begin|end)\{([^{}]*)\}|\\(left|right)(?![a-zA-Z])/g)) {
    if (m[1] === 'begin' || m[3] === 'left') open.push(m[0]);
    else if (open.length) open.pop();
    else head = (m[1] ? `\\begin{${m[2]}}` : '\\left.') + head;
  }
  return head + tex;
}
const unstrip = (tex) => underbraceLabels(escapeSets(escapeDelims(singleEscapes(tex.replaceAll(OPEN, '\\{').replaceAll(CLOSE, '\\}'))))
  .replace(/(\\[a-zA-Z]+|\bO)!/g, '$1\\!')
  .replace(/(?<!\\),(?=\\(?:times|cdot)(?![a-zA-Z]))|(?<=\\(?:times|cdot)),/g, '\\,')
  .replace(ROWS_ENV, (m, env, body) => m.replace(body, () => body.replace(/(?<!\\)\\(?=\s|$)/g, '\\\\'))));

// Panes: tmux and editor splits draw a column of `│` down (nearly) their whole height, and tmux a row of `─` between
// panes above each other. Each pane is scanned on its own, so a row holding two panes' text still matches `$$` rows
// and fences, and the cursor only marks the row as being edited in its own pane. Splits nest, so this recurses.
// Returns [{ xa, xb, ya, yb }], rows relative to the viewport, ends exclusive.
function paneRegions(xa = 0, xb = term.cols, ya = 0, yb = term.rows) {
  const b = term.buffer.active, h = yb - ya, mid = ya + (h >> 1);
  const at = (y, x) => b.getLine(b.viewportY + y)?.getCell(x)?.getChars();
  const split = (cuts, from, to, sub) => {
    const out = [];
    for (const c of [...cuts, to]) { if (c > from) out.push(...sub(from, c)); from = c + 1; }
    return out;
  };
  const cols = [];
  for (let x = xa + 1; x < xb - 1; x++) {
    if (at(mid, x) !== '│' && at(mid - 1, x) !== '│') continue; // two rows: one may be a junction
    let n = 0;
    for (let y = ya; y < yb; y++) if (at(y, x) === '│') n++;
    if (n >= h - Math.min(3, h >> 2)) cols.push(x); // tmux's status line and junctions may break the column
  }
  if (cols.length) return split(cols, xa, xb, (p, q) => paneRegions(p, q, ya, yb));
  // Only on the alternate screen, where tmux draws: elsewhere a row of `─` is a rule or a box in one program's text.
  const rows = [];
  for (let y = ya + 1; b.type === 'alternate' && y < yb - 1; y++) {
    let x = xa;
    while (x < xb && /^[─┬┴┼├┤]$/.test(at(y, x) ?? '')) x++;
    if (x === xb) rows.push(y);
  }
  if (rows.length) return split(rows, ya, yb, (p, q) => paneRegions(xa, xb, p, q));
  return [{ xa, xb, ya, yb }];
}

function findMath() {
  const b = term.buffer.active, vy = b.viewportY;
  const cur = editPos(); // cur.row is in buffer coordinates
  const found = [];
  for (const { xa, xb, ya, yb } of paneRegions()) {
    // A pane filling the window is read a block's length past its edges where there's scrollback, so math reaching
    // over the top or bottom is found whole.
    const whole = xa === 0 && xb === term.cols && ya === 0 && yb === term.rows;
    const lo = whole ? Math.max(0, vy - MAX_BLOCK_ROWS) : vy + ya;
    const hi = whole ? Math.min(b.length, vy + yb + MAX_BLOCK_ROWS) : vy + yb;
    const inPane = cur && cur.x >= xa && cur.x < xb && cur.row >= lo && cur.row < hi;
    for (const f of findIn(xa, xb, lo, hi, ya, inPane ? cur.row - lo : -1)) {
      f.y += lo - vy; // from here on: viewport rows, possibly off-screen
      found.push(Object.assign(f, { xa, xb, ya: lo - vy, yb: hi - vy }));
    }
  }
  const cursor = cur && { y: cur.row - vy, x: cur.x };
  grow(found, cursor);
  centerDisplay(found);
  return joinRows(found).filter((f) => { // a joined row's math may reach MAX_GROW rows out of it
    const out = f.joined ? MAX_GROW : 0;
    return f.top + (f.span ?? 1) + out > 0 && f.top - out < term.rows;
  });
}

// Matches in columns xa..xb of buffer rows lo..hi (one pane, starting at viewport row ya). Rows in here, and in what it
// returns, count from lo. cursorRow: the row being edited, or -1.
function findIn(xa, xb, lo, hi, ya, cursorRow) {
  const b = term.buffer.active;
  const rows = [];
  for (let y = 0; y < hi - lo; y++) {
    const line = b.getLine(lo + y);
    rows.push(line ? rowCells(line, xa, xb) : { text: '', col: [], wid: [] });
  }
  if (rows.some((r) => r.text.includes('$') || r.text.includes('\\'))) {
    markBraces(rows, (y, i) => { const c = b.getLine(lo + y).getCell(rows[y].col[i]); return cellColor(c, true); });
  }
  // Is row y the continuation of row y-1? Across the full width xterm knows (soft wrap). Inside a pane, tmux
  // and nvim break long lines with plain cursor moves, so a row whose text reaches the pane's last column is
  // taken to continue on the next row. Within one column, because the break can land on a space.
  const full = xa === 0 && xb === term.cols;
  // A row ending in a box-drawing character is a frame or table drawn up to the edge, not wrapped text.
  const fills = (r) => { const n = r.text.trimEnd().length;
    return n > 0 && r.col[n - 1] + r.wid[n - 1] >= xb - 1 && !/[\u2500-\u259f]/.test(r.text[n - 1]); };
  // nvim's `number` column: every buffer line is numbered, so in a mostly numbered pane an unnumbered row
  // after a line, blank under its gutter, is that line's wrap (nvim wraps with cursor moves, which xterm
  // doesn't mark isWrapped). The gutter is cut from the row so the line joins as if unwrapped.
  const nums = rows.map((r) => NUM_GUTTER.exec(r.text)?.[0].length ?? 0);
  const texty = rows.filter((r) => r.text.trim()).length;
  const gut = rows.map(() => 0); // continuation row -> gutter width cut from it
  const numbered = texty >= 3 && nums.filter(Boolean).length * 2 >= texty;
  const cutGutter = (y, g) => { const r = rows[y]; rows[y] = { text: r.text.slice(g), col: r.col.slice(g), wid: r.wid.slice(g) }; };
  if (numbered) {
    for (let y = 1; y < rows.length; y++) {
      const g = nums[y - 1] || gut[y - 1], r = rows[y];
      if (nums[y] || !g || !r.text.trim() || r.text.slice(0, g).trim()) continue;
      gut[y] = g;
      cutGutter(y, g);
    }
  }
  // A row starting with an indent is the program's own break (Claude Code wraps its text up to the pane's edge and
  // indents what follows); tmux's continuation picks up mid-text, where two spaces in a row are rare.
  const wrapped = (y) => gut[y] > 0 || (full ? !!b.getLine(lo + y)?.isWrapped
    : y > 0 && fills(rows[y - 1]) && !rows[y].text.startsWith('  '));
  const found = [];
  const cell = (y, i) => b.getLine(lo + y)?.getCell(rows[y].col[i]);

  // code[y]: row y is inside a ``` fence, or is one. Read from the top of the scrollback. The text there can itself start
  // inside a fence (alternate screen, trimmed scrollback). A fence with a language always opens, so an odd number of
  // bare ones before the first such fence means it did.
  const fences = [], code = [];
  for (let y = ya ? lo : 0; y < hi; y++) {
    const m = FENCE.exec(y < lo ? b.getLine(y)?.translateToString(true, xa, Math.min(xb, xa + FENCE_COLS)) ?? '' : rows[y - lo].text);
    if (m) fences.push({ y: y - lo, m });
  }
  const firstLang = fences.findIndex((f) => f.m[2].trim());
  let open = firstLang % 2 === 1 ? [{ len: 3, lang: false }] : [];
  for (let y = 0, i = 0; y < rows.length; y++) {
    for (; i < fences.length && fences[i].y < y; i++) open = fenceStep(open, fences[i].m);
    code.push(open.length > 0 || fences[i]?.y === y);
  }
  // Soft-wrapped continuation rows join without a space (a wrap can split a command: `\und` / `erbrace`).
  // An nvim continuation row already had its gutter cut (`gut`), so it isn't cut by `start` again.
  // Rows y..end hold the delimiters (2 characters each) at the start and the end.
  const joinText = (y, end, start) => rows.slice(y, end + 1)
    .map((r, i) => (i && wrapped(y + i) ? '' : ' ') + r.text.slice(gut[y + i] ? 0 : start)).join('').trim();

  // A block whose opening row is above everything we can read (alternate screen, start of the buffer): { end, start, tex },
  // or null. There's no opener to go by, so the rows from the top to the closing delimiter must look like math.
  function cutBlock() {
    if (lo > 0 && !ya) return null; // the rows above are known, and were read
    for (let y = 0; y < Math.min(rows.length, MAX_BLOCK_ROWS) && !code[y]; y++) {
      const text = rows[y].text.trim(), close = /(\$\$|\\\])$/.exec(text)?.[0];
      if (/\$|\\\[/.test(close ? text.slice(0, -2) : text)) return null;
      if (!close) continue;
      const start = numbered ? nums[y] : 0;
      const tex = unstrip(reopen(joinText(0, y, start).slice(0, -2).trim()));
      if (!looksLikeMath(tex) || !katexHtml(tex, true)) return null;
      return { end: y, start, tex, bare: text.slice(start).trim() === '$$' || text === '$$' };
    }
    return null;
  }
  const cut = cutBlock();

  // Multi-row $$ ... $$ / \[ ... \] blocks as openRow -> { end, start, tex }. The delimiters may share their rows with
  // the math (`$$\begin{aligned}`), but then it only counts as a block if it parses (tex null: it doesn't).
  // `$$` opens and closes alike, so when a block's opening row is out of reach, its closing `$$` would pair with
  // the next block's opener and shift every pair below by one. So pair both ways (first `$$` as an opener, or as a stray
  // closer) and keep the pairing whose bodies parse as LaTeX and aren't prose.
  function pairBlocks(skipFirst) {
    const blocks = new Map();
    let score = 0, first = true, y = 0;
    if (cut && (skipFirst || !cut.bare)) {
      blocks.set(0, cut);
      score++;
      first = false;
      y = cut.end + 1;
    }
    for (; y < rows.length; y++) {
      const open = !code[y] && BLOCK_OPEN.exec(rows[y].text);
      if (!open) continue;
      const close = open[2] === '$$' ? '$$' : '\\]';
      if (open[3].includes(close)) continue; // one-line math: INLINE_RX's
      const bare = !open[3].trim();
      const stray = first && skipFirst && bare && close === '$$';
      first = false;
      if (stray) { blocks.set(y, null); continue; }
      const start = open[1].length;
      let oneLine = true; // rows y..k are one soft-wrapped line: also INLINE_RX's
      for (let k = y + 1; k < Math.min(rows.length, y + MAX_BLOCK_ROWS) && !code[k]; k++) {
        oneLine &&= wrapped(k);
        const text = rows[k].text.slice(gut[k] ? 0 : start).trim();
        if (!text.endsWith(close)) continue;
        if (oneLine) break;
        // the delimiters, 2 characters each, are at the start and the end
        const tex = unstrip(joinText(y, k, start).slice(2, -2).trim()), ok = !!katexHtml(tex, true);
        if (!ok && !(bare && text === close)) break;
        blocks.set(y, { end: k, start, tex: ok ? tex : null });
        score += !ok ? -1 : isProse(tex) ? 0 : 1;
        y = k;
        break;
      }
    }
    return { blocks, score };
  }
  const asOpener = pairBlocks(false), asCloser = pairBlocks(true);
  const blocks = (asCloser.score > asOpener.score ? asCloser : asOpener).blocks;

  // Programs that wrap text themselves (Claude Code) break lines with real newlines, inside `$..$` too. hard: rows that
  // continue the row above because math spans the break.
  const hard = new Set(), inBlock = new Set();
  const continues = (y) => wrapped(y) || hard.has(y);
  for (const [y, blk] of blocks) for (let k = y; k <= (blk?.end ?? y); k++) inBlock.add(k);
  const plain = (y) => y < rows.length && !code[y] && !inBlock.has(y) && rows[y].text.trim() !== '';
  for (let y = 0; y < rows.length; y++) {
    if (plain(y)) joinBroken(y);
  }

  function joinBroken(y) {
    const gutter = (k) => (numbered && !gut[k] && rows[k].col[0] === xa ? nums[k] : 0); // not cut yet
    const part = (k) => rows[k].text.slice(gutter(k)).trim();
    let text = part(y);
    if (!UNCLOSED.test(text.replace(INLINE_RX, ' '))) return;
    for (let k = y + 1; k <= y + MAX_BROKEN && plain(k); k++) {
      // A quote or comment marker would end up in the math. Text up to the very edge has no space to break at.
      if (wrapped(k) || /^[>#%│▎|]/.test(part(k)) || /\S$/.test(rows[k - 1].text) || (numbered && !nums[k])) return;
      const at = text.length;
      text += ` ${part(k)}`;
      for (const m of text.matchAll(INLINE_RX)) {
        if (m.index >= part(y).length || m.index + m[0].length <= at) continue;
        const tex = unstrip((m[1] ?? m[2] ?? m[3] ?? m[4]).trim());
        if (!looksLikeMath(tex) || !katexHtml(tex, m[1] !== undefined || m[4] !== undefined)) return;
        // Line numbers stay visible: the whole line is laid out to the right of them.
        let top = y;
        while (top > 0 && continues(top)) top--;
        for (let j = top; j <= k; j++) if (gutter(j)) cutGutter(j, gutter(j));
        for (let j = y + 1; j <= k; j++) hard.add(j);
        return;
      }
    }
  }

  // A code block without fences, as TUIs draw them: a row whose text is all on a background other than the pane's.
  // The pane's is the default one if a good part of the rows end in it, else (an editor theme) the most common.
  // ponytail: a code block filling the whole pane looks like a theme, and code with no background at all isn't seen.
  let paneBg = null;
  const onPanel = (y) => {
    const bgAt = (k, x) => { const c = b.getLine(lo + k)?.getCell(x); return c ? cellColor(c, false) : term.options.theme.background; };
    if (paneBg === null) {
      const counts = new Map();
      for (let k = 0; k < rows.length; k++) { const c = bgAt(k, xb - 1); counts.set(c, (counts.get(c) ?? 0) + 1); }
      const dflt = term.options.theme.background;
      paneBg = (counts.get(dflt) ?? 0) * 4 >= rows.length ? dflt : [...counts].sort((p, q) => q[1] - p[1])[0][0];
    }
    const r = rows[y], n = r.text.trimEnd().length, i = r.text.search(/\S/);
    const bg = bgAt(y, r.col[i]);
    return bg !== paneBg && bg === bgAt(y, r.col[n - 1]);
  };

  for (let y = 0; y < rows.length; y++) {
    const { col } = rows[y];
    if (code[y]) continue;
    if (blocks.has(y)) {
      const blk = blocks.get(y);
      if (!blk) continue; // closing `$$` of a block that started above the viewport
      const { end, start, tex } = blk;
      if (tex !== null && (cursorRow < y || cursorRow > end)) {
        const x1 = Math.max(...rows.slice(y, end + 1).map((r) => {
          const n = r.text.trimEnd().length;
          return n ? r.col[n - 1] + r.wid[n - 1] : 0;
        }));
        const c = cell(y + 1, start) || cell(y, start);
        found.push({ y, rows: end - y + 1, x0: col[start], x1, tex, display: true, c });
      }
      y = end;
      continue;
    }
    // The logical line: this row plus any soft-wrapped continuation rows (long $$..$$ lines wrap).
    let yEnd = y;
    while (yEnd + 1 < rows.length && continues(yEnd + 1)) yEnd++;
    let gText = '';
    const gCol = [], gWid = [], gRow = [];
    for (let k = y; k <= yEnd; k++) {
      gText += rows[k].text;
      for (let i = 0; i < rows[k].col.length; i++) { gCol.push(rows[k].col[i]); gWid.push(rows[k].wid[i]); gRow.push(k); }
    }
    const ms = [];
    for (const m of gText.matchAll(INLINE_RX)) {
      const tex = unstrip((m[1] ?? m[2] ?? m[3] ?? m[4]).trim());
      const display = m[1] !== undefined || m[4] !== undefined;
      const i0 = m.index, i1 = m.index + m[0].length;
      const r0 = gRow[i0], r1 = gRow[i1 - 1];
      if (cursorRow >= r0 && cursorRow <= r1) continue; // editing this line: show the source
      if ((gText.slice(0, i0).match(/`/g) || []).length % 2) continue; // inside `inline code`
      if (!katexHtml(tex, display)) continue; // not valid LaTeX: stays source
      const x0 = gCol[i0], x1 = gCol[i1 - 1] + gWid[i1 - 1];
      if (!STRONG_MATH.test(tex) && onPanel(r0)) continue; // `$PATH$` in a code block
      const c = b.getLine(lo + gRow[i0 + (display ? 2 : 1)])?.getCell(gCol[i0 + (display ? 2 : 1)]);
      ms.push({ i0, i1, r0, r1, x0, x1, tex, display, c });
    }
    const x0 = col[0] ?? xa; // past the line number if it was cut (math broken over rows in an editor)
    const g = x0 > xa ? 0 : gut[y + 1] ?? 0; // nvim wrap: the line number isn't text beside the math, and stays visible
    const alone = ms.length === 1 && !gText.slice(g, ms[0].i0).trim() && !gText.slice(ms[0].i1).trim();
    if (yEnd > y && ms.length && !alone) {
      // A wrapped line with math and text: typeset as one flow over all its rows (see makeReflow), so math
      // straddling the edge renders and the text after it re-wraps. Editing it shows the whole line's source.
      if (cursorRow < y || cursorRow > yEnd) found.push(reflow(y, yEnd, x0, g, gText, gRow, gCol, ms));
    } else {
      for (const m of ms) {
        if (m.r0 === m.r1) found.push({ y: m.r0, rows: 1, x0: m.x0, x1: m.x1, tex: m.tex, display: m.display, c: m.c });
        // wrapped across rows alone: nothing else shares those rows, so covering them full-width is safe
        else found.push({ y: m.r0, rows: m.r1 - m.r0 + 1, x0: x0 + g, x1: xb, pad: m.x0 - x0 - g, wrapped: true,
          tex: m.tex, display: m.display, c: m.c });
      }
    }
    y = yEnd;
  }
  return found;

  // The reflow item for logical line rows y..yEnd: its text (as styled runs) and math, in order.
  function reflow(y, yEnd, x0, g, gText, gRow, gCol, ms) {
    // Lines broken by the program keep to the width it broke them at, and to its indent.
    const broken = hard.has(y + 1);
    const ends = rows.slice(y, yEnd + 1).map((r) => { const n = r.text.trimEnd().length; return n ? r.col[n - 1] + r.wid[n - 1] : 0; });
    const x1 = broken ? Math.max(...ends) : xb;
    const hang = g || (broken ? rows[y + 1].text.search(/\S/) : 0);
    const segs = [];
    // Whitespace spanning a row break is one space: nvim (`linebreak`) pads the wrapped row to the edge
    // and indents the continuation by its number gutter. No whitespace there (a word split) stays joined.
    const drop = new Set();
    for (let j = 1; j < gText.length; j++) {
      if (gRow[j] === gRow[j - 1]) continue;
      let l = j, r = j;
      while (l > 0 && /\s/.test(gText[l - 1])) l--;
      while (r < gText.length && /\s/.test(gText[r])) r++;
      for (let i = l + 1; i < r; i++) drop.add(i);
    }
    const text = (a, z) => {
      const runs = [];
      for (let i = a; i < z; i++) {
        if (drop.has(i)) continue;
        const c = b.getLine(lo + gRow[i])?.getCell(gCol[i]);
        if (c) pushRun(runs, cellStyle(c), unmark(gText[i]));
      }
      if (runs.length) segs.push({ runs });
    };
    let at = 0;
    for (const m of ms) {
      text(at, m.i0);
      segs.push({ tex: m.tex, display: m.display, bg: matchBg(m),
        fg: m.c ? cellColor(m.c, true) : term.options.theme.foreground });
      at = m.i1;
    }
    text(at, gText.trimEnd().length);
    // What's left over after the text looks like the end of the line's last row.
    const cz = b.getLine(lo + yEnd)?.getCell(xb - 1);
    const bg = cz ? cellColor(cz, false) : term.options.theme.background;
    return { reflow: true, y, rows: yEnd - y + 1, x0, x1, segs, bg, hang,
      key: JSON.stringify(['reflow', x1 - x0, yEnd - y, bg, hang, segs]) };
  }
}

// Display math is centered on the window when its rows, grown ones included, hold nothing
// else. An editor's line-number gutter may sit to the left: it stays visible and the math is centered in
// the rest. Centered within its pane when the screen is split (see paneRegions). Anything else on those rows
// (text beside a one-line $$..$$) keeps the source position.
function centerDisplay(found) {
  const b = term.buffer.active;
  for (const f of found) {
    if (!f.display) continue;
    const src0 = f.x0 + (f.wrapped ? f.pad : 0); // wrapped lines already span the row; their source starts at pad
    let gutter = 0, ok = true;
    for (let y = f.top; ok && y < f.top + f.span; y++) {
      const line = b.getLine(b.viewportY + y);
      const left = line?.translateToString(true, f.xa, src0) ?? '';
      const right = line?.translateToString(true, f.x1, f.xb) ?? '';
      ok = /^\s*\d*\s*$/.test(left) && !right.trim();
      gutter = Math.max(gutter, left.trimEnd().length);
    }
    const x0 = f.xa + (gutter ? gutter + 1 : 0);
    // The overlay paints all of it in the source's background, so it must have that already.
    for (let y = f.top; ok && y < f.top + f.span; y++) ok = hasBg(y, x0, f.xb, matchBg(f));
    if (!ok) continue;
    f.x0 = x0;
    f.x1 = f.xb;
    f.pad = 0;
    f.centered = true;
  }
}

// Math renders narrower than its LaTeX, which left wide gaps before the text that follows it. On a row where
// one-row matches are followed by more text, one overlay covers the row from the first match to the end of
// its text, and lays out the math at its fitted width with the text between and after it redrawn (same
// colors and attributes) right behind it. The real cells stay underneath for selection and copy.
function joinRows(found) {
  const b = term.buffer.active;
  const byRow = new Map();
  const one = (f) => f.rows === 1 && !f.wrapped;
  for (const f of found) if (one(f)) byRow.set(`${f.xa}:${f.y}`, [...(byRow.get(`${f.xa}:${f.y}`) || []), f]);
  const out = found.filter((f) => !one(f));
  const groups = [];
  for (const row of byRow.values()) {
    row.sort((p, q) => p.x0 - q.x0);
    const line = b.getLine(b.viewportY + row[0].y);
    // Never shift text across a `│` (box-drawn table cells, as Claude Code draws them), or a `|` in a markdown table
    // row: each cell is its own group.
    const bar = /^\s*(\d+\s+)?\|.*\|\s*$/.test(line.translateToString(true, row[0].xa, row[0].xb)) ? /[│|]/ : /│/;
    for (const m of row) {
      const g = groups[groups.length - 1], prev = g?.[g.length - 1];
      m.bar = bar;
      if (prev?.y === m.y && prev.xa === m.xa && !bar.test(line.translateToString(true, prev.x1, m.x0))) g.push(m);
      else groups.push([m]);
    }
  }
  for (const ms of groups) {
    const y = ms[0].y;
    const line = b.getLine(b.viewportY + y);
    const last = ms[ms.length - 1];
    // End at the row's last text, or before an editor's vertical split.
    let x1 = last.x1;
    for (let x = last.x1; x < last.xb; x++) {
      const ch = line.getCell(x)?.getChars() || ' ';
      if (last.bar.test(ch)) break;
      if (ch !== ' ') x1 = x + 1;
    }
    // A lone match at the row's end has no gap to close. Text between matches still needs shifting, even
    // when the last match ends the row.
    if (ms.length === 1 && x1 === last.x1) { out.push(...ms); continue; }
    const parts = [];
    const text = (a, z) => {
      const runs = [];
      for (let x = a; x < z; x++) {
        const c = line.getCell(x);
        if (c && c.getWidth() !== 0) pushRun(runs, cellStyle(c), c.getChars() || ' ');
      }
      if (runs.length) parts.push({ runs, cols: z - a });
    };
    ms.forEach((m, k) => {
      parts.push({ tex: m.tex, display: m.display, cols: m.x1 - m.x0, up: m.y - m.top, span: m.span, overflow: m.overflow, bg: matchBg(m),
        fg: m.c ? cellColor(m.c, true) : term.options.theme.foreground });
      text(m.x1, k + 1 < ms.length ? ms[k + 1].x0 : x1);
    });
    const bg = cellColor(line.getCell(x1 - 1), false); // shows where the text moved away from: the end of the row
    out.push({ joined: true, y, top: y, x0: ms[0].x0, x1, parts, bg, key: JSON.stringify([x1 - ms[0].x0, bg, parts]) });
  }
  return out;
}

// Give each match `top`/`span`: its rows plus empty rows around it (no text under it, not the cursor row,
// not another match). When two matches share a gap, the upper one gets floor(gap/2) and the lower one
// gets the rest, so they never overlap. Display math next to inline math gets the whole gap: inline only
// grows symmetrically, and halving it would shrink the display.
function grow(found, cursor) {
  const b = term.buffer.active;
  const taken = new Map(); // `${pane}:${row}` -> match: panes side by side don't block each other's rows
  for (const f of found) for (let k = 0; k < f.rows; k++) taken.set(`${f.xa}:${f.y + k}`, f);
  const left = new Map(); // row -> leftmost one-row match: math on that row can be shifted as far as this
  for (const f of found) if (f.rows === 1 && !f.wrapped) left.set(`${f.xa}:${f.y}`, Math.min(left.get(`${f.xa}:${f.y}`) ?? f.x0, f.x0));
  for (const f of found) {
    const isTaken = (y) => taken.has(`${f.xa}:${y}`);
    const editing = (y) => cursor && y === cursor.y && cursor.x >= f.xa && cursor.x < f.xb;
    const free = (y, x0, x1) => y >= f.ya && y < f.yb && !editing(y) && !isTaken(y) &&
      (b.getLine(b.viewportY + y)?.translateToString(true, x0, x1) ?? '').trim() === '' && hasBg(y, x0, x1, matchBg(f));
    if (f.reflow) { f.top = f.y; f.span = f.rows; continue; } // keeps exactly its rows
    const last = f.y + f.rows - 1;
    const x0 = f.rows === 1 && !f.wrapped ? left.get(`${f.xa}:${f.y}`) : f.x0;
    let up = 0, down = 0;
    while (up < 2 * MAX_GROW && free(f.y - 1 - up, x0, f.x1)) up++;
    while (down < 2 * MAX_GROW && free(last + 1 + down, x0, f.x1)) down++;
    const share = (n, y, half) => {
      const o = taken.get(`${f.xa}:${y}`);
      return !o ? n : !o.display === !f.display ? half(n / 2) : f.display ? n : 0;
    };
    up = Math.min(MAX_GROW, share(up, f.y - 1 - up, Math.ceil));
    down = Math.min(MAX_GROW, share(down, last + 1 + down, Math.floor));
    if (!f.display) up = down = Math.min(up, down);
    f.top = f.y - up;
    f.span = f.rows + up + down;
    f.overflow = isTaken(f.y - 1) || isTaken(last + 1) ? INLINE_OVERFLOW : LONE_OVERFLOW;
  }
}

// The vertical room [top, bottom] a match's ink may use, in px from the top of its source row. Grown sides keep
// GROW_MARGIN clear; an ungrown row may overflow a little. `up`: rows grown above, `rows`: source rows.
function inkRoom({ up, span, overflow, rows = 1 }, ch) {
  if (span === 1) return [ch * (1 - overflow) / 2, ch * (1 + overflow) / 2];
  const down = span - rows - up;
  return [(up ? GROW_MARGIN - up : 0) * ch, (rows + (down ? down - GROW_MARGIN : 0)) * ch];
}

// Inline math without the commands that ask for display size, which is taller than a text row.
const compact = (tex) => tex.replace(/\\d(frac|binom)(?![a-zA-Z])/g, '\\$1').replace(/\\displaystyle(?![a-zA-Z])/g, '');

// Renders `tex` into `inner` and fits it (see fitInk). Returns the width. Inline math that would have to shrink gives
// up its display-size fractions first: one \dfrac made the whole formula ~60% size. Returns null if it still ends up
// unreadably small (many rows, or `\raisebox{20em}` around something): the caller leaves the source.
const MIN_SCALE = 0.3;
function drawMath(inner, { tex, display }, ...room) {
  inner.innerHTML = katexHtml(tex, display);
  let fit = fitInk(inner, ...room);
  const small = display ? tex : compact(tex);
  if (fit.scale < 1 && small !== tex) {
    inner.innerHTML = katexHtml(small, display);
    fit = fitInk(inner, ...room);
  }
  return fit.scale < MIN_SCALE ? null : fit.width;
}

// A joined row (see joinRows): math and text laid out left to right, each part right after the previous.
function makeJoined(item, cw, ch) {
  const el = document.createElement('div');
  el.className = 'auto-math';
  moveTo(el, item.x0 * cw, item.top * ch);
  Object.assign(el.style, { width: `${(item.x1 - item.x0) * cw}px`, height: `${ch}px`, background: item.bg });
  autoLayer.appendChild(el);
  const tm = textMetrics(cw, ch);
  let x = 0;
  for (const p of item.parts) {
    const inner = document.createElement('div');
    inner.style.left = `${x}px`;
    el.appendChild(inner);
    if (p.runs) {
      inner.className = 'auto-text';
      Object.assign(inner.style, textStyle(cw), { top: `${tm.shift}px`, lineHeight: `${ch}px` });
      for (const r of p.runs) inner.appendChild(runSpan(r, item.bg, tm));
      x += p.cols * cw;
    } else {
      inner.style.color = p.fg;
      const [top, bottom] = inkRoom(p, ch); // grown math may extend past the 1-row box
      const w = drawMath(inner, p, p.cols * cw, top, bottom, tm.base);
      if (w === null) { el.remove(); return null; }
      if (p.bg !== item.bg) {
        const back = document.createElement('div');
        Object.assign(back.style, { left: `${x}px`, top: 0, width: `${w}px`, height: '100%', background: p.bg });
        inner.before(back);
      }
      x += w;
    }
  }
  return el;
}

// A wrapped line with math (see findIn's reflow): text and math in one flow box over the line's rows, wrapped
// by the browser at the line's width, one terminal row per line box. Math is fitted to a row. Returns null
// (the line stays source) when the flow needs more rows than the source has.
// ponytail: wraps at spaces like a browser, not mid-word like the terminal; a line of mostly unbreakable text
// can need an extra row and fall back to source.
function makeReflow(item, cw, ch) {
  const el = document.createElement('div');
  el.className = 'auto-math';
  const w = (item.x1 - item.x0) * cw, h = item.rows * ch;
  moveTo(el, item.x0 * cw, item.top * ch);
  Object.assign(el.style, { width: `${w}px`, height: `${h}px`, background: item.bg });
  const tm = textMetrics(cw, ch);
  const flow = document.createElement('div');
  flow.className = 'auto-flow';
  Object.assign(flow.style, textStyle(cw), { top: `${tm.shift}px`, lineHeight: `${ch}px` });
  if (item.hang) Object.assign(flow.style, { boxSizing: 'border-box', paddingLeft: `${item.hang * cw}px`, textIndent: `${-item.hang * cw}px` });
  const boxes = [];
  // A line may break on either side of an inline-block, which would put the comma of `$x$,` on the next line. So
  // math and the text touching it (up to a space) go in one nowrap span. WebKit ignores word joiners (U+2060) here.
  let word = null;
  const addToWord = (node) => {
    word ??= flow.appendChild(document.createElement('span'));
    word.appendChild(node);
  };
  for (const sg of item.segs) {
    for (const r of sg.runs ?? []) {
      for (const s of r.s.match(/^\S+|\s[^]*\s|\s|\S+$/g)) { // first word, middle, last word
        const span = runSpan({ ...r, s }, item.bg, tm);
        if (/^\s/.test(s)) { word = null; flow.appendChild(span); } else addToWord(span);
      }
    }
    if (sg.runs) continue;
    const box = document.createElement('span');
    box.className = 'auto-inline';
    Object.assign(box.style, { height: `${ch}px`, background: sg.bg === item.bg ? '' : sg.bg });
    const inner = document.createElement('div');
    inner.style.color = sg.fg;
    box.appendChild(inner);
    addToWord(box);
    word.style.whiteSpace = 'nowrap';
    boxes.push([inner, sg]);
  }
  el.appendChild(flow);
  autoLayer.appendChild(el);
  for (const [inner, sg] of boxes) {
    const [top, bottom] = inkRoom({ span: 1, overflow: INLINE_OVERFLOW }, ch);
    const width = drawMath(inner, sg, w, top - tm.shift, bottom - tm.shift, tm.base - tm.shift);
    if (width === null) { el.remove(); return null; }
    inner.parentNode.style.width = `${width}px`;
  }
  if (flow.getBoundingClientRect().height > h + 0.5) { el.remove(); return null; }
  return el;
}

function makeOverlay(item, cw, ch) {
  if (item.joined) return makeJoined(item, cw, ch);
  if (item.reflow) return makeReflow(item, cw, ch);
  const el = document.createElement('div');
  el.className = 'auto-math';
  moveTo(el, item.x0 * cw, item.top * ch);
  const W = (item.x1 - item.x0) * cw;
  Object.assign(el.style, {
    width: `${W}px`, height: `${item.span * ch}px`,
    color: item.c ? cellColor(item.c, true) : term.options.theme.foreground, background: matchBg(item),
  });
  const inner = document.createElement('div');
  const pad = (item.pad || 0) * cw; // wrapped lines: keep the source's indent
  if (pad) inner.style.left = `${pad}px`;
  el.appendChild(inner);
  autoLayer.appendChild(el);
  const up = item.y - item.top;
  const [top, bottom] = inkRoom({ ...item, up }, ch).map((v) => v + up * ch); // from the overlay's top
  // On a row with text the math lines up with that text's baseline; on rows of its own it's centered in them.
  const onRow = item.rows === 1 && !item.centered;
  const w = drawMath(inner, item, W - pad, top, bottom, onRow ? up * ch + textMetrics(cw, ch).base : null);
  if (w === null) { el.remove(); return null; }
  const block = item.display && item.rows > 1 && !item.wrapped;
  if (item.centered || block) inner.style.left = `${(W - w) / 2}px`;
  return el;
}

// Ignore list: while the foreground program was started on a matching file (e.g. `nvim hw7.tex`), or the
// window title names one (nvim with `set title` updates it on :e), detection pauses. Patterns are globs
// matched against the basename of every argument, so a program name ("htop") works too.
const DEFAULT_IGNORE = ['*.tex', '*.sty', '*.cls'];
let ignoredBy = null; // the matching argument while paused
let title = '';
term.onTitleChange((t) => { title = t; checkIgnore(); });

function globToRegex(glob) {
  const body = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]');
  return new RegExp(`^${body}$`, 'i');
}
function ignoreMatch(text) {
  const pats = (config.autoDetectIgnore ?? DEFAULT_IGNORE).map(globToRegex);
  for (const tok of text.split(/[\s()"']+/)) {
    const base = tok.split('/').pop();
    if (base && pats.some((rx) => rx.test(base))) return base;
  }
  return null;
}
async function checkIgnore() {
  const args = await invoke('foreground').catch(() => '');
  const hit = ignoreMatch(args) || ignoreMatch(title);
  if (hit === ignoredBy) return;
  ignoredBy = hit;
  if (hit && autoMath) flash(`auto math paused for ${hit}`, 2000);
  queueScan();
}
// Checked after output instead of on a timer: a program can't take over the terminal without printing, and an
// idle window then costs nothing (the check is an IPC call, and with tmux in front two subprocesses).
let ignoreTimer = 0;
term.onWriteParsed(() => { ignoreTimer ||= setTimeout(() => { ignoreTimer = 0; checkIgnore(); }, 500); });

let scanQueued = false;
function scan() {
  scanQueued = false;
  const old = autoEls;
  autoEls = new Map();
  if (autoMath && !ignoredBy) {
    const [cw, ch] = cellSize();
    for (const it of findMath()) {
      // Position is left out so that scrolling moves existing overlays instead of rebuilding them.
      const key = it.key ? `${it.key}|${cw}|${ch}` : [it.span, it.overflow, it.y - it.top, it.rows, it.x1 - it.x0, it.pad, it.centered, it.display, it.tex,
        it.c && cellColor(it.c, true), it.c && cellColor(it.c, false), cw, ch].join('|');
      const pool = old.get(key) || [];
      let i = pool.findIndex((o) => o.top === it.top && o.x0 === it.x0);
      if (i < 0) i = pool.length - 1;
      let o = i >= 0 ? pool.splice(i, 1)[0] : null;
      if (o) {
        if (o.top !== it.top || o.x0 !== it.x0) for (const e of [o.el, o.back]) moveTo(e, it.x0 * cw, it.top * ch);
      } else {
        const el = makeOverlay(it, cw, ch);
        if (!el) continue;
        // makeOverlay sets the background on the overlay itself: move it to the layer below
        const back = document.createElement('div');
        back.className = 'auto-back';
        back.style.cssText = el.style.cssText;
        el.style.background = '';
        backLayer.appendChild(back);
        o = { el, back };
      }
      o.top = it.top; o.x0 = it.x0;
      autoEls.set(key, [...(autoEls.get(key) || []), o]);
    }
  }
  for (const pool of old.values()) for (const o of pool) { o.el.remove(); o.back.remove(); }
}
// For changes that may come without a render. Most come with one (cursor moves, scrolling), and its scan
// (onRender, below) clears scanQueued; waiting a frame lets it, so such a frame scans once, not twice.
function queueScan() {
  if (scanQueued) return;
  scanQueued = true;
  requestAnimationFrame(() => requestAnimationFrame(() => { if (scanQueued) scan(); }));
}

term.onRender(scan); // same frame as xterm's paint, so overlays never lag the text by a frame
// Overlays are measured when built and then reused, so ones built before KaTeX's fonts arrived (fallback
// glyphs) would keep the wrong width. Rebuild everything once they're in.
katexFonts.then(() => {
  for (const pool of autoEls.values()) for (const o of pool) { o.el.remove(); o.back.remove(); }
  autoEls.clear();
  queueScan();
});
term.onScroll(queueScan);
term.onResize(queueScan);
term.onCursorMove(queueScan);

keyBindings.push((e) => {
  if (!(mod(e) && e.shiftKey && e.key.toLowerCase() === 'm')) return false;
  autoMath = !autoMath;
  flash(`auto math: ${autoMath ? 'on' : 'off'}${autoMath && ignoredBy ? ` (paused for ${ignoredBy})` : ''}  ·  ${isMac ? '⌘⇧M' : 'Ctrl-Shift-M'}`, 1500);
  queueScan();
  return true;
});
