# 1. Emulation correctness and escape-sequence protocols

Date 2026-12-24. mathterm 0.2.0, `@xterm/xterm` 6.0.0 (npm `latest`), compared with `6.1.0-beta.340` (npm `beta`, 2026-11-27).

**Evidence labels.** [ran] = I ran it. [src] = read in source or official docs. [inf] = inferred.
**Harness** (all in `/private/tmp/claude-501/s/154263879037/scratchpad/swarm/proto/`): `probe.js` (queries and state), `js/kb.js` (the real browser `xterm.js` build in jsdom: keys, colours, paste, mouse), `term.js` + `relay.py` (a real pty running nvim, tmux, esctest or vttest against headless xterm), `tm.js` (what tmux forwards), `tt.js` (title stack), `uw.js` (widths). Raw results: `out-6.0.txt`, `out-6.1.txt`, `kb-6.*.txt`, `esc-b.log`, `esc-c.log`.

Two limits. Headless xterm has no browser layer, so OSC 4/10/11/12 were tested in jsdom instead. Nothing was run in the real mathterm window, so rendering (WebGL underline shapes, image layers) comes from source only.

## Summary

1. The parser is in decent shape: sync output, OSC 8, undercurl, SGR mouse, focus and bracketed paste all work in xterm.js 6.
2. Most of what users will notice is **not wired up in mathterm**: no Unicode addon, no `COLORTERM`, no `TERM_PROGRAM`, no XTVERSION, no `windowOptions`, no OSC 7/9/133, no bell, no window title, no `macOptionIsMeta`.
3. xterm.js 6.1 (beta) adds the kitty keyboard protocol, XTVERSION, colour-scheme reports, paste sanitising and partial kitty graphics. 6.1 is the biggest single protocol upgrade available, but it is not released as stable.
4. A terminfo override (below) made tmux and nvim use truecolor, undercurl, hyperlinks and sync output with no user config and no ssh breakage. [ran]

## Bugs in the current code

| # | Bug | Evidence | Fix |
|---|---|---|---|
| B1 | **Every emoji is 1 cell wide.** xterm defaults to Unicode 6 widths; programs assume 2. nvim draws `👍👍👍` as `👍 👍 👍 ` and cuts `👨‍👩‍👧` short. | [ran] `uw.js`; nvim screen dump. No unicode addon in `ui/renderer.js:20-30` | `@xterm/addon-unicode-graphemes` (0.4.0 stable) |
| B2 | **Auto-math stays paused after nvim quits.** nvim pushes the title (`CSI 22;0;0t`), sets `hw7.tex`, then pops (`CSI 23;0;0t`). xterm ignores push/pop unless enabled, so the page still believes the title is `hw7.tex` and `ignoreMatch(title)` keeps matching. Needs nvim `set title` and a shell that doesn't set its own title. | [ran] `tt.js`: title stuck at `src-title.tex`; with `pushTitle/popTitle` it is restored. `ui/automath.js:854-855`, `checkIgnore` | `windowOptions: { pushTitle: true, popTitle: true }` |
| B3 | **Paste can break out of bracketed paste.** `ESC[201~` inside pasted text is sent unchanged, so text after it is treated as typed. | [ran] `a\nb\x1b[201~c` gives `⎋[200~a\rb⎋[201~c⎋[201~`. xterm 6.0 `Clipboard.ts`; 6.1 replaces ESC with `␛` | Strip ESC in a capture-phase paste handler (macOS) and before `term.paste` (`renderer.js:213`), or 6.1 |
| B4 | **Option+Left/Right types garbage in shells.** Sends `CSI 1;3D`, unbound by default: `echo foo bar` + Option+Left inserts `;3D`. | [ran] in `zsh -f` and `bash --norc`: `command not found: 3DX`. `ESC b` works in both | In `keyBindings`: Option+Left/Right send `ESC b` / `ESC f` (from memory, Ghostty and Terminal.app do this) |
| B5 | `term.onBinary` is not connected, so non-SGR mouse reports are dropped. | [ran] mode 1000 without 1006 emits only on `onBinary`. `renderer.js:248` has `onData` only | A `write_bytes` command taking bytes (a `String` would UTF-8-encode bytes over 0x7F) |
| B6 | OSC 8 `mailto:` links never open. Rust allows them, but xterm drops non-http(s) links first. | [src] `OscLinkProvider.ts`; `renderer.js:15-19` lacks `allowNonHttpProtocols`; `main.rs:359-363` | Set `allowNonHttpProtocols: true`; Rust already filters |
| B7 | The pty reports 0x0 pixels. `TIOCGWINSZ` pixel size is what image tools use to size output. | [src] `main.rs:67-69` | Pass `cellSize()` x cols/rows x `devicePixelRatio` |
| B8 | `TERM_PROGRAM`, `COLORTERM`, `TMUX`, `KITTY_WINDOW_ID` etc. are inherited when mathterm is started from another terminal, so programs identify the wrong one. | [src] portable-pty `get_base_env` copies all of `vars_os()`; `main.rs:126-142` removes none | `env_remove` the foreign ones, set our own |
| B9 | An invalid byte plus a character split at the end of the same buffer mangles the split character. | [src] `main.rs:36-39`: any `error_len: Some` flushes everything lossily. Only seen with binary output | Send raw bytes to `term.write(Uint8Array)`; xterm's decoder keeps state. Also avoids JSON strings |
| B10 | Window title is never set: OSC 0/2 only feeds auto-math. | [src] grep: no `setTitle` anywhere | `getCurrentWebviewWindow().setTitle(t)` in `onTitleChange` |

