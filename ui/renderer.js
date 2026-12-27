const { invoke } = window.__TAURI__.core;
const pty = {
  write: (data) => invoke('write', { data }),
  resize: (cols, rows) => invoke('resize', { cols, rows }),
};

// App shortcuts are Cmd on macOS; elsewhere Ctrl-Shift, since plain Ctrl-letters belong to the shell. With Shift
// held e.key is uppercase there, so `modKey` compares it lowercased.
const isMac = navigator.platform.startsWith('Mac');
const mod = (e) => (isMac ? e.metaKey : e.ctrlKey && e.shiftKey);
const modKey = (e, k) => mod(e) && (isMac ? e.key : e.key.toLowerCase()) === k;

// Links (OSC 8 hyperlinks here, plain URLs in links.js): show the target on hover, open with Cmd-click
// (Ctrl-click off macOS; plain clicks still select text)
const links = {
  allowNonHttpProtocols: true, // for mailto: (Rust's open_url decides, and says so if it won't)
  activate: (e, uri) => { if (isMac ? e.metaKey : e.ctrlKey) invoke('open_url', { url: uri }).catch((err) => flash(err, 4000)); },
  hover: (_, uri) => { statusBar.textContent = `${uri}  ·  ${isMac ? '⌘' : 'Ctrl'}-click to open`; statusBar.hidden = false; },
  leave: () => { statusBar.hidden = true; },
};
const term = new Terminal({
  allowProposedApi: true,
  fontFamily: "Menlo, 'DejaVu Sans Mono', monospace",
  fontSize: 14,
  lineHeight: 1.2, // breathing room for text, and taller rows for math to grow into
  theme: THEMES.default,
  linkHandler: links,
  // nvim saves the shell's title when it starts and restores it when it quits (`set title`). Without these xterm ignores
  // that, and the title still names the file: auto-detect stayed paused after `nvim hw7.tex`.
  windowOptions: { pushTitle: true, popTitle: true },
});
const statusBar = document.getElementById('status');
const fit = new FitAddon.FitAddon();
term.loadAddon(fit);
term.open(document.getElementById('term'));
// All pastes go through here instead of xterm's own handler, which doesn't clean the text (pasteSafe, clipboard.js).
// Capture phase on the terminal's element: before xterm's listeners, on that element and on its textarea.
// xterm's paste handler also doesn't preventDefault, so WebKit would insert the text into xterm's hidden
// textarea, where it stays. On every rendering update WebKit then finds the word around the caret there (for
// predictive-text candidates, `Editor::stringForCandidateRequest`): ~1.5s per frame for a 20 KB paste of long
// unbroken lines, which froze the window.
const pasteText = (text) => term.paste(pasteSafe(text));
term.element.addEventListener('paste', (e) => {
  if (e.target.closest('.pdf-view')) return; // a PDF form field
  e.preventDefault();
  e.stopImmediatePropagation();
  pasteText(e.clipboardData?.getData('text/plain') ?? '');
}, true);
// GPU renderer: the default DOM renderer rebuilds every row as spans on each scroll step, on the same thread
// as the math overlays. If the WebGL context is lost (or never created), xterm falls back to the DOM renderer.
// Loaded from applyConfig: `"renderer": "dom"` keeps the DOM renderer (a stale-rows bug in nvim is suspected
// to be WebGL's, not yet reproduced).
let webgl = null; // the addon while it's drawing (automath.js: text sits differently in the DOM renderer)
function useWebgl() {
  try {
    const addon = new WebglAddon.WebglAddon();
    addon.onContextLoss(() => { addon.dispose(); webgl = null; });
    term.loadAddon(addon);
    webgl = addon;
  } catch (e) {
    console.warn('WebGL renderer unavailable, using DOM renderer', e);
  }
}
// Wheel while a program has mouse reporting on (tmux `mouse on`): xterm sends at most one report per wheel event
// and damps small trackpad deltas to 30%, so tmux (5 lines per report) scrolls in rare big jumps. Send one report
// per row of travel instead, like iTerm2. Uses xterm internals (vendored, so pinned); missing ones fall back.
let wheelRows = 0;
term.attachCustomWheelEventHandler((e) => {
  const core = term._core, mouse = core?.coreMouseService;
  if (!mouse?.areMouseEventsActive || e.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || e.shiftKey || !e.deltaY) return true;
  const at = core._mouseService?.getMouseReportCoords(e, core.screenElement);
  if (!at) return true;
  if (Math.sign(e.deltaY) !== Math.sign(wheelRows)) wheelRows = 0;
  wheelRows += (e.deltaY / cellSize()[1]) * term.options.scrollSensitivity;
  const n = Math.trunc(wheelRows);
  wheelRows -= n;
  for (let i = 0; i < Math.abs(n); i++) {
    mouse.triggerMouseEvent({ ...at, button: 4, action: n < 0 ? 0 : 1, ctrl: e.ctrlKey, alt: e.altKey, shift: false });
  }
  return false; // xterm still preventDefaults it
});
// Type right away: on launch, and when switching back to the window (Cmd-Tab), without clicking in first.
term.focus();
// No WebKit context menu (Spelling, Font, AutoFill... for xterm's hidden textarea). Programs with mouse
// reporting (tmux) still get the right click.
document.addEventListener('contextmenu', (e) => e.preventDefault());
// A focused PDF form field (pdf.js) keeps focus.
window.addEventListener('focus', () => document.activeElement?.closest('.pdf-view')
  || (findBox.hidden ? term : findInput).focus());
// DEBUG(focus): event log, shown on every focus. Read it after the click that unfreezes the window.
// "native-focus" comes from main.rs; "frames resumed" is a gap in animation frames (= nothing was drawn).
// Dev builds only.
invoke('dev').then((dev) => {
  if (!dev) return;
  const focusLog = [];
  window.__log = (s) => { focusLog.push([performance.now(), s]); if (focusLog.length > 12) focusLog.shift(); };
  for (const ev of ['focus', 'blur', 'pointerdown', 'keydown']) window.addEventListener(ev, () => window.__log(ev), true);
  document.addEventListener('visibilitychange', () => window.__log(`vis:${document.visibilityState}`));
  term.textarea.addEventListener('focus', () => window.__log('xterm-focus'));
  term.textarea.addEventListener('blur', () => window.__log('xterm-blur'));
  let lastFrame = performance.now();
  (function frame(t) {
    if (t - lastFrame > 250) window.__log(`frames resumed after ${Math.round(t - lastFrame)}ms`);
    lastFrame = t;
    requestAnimationFrame(frame);
  })(lastFrame);
  window.addEventListener('focus', () => setTimeout(() => {
    const now = performance.now();
    // collapse keydown runs so typing doesn't push everything else out
    statusBar.textContent = focusLog.filter((e, i) => !(e[1] === 'keydown' && focusLog[i + 1]?.[1] === 'keydown'))
      .map(([t, s]) => `${s} ${((t - now) / 1000).toFixed(1)}s`).join(' · ');
    statusBar.style.whiteSpace = 'normal';
    statusBar.hidden = false;
    setTimeout(() => { statusBar.hidden = true; }, 20000);
  }, 500));
}, () => {});

// Cmd-F (Ctrl-Shift-F off macOS): find in scrollback. Enter / Shift-Enter step through matches, Esc closes.
const search = new SearchAddon.SearchAddon();
term.loadAddon(search);
const findBox = document.getElementById('find');
const findInput = findBox.querySelector('input');
const findCount = findBox.querySelector('.count');
// The addon marks the active match by selecting it, and the selection is drawn over decorations. Focus is in
// the find box, so that's xterm's *inactive* selection: it's made orange while the box is open.
const ACTIVE_MATCH = '#d08770';
const FIND_OPTS = { decorations: { matchBackground: '#6b5a24', matchOverviewRuler: '#6b5a24',
  activeMatchBackground: ACTIVE_MATCH, activeMatchColorOverviewRuler: ACTIVE_MATCH } };
const setActiveMatchColor = (c) => { term.options.theme = { ...term.options.theme, selectionInactiveBackground: c }; };
search.onDidChangeResults(({ resultIndex, resultCount }) => {
  findCount.textContent = !findInput.value ? '' : resultCount ? `${resultIndex + 1}/${resultCount}` : 'none';
});
function openFind() {
  setActiveMatchColor(ACTIVE_MATCH);
  findBox.hidden = false;
  findInput.focus();
  findInput.select();
}
function closeFind() {
  setActiveMatchColor(undefined);
  findBox.hidden = true;
  search.clearDecorations();
  term.focus();
}
findInput.addEventListener('input', () => {
  if (findInput.value) search.findNext(findInput.value, { ...FIND_OPTS, incremental: true });
  else { search.clearDecorations(); findCount.textContent = ''; }
});
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeFind();
  else if (e.key === 'Enter' && findInput.value) {
    (e.shiftKey ? search.findPrevious : search.findNext).call(search, findInput.value, FIND_OPTS);
  } else return;
  e.preventDefault();
});