xterm.js's own bugs, found by esctest or probing: CPR (`CSI 6n`) ignores origin mode; DECRQSS SGR always answers `0m`; DECRQSS cursor style reports the option, not the live style; wide characters reflowed to an odd width overflow (fixed in 6.1); DECSC doesn't save origin mode (fixed in 6.1); DECSTR leaves mouse reporting on.

## Gaps

"6.1" means the feature is in `6.1.0-beta.340`, verified by running it unless noted.

| Gap | Who does it well, and the detail | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| **Emoji and grapheme width** | kitty, Ghostty, WezTerm cluster ZWJ, flags, VS16. Ghostty and WezTerm also expose mode 2027 so programs can check | B1. Unicode 6: 👍=1, ✅=1, ❤️=1, family=3. With the graphemes addon all are 2 [ran] | H | S | Load addon-unicode-graphemes. 0.4.0 still gives width 1 for Unicode 14+ (🫠 🫨 🫩); the 0.5 beta gives 2. Parsing about 1.5x slower in a small test. Recheck `automath.js` `rowCells`, which reads cell widths |
| **`COLORTERM=truecolor`** | Not checked per terminal; it is the variable nvim, tmux, helix, tcell and Charm tools read | Not set (`main.rs:131-142`). nvim: `termguicolors=false`; with it, `true`. tmux drops RGB; with it, keeps RGB [ran] | H | S | One `cmd.env` line |
| **Kitty keyboard protocol** | kitty (origin), Ghostty, iTerm2 on request; WezTerm off by default. Claude Code gets Shift+Enter from it | No reply to `CSI ?u`. Shift+Enter = Enter; Ctrl+Tab = Tab; Ctrl+I = Tab; Ctrl+Shift+letter, Ctrl+. ; , / send nothing [ran] | H | S on 6.1 / M on 6.0 | 6.1 `vtExtensions.kittyKeyboard: true`; tested, all of these become distinct. Until then, a Shift+Enter binding that sends `ESC CR` covers Claude Code |
| **Option as Meta** | iTerm2 sets Esc+ per side; Ghostty and kitty have an option-as-alt setting (names not checked) | Option+b types `∫`, Option+f `ƒ`, Ctrl+Option+letter nothing [ran]. No config key | H | S | `macOptionIsMeta` as a config key. Per-side needs `e.location` handling in `keyBindings` |
| **XTVERSION / `TERM_PROGRAM`** | All four answer. Programs pick features by name | No reply [ran]; env unset | H | S | `registerCsiHandler({prefix:'>',final:'q'})` replying `DCS >|mathterm 0.3.0 ST`; set `TERM_PROGRAM=mathterm`, `TERM_PROGRAM_VERSION`. 6.1 would answer `xterm.js(6.1.0…)`, so override it. The name only pays off once tmux, yazi and Claude Code know it, so send them patches |
| **Terminfo** | See the terminfo section | Stock `xterm-256color` | H | S | Ship an extended entry under the same name and set `TERMINFO` |
| **Images: iTerm2 inline, sixel** | iTerm2, WezTerm both; kitty and Ghostty neither | Swallowed silently, no `4` in DA1 [ran] | H | M | addon-image 0.9.0 fits 6.0. Needs `script-src 'self' 'wasm-unsafe-eval'` in the CSP (it instantiates WASM), B7, and the JSON pty channel will be slow for big images |
| **Images: kitty graphics** | kitty, Ghostty (animation, relative placement in 1.4), iTerm2, WezTerm partly | No reply to `a=q` [ran] | H | M (partial) / L (full) | addon-image 0.10 beta (needs 6.1): transmit, display, place, delete, query. **Missing in its source:** Unicode placeholders, file and shared-memory transfer, animation, several placements per image |
| **OSC 133 prompt marks** | kitty, Ghostty, iTerm2, WezTerm: jump to prompt, select command output, click to move cursor, notify when a long command ends | Ignored [ran] | H | M | `registerOscHandler(133)` + `term.registerMarker` + zsh/bash/fish integration scripts |
| **OSC 7 working directory** | All four: new windows and tabs open in the same directory | Ignored [ran]; shells start in `$HOME` (`main.rs:128-130`) | H | S | Handler, plus `cmd.cwd`. Check the hostname. Without shell integration, read the foreground pid's cwd |
| **Notifications: OSC 9, 777, 99** | iTerm2 (9), Ghostty (9, 777), kitty (9, 99, 777), WezTerm (9, 777) | Ignored [ran] | H | S | Handlers + `tauri-plugin-notification`; only when unfocused; rate-limit |
| **Bell** | Ghostty: sound, dock bounce, title mark. iTerm2: badge, bounce | `onBell` unused [src] | M | S | `term.onBell` to `requestUserAttention` + optional sound |
| **Progress, OSC 9;4** | Ghostty, iTerm2, kitty, WezTerm, Windows Terminal | Ignored [ran] | M | S | `@xterm/addon-progress` + Tauri `setProgressBar` (dock and taskbar) |
| **Colour-scheme reports, 2031 and `CSI ?996n`** | kitty, Ghostty, iTerm2 | Unrecognised [ran]. No effect until mathterm has a light theme or follows the system | M | S on 6.1 | Built into 6.1: tested, a theme change sends `CSI ?997;2n` |
| **In-band resize, 2048** | kitty, Ghostty, iTerm2 | Unrecognised [ran]; nvim asks for it at startup | L | S | Mode handler + `term.onResize`, sending `CSI 48;rows;cols;hpx;wpx t` |
| **XTGETTCAP** | All four | No reply [ran]. nvim asks for `Tc`, `RGB`, `setrgbf`, `Ms` | M | S | DCS handler `{intermediates:'+',final:'q'}` with a small table |
| **modifyOtherKeys** | Ghostty, iTerm2, xterm | Ignored [ran]; nvim sends `CSI >4;2m` as a fallback | M | M | Not in 6.1. Skip if kitty keyboard lands |
| **OSC 52 read** | kitty, Ghostty ask first; iTerm2 has a setting | Never answered, by design (`clipboard.js:3`) | L | S | Keep as is, or ask per request. Set `Ms` so tmux finds the write side |
| **OSC 5522 clipboard** | kitty; Ghostty 1.4 | None [ran] | L | M | Defer; revisit once more programs use it |
| **OSC 7501 program status** | iTerm2 documents it; kitty parses it; Ghostty 1.4 parses only. Claude Code 2.1.295+ sends working / waiting / done | None | M | S | OSC handler to a title or dock mark. Cheap, and few terminals show it yet. I found no standalone spec page; start from iTerm2's docs |
| **OSC 22 pointer shape** | kitty, Ghostty, iTerm2 | Ignored [ran] | L | S | Handler setting `cursor` on `.xterm-screen` from an allow-list |
| **OSC 1337 subset** | iTerm2; WezTerm partly | Ignored [ran] | L | S | `ReportCellSize`, `Capabilities`, `SetMark`, `CurrentDir` |
| **OSC 633** | VS Code | Ignored | L | S | Alias A/B/C/D to the 133 handler |
| **Size queries `CSI 14t/16t/18t`** | All four | No reply [ran]; tmux asks 14t and 18t at attach | M | S | `windowOptions: {getWinSizePixels, getCellSizePixels, getWinSizeChars}`. xterm answers in CSS pixels, so images blur on Retina |
| **Mouse SGR pixels, 1016** | All four | Reported supported and encodes [ran], but useless without a pixel size (B7) | L | S | Fix B7 and enable 14t/16t |
| **Alternate scroll, 1007** | Ghostty, iTerm2 | Unrecognised [ran]; the wheel always sends arrows in the alternate screen | L | S | Track the mode in the wheel handler (`renderer.js:56`) |
| **Clear keeps history** | Ghostty: clearing at a prompt moves the screen into scrollback. kitty: `CSI 22J` | `CSI 2J` and `CSI nS` add 0 scrollback lines [ran], so `clear` or Ctrl-L loses the screen | M | S / M | `scrollOnEraseInDisplay: true` fixes `2J`. `CSI nS` (fish's Ctrl-L) needs a handler |
| **Prompt line on resize** | kitty, Ghostty redraw the prompt using OSC 133 | The cursor's line is cut on shrink: 37 characters became 20 after shrink and grow [ran]. Shells that redraw on SIGWINCH hide it | M | S | Try `reflowCursorLine: true` (kept all the text [ran]); check for doubled zsh prompts |
| **DECSCNM reverse video (`?5h`)** | kitty, Ghostty | Unrecognised [ran]. terminfo `flash` uses it, so visual bell shows nothing | L | S | Mode handler toggling a CSS filter |
| **Text blink, SGR 5** | kitty, WezTerm, iTerm2 | Stored, never drawn (no blink code in addon-webgl 0.19) [src] | L | S on 6.1 | `blinkIntervalDuration` |
| **DECSLRM margins (mode 69)** | iTerm2, Ghostty, WezTerm | Unrecognised [ran]; nvim asks for it to scroll vertical splits; tmux uses it for side-by-side panes | M | L | Not in xterm.js 6 or 6.1. Would touch most of InputHandler. Upstream work |
| **Rectangles: DECFRA, DECERA, DECCRA, DECCARA, DECSERA** | iTerm2 (all); kitty DECCARA | All ignored [ran] | L | M | Possible through parser hooks, few programs use them. Skip |
| **DECRQCRA checksum** | iTerm2; Ghostty 1.4, off by default | None | L | S | Test builds only: it lets programs read the screen |
| **Double-width and double-height lines (`ESC # 3-6`)** | iTerm2, WezTerm | Ignored [ran] | L | L | Renderer work. Skip |
| **OSC 66 text sizing** | kitty only; Ghostty parses it | Ignored [ran] | L | L | Interesting later: mathterm already overlays scaled text |
| **DECSCUSR** | All four | Works. `CSI 0 SP q` returns to the configured style. No `cursorStyle` or `cursorBlink` config key | L | S | Config keys. 6.1 ignores mode 12 unless `quirks.allowSetCursorBlink` |
| **Keys that send nothing** | iTerm2, Ghostty | F13+, Cmd+Left/Right nothing; Cmd+Backspace = Backspace [ran] | M | S | `keyBindings`: Cmd+Left `^A`, Cmd+Right `^E`, Cmd+Backspace `^U` (from memory, Ghostty's defaults) |
| **`ESC k title ESC \`** | tmux, screen | Leaks the title as text: `titleok` [ran] | L | S | ESC handler for `k` that skips to ST |
| **Special colours OSC 5, 17, 19, 21** | kitty (17, 19, 21); Ghostty | No reply [ran] | L | S | Handlers onto the theme |
| **OSC 11 set** | All four | xterm changes its background, but `--bg` (padding, math overlays) is only set in `applyTheme` (`renderer.js:159-166`), so I expect a visible frame [inf] | M | S | OSC 10/11/110/111 handlers that update the CSS variables and return false |
| **C1 / UTF-8, REP, DECALN, tabs, DEC graphics, IRM, alternate screen, sync output, OSC 8, undercurl, underline colour, overline** | All four | All pass in the buffer [ran]; WebGL draws every underline style and overline [src] | - | - | Nothing to do. An open xterm.js issue (#6443) says styled underlines vanish when combined with overline |

## Compatibility matrix

✓ yes, ◐ partial, ✗ no, ? not established. mathterm columns are from runs. Others are from their source or docs on 2026-12-24 (kitty `modes.h`, `vt-parser.c`; Ghostty `modes.zig`, `osc.zig`, 1.3 and 1.4 notes; iTerm2 `VT100Terminal.m`, `VT100XtermParser.m`, escape-code docs; WezTerm `csi.rs`, `performer.rs`, docs).

| Feature | mathterm 0.2 | with 6.1 beta + addons | kitty | iTerm2 | Ghostty 1.4 | WezTerm |
|---|---|---|---|---|---|---|
| DA1 / DA2 | ✓ `?1;2c` / `>0;276;0c` | ✓ | ✓ | ✓ | ✓ | ✓ |
| DA3 | ✗ | ✗ | ? | ? | ? | ? |
| XTVERSION | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ |
| DECRQM | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| DECRQSS | ◐ SGR wrong | ◐ | ✓ | ✓ | ✓ | ✓ |
| XTGETTCAP | ✗ | ✗ | ✓ | ✓ | ✓ | ✓ |
| Kitty keyboard | ✗ | ✓ | ✓ | ✓ | ✓ | ◐ off by default |
| Sync output 2026 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Colour scheme 2031 | ✗ | ✓ | ✓ | ✓ | ✓ | ✗ |
| In-band resize 2048 | ✗ | ✗ | ✓ | ✓ | ✓ | ✗ |
| Grapheme clusters | ✗ | ✓ | ✓ | ? | ✓ | ✓ |
| Mode 2027 query | ✗ | ✗ | ✗ | ✗ | ✓ | ✓ |
| Undercurl + colour | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| OSC 8 links | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| OSC 7 cwd | ✗ | ✗ | ✓ | ✓ | ✓ | ✓ |
| Notifications | ✗ | ✗ | ✓ 9, 99, 777 | ✓ 9 | ✓ 9, 777 | ✓ 9, 777 |
| Progress 9;4 | ✗ | ✓ addon | ✓ | ✓ | ✓ | ✓ |
| OSC 52 write / read | ✓ / ✗ | same | ✓ / ✓ | ✓ / ? | ✓ / ✓ | ✓ / ✗ |
| OSC 133 | ✗ | ✗ | ✓ | ✓ | ✓ | ✓ |
| OSC 22 pointer | ✗ | ✗ | ✓ | ✓ | ✓ | ✗ |
| Kitty graphics | ✗ | ◐ | ✓ | ✓ | ✓ | ◐ |
| Sixel | ✗ | ✓ addon | ✗ | ✓ | ✗ | ✓ |
| iTerm2 images | ✗ | ✓ addon | ✗ | ✓ | ✗ | ✓ |
| Mouse 1006 / 1016 | ✓ / ◐ | same | ✓ | ✓ | ✓ | ✓ |
| Focus, bracketed paste | ✓ (B3) | ✓ | ✓ | ✓ | ✓ | ✓ |
| Title stack | ✗ off | option | ✓ | ✓ | ? | ? |
| DECSLRM | ✗ | ✗ | ✗ | ✓ | ✓ | ✓ |
| Rectangles | ✗ | ✗ | ◐ DECCARA | ✓ | ? | ? |

## What each program loses today

| Program | Visible effect in mathterm | Cause | Basis |
|---|---|---|---|
| nvim 0.12 | 256 colours by default; emoji lines misaligned; Ctrl+I = Tab, no Ctrl+Shift maps; slower vertical-split scrolling | COLORTERM / XTGETTCAP; B1; keyboard; 2048 and 69 | [ran], last one [inf] |
| tmux 3.7c | Turns RGB into 256 colours, removes undercurl, underline colour and OSC 8, no sync output | tmux doesn't recognise the terminal | [ran] `tm.js` |
| Claude Code | Shift+Enter submits; Option+P does nothing; no "finished" notification; suggests setting COLORTERM; no images | Keyboard; Option; name not recognised | Docs + strings in the binary |
| helix | No truecolor themes unless `true-color = true` | Checks COLORTERM | [src] `helix-term/src/lib.rs:35` |
| yazi | Image previews fall back to Chafa character art, or nothing without Chafa | Unknown name, no graphics | [src] `brand.rs`, docs |
| lazygit, other tcell and Charm tools | 256 colours | Check COLORTERM | [src] tcell `tscreen.go`, `colorprofile/env.go`; lazygit itself not checked |
| fzf | Colours fine if given as 256; image preview scripts show nothing | No graphics | [inf] |
| btop | Truecolor is on by default, so fine | - | [src] README |
| zsh, bash | Option+arrow types `;3D`; Option+b types `∫` | B4, Meta | [ran] |
| fish 4 | No click-to-move or prompt jumping; Ctrl-L loses the screen | OSC 133; `CSI S` | [inf] from Ghostty's notes |

tmux results in detail (truecolor / undercurl / underline colour / OSC 8 / sync frames):

| Setup | Result |
|---|---|
| Today | ✗ ✗ ✗ ✗ 0 |
| `COLORTERM=truecolor` | ✓ ✗ ✗ ✗ 0 |
| XTVERSION says `mathterm 0.3.0` | ✗ ✗ ✗ ✗ 0 |
| XTVERSION says `iTerm2 3.6.0` (for comparison only) | ✓ ✓ ✓ ✓ 2 |
| Extended terminfo under the name `xterm-256color` | ✓ ✓ ✓ ✓ 5 |

## Terminfo strategy

- **kitty (`xterm-kitty`) and Ghostty (`xterm-ghostty`) use their own names.** Remote hosts without the entry fail with "missing or unsuitable terminal", and `sudo` drops `TERMINFO`. Both had to build ssh helpers: `kitten ssh`; Ghostty's `ssh-terminfo` and `ssh-env`, which fall back to `xterm-256color`. [Ghostty](https://ghostty.org/docs/help/terminfo), [kitty FAQ](https://sw.kovidgoyal.net/kitty/faq/)
- **WezTerm stays on `xterm-256color`** and offers its own entry as opt-in. [docs](https://wezterm.org/config/lua/config/term.html)
- **Recommended:** keep `TERM=xterm-256color`, bundle an extended entry *with the same name* as an app resource, and set `TERMINFO` to it. Add `Tc`, `Smulx`, `Setulc`, `Sync`, `Hls`, `Smol`, `Rmol` to the stock entry (`proto/ti.src`; build with `tic -x`). ssh doesn't forward `TERMINFO`, so remote hosts use their own `xterm-256color`; after `sudo` the system entry still exists.
  - [ran] tmux got every feature and nvim got truecolor without COLORTERM.
  - Caveats: remote tmux gets only the stock features. A user's own `TERMINFO` should win (use `TERMINFO_DIRS` then). `tic` output layout differs (`78/` on macOS, `x/` on Linux), so ship both.

## Images: how addon-image fits here

- Images go on a separate 2D canvas appended to `.xterm-screen` with `z-index: 0`, above the WebGL canvas and below mathterm's math layer (`z-index: 5`). It should work with either renderer; not run here.
- Images can't sit behind text: 0.9 has no such layer, and 0.10's bottom layer (`z-index: -1`) should be hidden by an opaque WebGL canvas unless `allowTransparency` is on. [inf]
- The addon changes DA1 to `?62;4;9;22c`, which is how programs detect sixel, and turns on the `CSI 14/16/18t` replies.
- Images are drawn at CSS-pixel resolution, so they blur on Retina. The 0.10 README says high-resolution support is limited.
- Order of value: iTerm2 inline images + sixel (0.9.0, works on 6.0), then kitty after 6.1. yazi uses kitty *Unicode placeholders* on kitty and Ghostty, which 0.10 lacks, so ask yazi to use inline images for mathterm.

## Moving to xterm.js 6.1

Gains: kitty keyboard, XTVERSION, 2031, paste sanitising, SGR 221/222, text blink, APC handlers, wide-character reflow fix. Risks:

- Beta only: 340 betas since 6.0.0, and I found no announced date for 6.1.0.
- `core.coreMouseService` is gone, so the wheel handler (`renderer.js:57-58`) silently falls back to xterm's damped scrolling, bringing back the tmux scroll problem.
- `customGlyphs` left the core options and `overviewRuler` moved under `scrollbar`.
- `automath.js:161` also reads `_core._renderService`; 6.1 has a public `term.dimensions` to replace it.

Suggestion: ship the 6.0 fixes first, then move to 6.1 behind the same `keyBindings` and wheel code, pinned to an exact version.

## Conformance checks

**esctest2** (automatic, about 1 minute). xterm.js lacks two things it needs: `CSI 18t` (enable `getWinSizeChars`) and DECRQCRA (about 8 lines in `term.js`, test only). As shipped it scores **0 of 640**, because every test starts with `CSI 18t`. With those two:

| | Passed | Known bugs | Failed |
|---|---|---|---|
| xterm 6.0.0 | 298 | 44 | 298 |
| 6.1.0-beta.338 | 298 | 44 | 298 |

These counts understate the app. 28 failures are window operations, about 34 are colour queries that only the browser layer answers, and most of the rest are DECSLRM, rectangles and VT420 reports. The totals match by coincidence: 6.1 fixes `SaveRestoreCursor_ResetsOriginMode` (three groups) and newly fails `SaveRestoreCursor_Wrap`. Comparing names, not totals, is what matters.

```sh
git clone --depth 1 https://github.com/ThomasDickey/esctest2 /some/dir   # outside the repo
node term.js <path to @xterm/headless> \
  '{"cksum":1,"rows":25,"t":{"windowOptions":{"getWinSizeChars":true,"pushTitle":true,"popTitle":true,"getWinTitle":true,"getIconTitle":true}}}' \
  600000 '' python3 /some/dir/esctest/esctest.py --expected-terminal xterm --max-vt-level 4 \
  --timeout 0.25 --no-print-logs --logfile esc.log
python3 esum.py esc.log      # pass/fail per group
```

For CI: move `term.js` and `relay.py` into `test/`, commit the list of failing test names, and fail when a *new* name appears. `--include <regex>` narrows a run.

**vttest** (needs eyes). `brew install vttest`, run it in mathterm, menus 1, 2, 3, 6, 8, 11. It also runs headless: `vt.js` types menu keys and dumps the screen, so dumps can be snapshot-tested. I built 20251205 from source; test 1's first screen is correct.

**Own regression test.** Turn `probe.js` and the tmux check into a `node --test` file: queries and expected replies, widths, tmux feature pass-through. That would have caught B1, B2 and B5.

## Suggested order

1. **An afternoon, on 6.0:** COLORTERM, TERM_PROGRAM and version, remove foreign variables, graphemes addon, `windowOptions` (title stack, sizes), `allowNonHttpProtocols`, window title, Option+arrows, Shift+Enter, paste sanitising, `scrollOnEraseInDisplay`, pty pixel size, XTVERSION.
2. **Days:** bundled terminfo, OSC 7, notifications and bell, progress, XTGETTCAP, 2048, OSC 133 with shell scripts, addon-image 0.9, esctest in CI.
3. **With 6.1:** kitty keyboard, 2031, kitty graphics.
4. **Upstream patches:** tmux `tty-features.c`, yazi `brand.rs`, Claude Code's terminal list.
5. **Skip:** DECSLRM, double-height lines, rectangles, OSC 66.

## Not verified

- Anything in the real window: WebGL drawing of underlines and images, the WASM CSP change, dock progress.
- Keyboard results are jsdom events, not WebKit's. WebKit may differ for dead keys, IME and Option combinations.
- Linux, and helix, yazi, fzf, btop, lazygit, fish: not installed here, so from source or docs.
- Claude Code was not run; its behaviour is from its docs and strings in the installed binary.
- Other terminals' default key bindings and environment variables are from memory where marked, otherwise unchecked.
- WezTerm facts are from its `main` branch, not a release. Cells marked `?` were not checked.

## Sources

xterm.js: installed 6.0.0 source, npm betas, [6.0.0 release](https://github.com/xtermjs/xterm.js/releases/tag/6.0.0). Ghostty: [1.4.0](https://ghostty.org/docs/install/release-notes/1-4-0), [1.3.0](https://ghostty.org/docs/install/release-notes/1-3-0), [VT reference](https://ghostty.org/docs/vt/reference), [`modes.zig`](https://github.com/ghostty-org/ghostty/blob/main/src/terminal/modes.zig). kitty: [`modes.h`](https://github.com/kovidgoyal/kitty/blob/master/kitty/modes.h), [protocol extensions](https://sw.kovidgoyal.net/kitty/protocol-extensions/). iTerm2: [escape codes](https://iterm2.com/documentation-escape-codes.html), [feature reporting](https://iterm2.com/feature-reporting/). WezTerm: [escape sequences](https://wezterm.org/escape-sequences.html). [tmux `tty-features.c`](https://github.com/tmux/tmux/blob/master/tty-features.c). [yazi image preview](https://yazi-rs.github.io/docs/image-preview/). [Claude Code terminal setup](https://code.claude.com/docs/en/terminal-config). [esctest2](https://github.com/ThomasDickey/esctest2), [vttest](https://invisible-island.net/vttest/).