function flash(msg, ms = 1500) {
  statusBar.textContent = msg;
  statusBar.hidden = false;
  clearTimeout(flash.t);
  flash.t = setTimeout(() => { statusBar.hidden = true; }, ms);
}

function refit() {
  fit.fit();
  pty.resize(term.cols, term.rows);
}
window.addEventListener('resize', refit);

// Theme: xterm colors plus CSS variables for everything we draw ourselves (math overlays, status bar).
function applyTheme(theme) {
  const t = { ...THEMES.default, ...theme }; // a partial custom theme falls back to the defaults
  term.options.theme = t;
  const css = document.documentElement.style;
  for (const [k, v] of Object.entries({ bg: t.background, fg: t.foreground, dim: t.brightBlack,
    'status-bg': t.black })) css.setProperty(`--${k}`, v);
  if (typeof queueScan === 'function') queueScan(); // auto-detect overlays copy cell colors (automath.js)
}

// Zoom (Cmd +/-/0; plain Ctrl off macOS, as in browsers). Auto-detect overlays rebuild on their own: cell size is part of their key.
let baseFontSize = 14;
function setFontSize(px) {
  term.options.fontSize = Math.max(6, Math.min(48, px));
  document.documentElement.style.setProperty('--font-size', `${term.options.fontSize}px`);
  refit();
}

// ~/.config/mathterm/config.json: { "theme": "catppuccin-mocha" | {..ITheme..}, "fontSize": 14, "fontFamily": "...",
//   "lineHeight": 1.2, "autoDetectIgnore": ["*.tex", ...], "renderer": "webgl" | "dom" }
let config = {}; // the parsed config.json, for other modules (automath.js reads autoDetectIgnore)
function applyConfig(text) {
  const { cfg, errors } = parseConfig(text);
  config = cfg;
  if (typeof cfg.theme === 'string' && !THEMES[cfg.theme]) {
    errors.push(`config.json: unknown theme "${cfg.theme}" (built-in: ${Object.keys(THEMES).join(', ')})`);
  }
  if (errors.length) flash(errors.join('  ·  '), 5000 * errors.length);
  applyTheme(typeof cfg.theme === 'string' ? THEMES[cfg.theme] : cfg.theme);
  if (cfg.renderer !== 'dom') useWebgl();
  if (cfg.fontFamily) term.options.fontFamily = cfg.fontFamily;
  if (cfg.lineHeight) term.options.lineHeight = cfg.lineHeight;
  if (cfg.scrollSensitivity) term.options.scrollSensitivity = cfg.scrollSensitivity;
  baseFontSize = cfg.fontSize || baseFontSize;
  setFontSize(baseFontSize);
}

// One key handler for the whole app (xterm allows only one). Return true from a binding to consume the key.
const zoomMod = (e) => (isMac ? e.metaKey : e.ctrlKey);
const keyBindings = [
  (e) => zoomMod(e) && (e.key === '=' || e.key === '+') && (setFontSize(term.options.fontSize + 1), true),
  (e) => zoomMod(e) && e.key === '-' && (setFontSize(term.options.fontSize - 1), true),
  (e) => modKey(e, 'n') && !(isMac && e.shiftKey) && (invoke('new_window'), true),
  (e) => modKey(e, 'f') && !(isMac && (e.shiftKey || e.ctrlKey)) && (openFind(), true), // Ctrl-Cmd-F: full screen
  (e) => zoomMod(e) && e.key === '0' && (setFontSize(baseFontSize), true),
  (e) => devMode && mod(e) && e.shiftKey && e.key.toLowerCase() === 'd' && (saveCapture(), true),
];
// On macOS copy/paste come from Tauri's default Edit menu and full screen from Rust (Fn-F, Ctrl-Cmd-F); elsewhere
// there's no menu. preventDefault: WebKitGTK would also paste natively, and xterm's paste listener would send it twice.
if (!isMac) keyBindings.push(
  (e) => modKey(e, 'c') && (e.preventDefault(), term.hasSelection() && invoke('copy', { text: term.getSelection() }), true),
  (e) => modKey(e, 'v') && (e.preventDefault(), invoke('paste').then(pasteText, () => {}), true), // rejects when there's no text
  (e) => {
    if (e.key !== 'F11') return false;
    e.preventDefault();
    const w = window.__TAURI__.webviewWindow.getCurrentWebviewWindow();
    w.isFullscreen().then((f) => w.setFullscreen(!f));
    return true;
  },
);

// Debug capture (Cmd-Shift-D / Ctrl-Shift-D, dev builds only: `npm start`): every chunk of pty output since the window opened, with the size it arrived at,
// plus what the screen holds now, saved as JSON lines to ~/mathterm-debug-<time>.jsonl. Replaying it into
// @xterm/headless shows whether a wrong screen comes from the bytes (emulation) or from drawing.
// ponytail: recording stops at CAPTURE_MAX; open a new window to capture a long session's later part.
const CAPTURE_MAX = 32e6;
let devMode = false; // set from Rust's `dev` before the shell starts; release builds record nothing
const capture = [];
let captureLen = 0;
function record(d) {
  if (!devMode || captureLen > CAPTURE_MAX) return;
  captureLen += d.length;
  capture.push(JSON.stringify({ d, cols: term.cols, rows: term.rows }));
}
async function saveCapture() {
  const b = term.buffer.active;
  const screen = Array.from({ length: term.rows }, (_, y) => b.getLine(b.viewportY + y)?.translateToString(true) ?? '');
  const head = JSON.stringify({ cols: term.cols, rows: term.rows, alt: b.type === 'alternate', truncated: captureLen > CAPTURE_MAX, screen });
  try {
    flash(`saved ${await invoke('save_debug', { text: [head, ...capture].join('\n') })}`, 4000);
  } catch (e) {
    flash(`debug capture: ${e}`, 4000);
  }
}
term.attachCustomKeyEventHandler((e) => !(e.type === 'keydown' && keyBindings.some((k) => k(e))));

term.onData(pty.write);
// Flow control: Rust sends one chunk at a time, the next when this one is acked (see `Out` in main.rs). Ack at
// once while xterm's unparsed backlog is small; past UNPARSED_MAX hold the ack until it has parsed down again, so
// a program printing in a loop can't outrun the parser. Not simply "ack when parsed": xterm parses on a timer, and
// a window that isn't being painted (off-screen, shot mode) gets its timers once a second.
const UNPARSED_MAX = 256 * 1024;
let unparsed = 0, ackOwed = false;
function onPty(data) {
  unparsed += data.length;
  term.write(data, () => {
    unparsed -= data.length;
    if (ackOwed && unparsed < UNPARSED_MAX) { ackOwed = false; invoke('ack'); }
  });
  if (unparsed < UNPARSED_MAX) invoke('ack'); else ackOwed = true;
}
// Load the config (theme, font size) and attach the listener before starting the shell, so the shell starts
// at the final size and the first prompt isn't lost. The shell starts even if one of the steps before it fails.
const report = (what) => (e) => { console.error(what, e); flash(`${what}: ${e?.message ?? e}`, 8000); };
Promise.all([
  invoke('dev').then((d) => { devMode = d; }, () => {}),
  invoke('config').then(applyConfig, () => applyConfig('')).catch(report('config.json')),
  // this window's shell only (a global `listen` would also get other windows' output)
  window.__TAURI__.webviewWindow.getCurrentWebviewWindow().listen('pty', (e) => { record(e.payload); onPty(e.payload); }),
]).then(sizeToCells).then(centerLaunchWindow).catch(report('window size'))
  .then(() => invoke('start', { cols: term.cols, rows: term.rows }))
  .catch((e) => term.write(`\x1b[31mmathterm couldn't start your shell: ${e?.message ?? e}\x1b[0m\r\n`));

// New windows (launch, Cmd-N) open at 80x25 cells like iTerm's default profile; config "columns" / "rows".
// Grows or shrinks by whole cells from the current size, so fit lands on the target whatever the font.
// ponytail: carries over fit's leftover (< 1 cell), which can rarely give one extra column/row.
async function sizeToCells() {
  if (window.__fullscreen) return; // Cmd-N from a full-screen window: opens full screen (main.rs open_window)
  const [cw, ch] = cellSize();
  const w = Math.ceil(innerWidth + ((config.columns || 80) - term.cols) * cw);
  const h = Math.ceil(innerHeight + ((config.rows || 25) - term.rows) * ch);
  const setSize = async (sw, sh) => {
    const resized = new Promise((r) => { addEventListener('resize', r, { once: true }); setTimeout(r, 300); });
    await window.__TAURI__.webviewWindow.getCurrentWebviewWindow().setSize(new window.__TAURI__.dpi.LogicalSize(sw, sh));
    await resized;
  };
  if (w === innerWidth && h === innerHeight) return;
  await setSize(w, h);
  // setSize's height includes the title bar here (page came out 32px short), so make up the difference
  if (innerWidth !== w || innerHeight !== h) await setSize(2 * w - innerWidth, 2 * h - innerHeight);
  fit.fit();
}

// The launch window opens centered in the screen's work area (after sizeToCells, which keeps the top-left
// corner). Not `win.center()`: macOS's center puts windows in the upper third. Cmd-N windows keep cascading;
// shot mode's off-screen window (x = -20000) stays parked. All values are physical pixels.
async function centerLaunchWindow() {
  const { webviewWindow, window: tw, dpi } = window.__TAURI__;
  const win = webviewWindow.getCurrentWebviewWindow();
  if (win.label !== 'main' || (await win.outerPosition()).x < -10000) return;
  const [mon, size] = await Promise.all([tw.currentMonitor(), win.outerSize()]);
  if (!mon) return;
  const { position: p, size: a } = mon.workArea;
  await win.setPosition(new dpi.PhysicalPosition(
    Math.round(p.x + (a.width - size.width) / 2), Math.round(p.y + (a.height - size.height) / 2)));
}

// KaTeX's @font-face fonts load lazily on first use, so the first measurements would use fallback glyphs
// (WebKit here never fires `loadingdone` either). Load them all up front; measuring code waits on this.
const katexFonts = Promise.allSettled([...document.fonts].filter((f) => f.family.includes('KaTeX')).map((f) => f.load()));

function cellSize() {
  const screen = term.element.querySelector('.xterm-screen');
  return [screen.clientWidth / term.cols, screen.clientHeight / term.rows];
}

// Inline math is fitted to this many rows of *ink* height (see inkBox). 1.0 keeps it off neighboring rows.
const INLINE_OVERFLOW = 1.0;

// Vertical ink extent of rendered KaTeX and its baseline, in page px. KaTeX's struts span exactly the content's
// height + depth and hang below the baseline by their vertical-align. The line box (line-height 1.2) is taller than
// a terminal row even for a plain `x`, so fitting by the box made everything look "slightly tall".
function inkBox(el) {
  let top = Infinity, bottom = -Infinity, base = 0;
  for (const st of el.querySelectorAll('.katex-strut')) {
    const r = st.getBoundingClientRect();
    top = Math.min(top, r.top);
    bottom = Math.max(bottom, r.bottom);
    base = r.bottom + (parseFloat(getComputedStyle(st).verticalAlign) || 0);
  }
  if (top === Infinity) ({ top, bottom, bottom: base } = el.getBoundingClientRect());
  return { top, bottom, base };
}

// Scale `inner` (an absolutely positioned child at top 0) so its ink fits width w and the room top..bottom (px from
// its parent's top), with its baseline on `base` or as close as the room allows; base null: centered in the room.
// Returns the fitted width and the scale.
function fitInk(inner, w, top, bottom, base) {
  inner.style.transform = ''; // measured unscaled
  const r = inner.getBoundingClientRect(), ink = inkBox(inner);
  const s = Math.min(1, w / r.width, (bottom - top) / (ink.bottom - ink.top));
  const at = (v) => (v - r.top) * s; // scaled from its top left corner
  const y = base === null ? (top + bottom - at(ink.top) - at(ink.bottom)) / 2
    : Math.max(top - at(ink.top), Math.min(bottom - at(ink.bottom), base - at(ink.base)));
  inner.style.transform = `translateY(${y}px) scale(${s})`;
  return { width: r.width * s, scale: s };
}

initOsc52(term, (text) => invoke('copy', { text }).catch((e) => flash(`clipboard: ${e}`, 4000)));
