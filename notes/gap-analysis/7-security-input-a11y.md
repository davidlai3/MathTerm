# 7. Security, keyboard / international input, accessibility

Date 2026-12-24. mathterm v0.2.0 (`338fcc5`), xterm.js 6.0.0, KaTeX 0.19.1, pdf.js 6.5.438, Tauri 2.12.5 (locked), wry 0.57.2.
Tags: **[ran]** headless test, **[code]** read in source, **[docs]** docs or issue tracker, **[infer]** not tested.
Test scripts: `/private/tmp/claude-501/s/154263879037/scratchpad/swarm/sec7/` (`hide.js`, `reply.js`, `dos.js`, `dos2.js`, `k.mjs`, `ptytest.py`, `gutter.js`).
Nothing was run in the real app: no GUI, IME, VoiceOver or Linux check was made.

## Trust path in one paragraph

pty bytes -> `pty` event -> xterm parser -> (a) xterm's buffer (canvas, safe), (b) `automath.js` -> `katex.renderToString` -> `innerHTML`
(`automath.js:728,732`; the only innerHTML sink for untrusted data), (c) OSC 52 -> Rust `copy`, (d) links -> `open_url`, (e) PDF marker -> id -> Rust,
(f) title -> `ignoreMatch` and `flash` (textContent). No script injection was found: KaTeX escapes its output, `trust` admits only `\href`/`\url`,
everything else uses textContent, and the CSP (`default-src 'self'`) should block inline script and `javascript:` URLs [infer for the latter].
If injection ever happened it would be total: `write` types into the user's shell. So the CSP and KaTeX are the boundary, and narrowing
other commands is only defence in depth.

## Security gaps

| Gap | Who does it well, and the detail that makes it good | mathterm now (evidence) | Impact | Effort | How, in this stack |
|---|---|---|---|---|---|
| **S1. A paste can break out of bracketed paste and run commands** | kitty strips `ESC[201~` in a loop until none is left (`utils.py sanitize_for_bracketed_paste`) and its `paste_actions` default includes `confirm` for control codes. Ghostty `clipboard-paste-protection = true` | [ran] xterm 6.0.0 `Clipboard.ts:21-26` wraps text without sanitizing. Its output bytes, sent to a real `zsh -f` in a pty, ran the smuggled command; the same multi-line paste without the marker did not. Both paths are affected: macOS paste event (`renderer.js:36` only preventDefaults) and Linux `term.paste` (`renderer.js:213`). Fixed upstream in PR #5716 (2026-02-17), present in 6.1.0-beta.340 [code], not in stable 6.0.0 | **H** | S | One `pasteText()` for both paths: strip C0 (except tab, CR, LF), DEL and C1, then `term.paste`. On macOS take the event in the capture phase with `stopImmediatePropagation`. Don't wait for xterm. Also covers ^C / ^Z / ^\ in pastes, still open upstream (#6402) |
| **S2. Math can hide text: what you read isn't what is there** | No equivalent elsewhere: only mathterm redraws program output. General principle: a terminal shows its cells | [ran] `echo "$\phantom{";touch PWNED;"}$"` is detected as math and drawn transparent (KaTeX `color:transparent`), while bash runs `touch PWNED` from that exact line. Also hides: `\label{..}` (mathterm's own macro, `automath.js:205`), `\def\x#1{}\x{..}`, and `%` comments. Works on indented lines and `+` diff lines. The realistic victim is someone approving an agent's command or reviewing a diff. The cursor row keeps its source, but agent TUIs hide the cursor. Claude Code's real approval prompt was not tested | **H** | S | In `katexHtml`, return null (keep source) for unescaped `%`, `\def`-family, `\rlap \llap \smash \rule`, color commands, and `\label` whose argument isn't `[\w:.-]*`; map `\phantom`, `\hphantom`, `\vphantom` to `#1`. Prototype in `dos2.js` handles all cases above and still renders ordinary math. Also refuse overlays scaled below ~0.35. Later: hold a key to reveal source |
| S3. No confirmation for multi-line or large pastes | Windows Terminal `multiLinePasteWarning` and `largePasteWarning`, both true by default. iTerm2 has a multi-line warning. Ghostty treats bracketed pastes as safe and only warns otherwise, so it rarely nags | None. In a program without bracketed paste (old bash, many REPLs, some ssh hosts) every pasted line runs at once | M | S | In `pasteText`: if `!term.modes.bracketedPasteMode` and there's a newline, show a small DOM confirm with a preview. Config key to turn off |
| S4. OSC 52 write is silent | kitty and Ghostty also allow writes by default, and ask on reads. iTerm2 has a setting for clipboard access | `clipboard.js:20-26`: any `cat` replaces the clipboard with no sign, up to 10 MB. Reads are ignored (good). With S1 this is a chain: displaying a file sets the clipboard, the next habitual paste runs it | M | S | `flash('clipboard set by program (N chars)')`, a size cap (1 MB), and `"osc52": "allow"/"ask"/"deny"`. Fixing S1 breaks the chain |
| S5. Untrusted link can replace the app's page | Native terminals have no page to navigate | [ran] `$\url{https://..}$` and `$\href{javascript:..}$` put real `<a href>` in the overlay (`automath.js:206` trusts any protocol). `pointer-events: none` stops the mouse only. wry sets `tabFocusesLinks` on macOS [code], so Shift-Tab from the find box then Enter should navigate the window to the attacker's page [infer]. Tauri 2.12.5 rejects IPC from remote origins [code: webview/mod.rs:2080], so this is phishing (a fake prompt in your terminal window), not code execution | M | S | Drop the anchor: macros `\href -> \@secondoftwo{#1}{#2}`, no `trust`. And in `open_window`: `.on_navigation(...)` allowing only `tauri:` / `tauri.localhost` (plus the dev URL). The second is a one-line backstop for every navigation route |
| S6. Freeze and memory growth through math | KaTeX's docs recommend setting `maxExpand` and `maxSize`. xterm caps parser payloads | [ran] A 200x60 screen of 54 distinct macro bombs: ~495 ms for one scan, before any DOM work. `\(` flood: 34 ms per scan at 200x60, **309 ms at 400x110** (quadratic regex), on every render. `htmlCache` (`automath.js:21`) is never trimmed: 3000 distinct bombs added 1.7 GB RSS. Deep nesting is safe (throws, caught). Recoverable by closing the window, so a nuisance | M | S | `maxExpand: 200, maxSize: 20`, reject source over 2000 chars, `if (htmlCache.size > 2000) htmlCache.clear()`. Replace `.+?` in the `\(..\)` / `\[..\]` branches with a bounded `[^\n]{1,2000}?` or skip when no closer exists. Optional: per-scan time budget, finish next frame |
| S7. No Secure Keyboard Entry | Terminal.app and iTerm2 have a menu item. Ghostty turns it on by itself at password prompts (`macos-auto-secure-input = true`) and shows an indicator | Absent | M | S-M | `extern "C" { fn EnableSecureEventInput(); fn DisableSecureEventInput(); }` (Carbon). Auto mode: portable-pty 0.9 has `get_termios()` [code]; canonical mode on and ECHO off means a password prompt. Must release on blur, or it blocks other apps' hotkeys. Linux: no equivalent |
| S8. Link target display can mislead | kitty has `sanitize_url_for_display_to_user`, and `allow_hyperlinks ask`. Ghostty has `link-previews` with an `osc8` mode, because that's where text and target differ | Target is shown on hover (good, `renderer.js:17`), but raw: a Cyrillic look-alike host, U+202E and `https://google.com@evil.example/` show as given. Text past 80% width is cut | L-M | S | Show `new URL(uri).href`. [ran] It gives punycode hosts and percent-encodes U+202E. Highlight the host; flag userinfo |
| S9. App commands have no ACL | Tauri: once the app manifest lists commands, each needs a capability | `build.rs` is plain `tauri_build::build()`, so all 15 commands are open to any script on the page. `paste` (clipboard read) is registered on macOS, where the UI never calls it. `core:default` also grants menu, tray, path, image and resources APIs the UI doesn't use | L | S | `cfg` out `paste` on macOS. Replace `core:default` with event listen/unlisten and the exact window calls. Little gain while `write` exists |
| S10. CSP leftovers | | `tauri.conf.json`: `default-src 'self'` doesn't cover `base-uri` or `form-action`. `style-src 'unsafe-inline'` is needed by KaTeX | L | S | Add `base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'` |
| S11. PDF save writes through a predictable temp name | Usual practice: random name opened with `create_new` | `main.rs` `write_registered`: `.<name>.mathterm-tmp` via `fs::write`, which follows a symlink already there [code]. Only matters in a directory someone else can write to. Contents aren't checked | L | S | `OpenOptions::new().write(true).create_new(true).mode(0o600)` and reject data not starting with `%PDF` |
| S12. Marker flood | | `pdfRejected` (`pdf.js:51`) grows forever, and each new fake id costs an IPC call and a file lookup per render | L | S | Cap the set and stop after ~50 rejected ids |
| S13. `pdf_read` blocks the main thread | | Sync Tauri commands run on the main thread (`main.rs` says so for others). A big or network-mounted PDF freezes every window | L | S | `#[tauri::command(async)]` on `pdf_read`, `pdf_write`, `pdf_mtime` |
| S14. `mailto:` with attachments | | `open_url` allows any `mailto:` query. Some Linux mail clients have honoured an attach parameter in the past [infer, from memory] | L | S | Drop `mailto:` queries other than subject/body/cc |
| S15. No privacy usage strings | Ghostty's project declares them ("A program running within Ghostty would like to use the camera", and more) | [ran] The installed app's `Info.plist` has none. Tools run inside may be refused or killed when they ask for the microphone or camera [infer] | M | S | `src-tauri/Info.plist` (Tauri merges it) |
| S16. No security policy | Large terminals have a disclosure address | No `SECURITY.md` | L | S | Add one, and turn on GitHub private reporting |

### Known CVE classes checked

| Class (example) | Result |
|---|---|
| Title / icon report, `CSI 21t` (CVE-2003-0063, CVE-2022-46387 ConEmu) | Safe [ran]: no reply. `windowOptions` defaults to off |
| DECRQSS echo (CVE-2022-45872 iTerm2, CVE-2022-47583 mintty, CVE-2008-2383 xterm) | Safe [ran]: unknown requests get a fixed `P0$r` |
| OSC 50 font query (CVE-2022-45063 xterm), ENQ, DECRQCRA, XTGETTCAP | Safe [ran]: no reply |
| OSC 52 read | Safe [ran]: ignored |
| Bracketed-paste escape | **Vulnerable: S1** |
| Link schemes | Safe [code]: only http, https and mailto, URL passed as an argument with no shell |
| pdf.js font eval and scripting | Safe [code]: `isEvalSupported: false`, no scripting manager passed, XFA off by default |
| PDF marker naming a file | Safe [code]: random 64-bit id, registration directory under `umask 077`, regular `.pdf` files only |
| Fence flood / runaway output | Safe [code]: ack-based flow control keeps the window responsive |

CVE list: https://dgl.cx/term . Ghostty's title bug: https://dgl.cx/2024/12/ghostty-terminal-title

## Input gaps

| Gap | Who does it well, and the detail | mathterm now (evidence) | Impact | Effort | How |
|---|---|---|---|---|---|
| **I1. On macOS you can't select text while a program has the mouse** (tmux `mouse on`, nvim, agent TUIs) | iTerm2: hold Option. Ghostty and kitty: hold Shift | [code] `SelectionService.shouldForceSelection` on Mac needs `macOptionClickForcesSelection`, default false, and `renderer.js:20-27` doesn't set it. Shift does nothing there | **H** | S | `macOptionClickForcesSelection: true`. One line. Also document it. Shift would need an override of the internal method |
| **I2. Option can't be Meta** | Ghostty: `macos-option-as-alt` defaults by layout (true for US layouts). iTerm2: left and right Option set separately | [ran] Option-b gives no Meta sequence, it types `∫`. No config key. Emacs, readline and tmux Alt bindings are unreachable | **H** | S / M | Config `"optionAsMeta"` -> `macOptionIsMeta`. For left-only: track `e.code === 'AltLeft'` and set the option on keydown (M). It must stay off by default for layouts that need Option for `@ [ ] { }` |
| **I3. Cmd/Option + arrows and Backspace** | Ghostty binds them by default as "natural text editing": Cmd-Left ^A, Cmd-Right ^E, Cmd-Backspace ^U, Option-Left `ESC b`, Option-Right `ESC f` [code] | [ran] Option-Left sends `ESC[1;3D`; stock zsh **prints `;3D`** into the command line. Cmd-Left sends nothing. Cmd-Backspace deletes one character | **H** | S | Five entries in `keyBindings` calling `pty.write`, macOS only |
| **I4. Korean loses syllables on macOS** | Native terminals use NSTextInputClient | [docs] xterm #6284 (open), reproduced by its reporter in a Tauri 2 app with 6.0.0: 안녕하세요 arrives as ㅇㄴㅎ세요 | **H** for Korean users | M | Fix PRs #6285 and #5704 are open. Until then use the app-side shim described in the issue: capture-phase `beforeinput`, hold the pending syllable, replace on `insertReplacementText` |
| **I5. Dead keys lose a character on macOS** | | [docs] #5894 (open), Tauri 2: `~` then `/` gives `~~`. Affects US-International, ABNT2, Spanish, Portuguese and French layouts, so typing `~/` fails | **H** for them | M | Host-side shim as in the issue |
| **I6. Linux with IBus resends old text** | | [docs] #6325 (open), Tauri 2 + WebKitGTK: `à` typed three times gives `à`, `àà`, `ààà` | **H** on Linux | M | Capture-phase `beforeinput`: for `insertFromComposition` with no open composition, preventDefault and send `e.data` with `term.input()` |
| **I7. Ctrl-C and app shortcuts fail on non-Latin layouts on Linux** | kitty, Ghostty and VTE fall back to the physical key | [code] WebKitGTK derives keyCode from the keysym and returns 0 for unknown ones; no Cyrillic case was found. [ran] xterm then sends nothing for Ctrl-с. `modKey` compares `e.key`: [ran] `т` never equals `n`, so Ctrl-Shift-N/F/C/V fail too. Dvorak works. On macOS WebKit falls back to the physical key, so Ctrl-C is fine; Cmd shortcuts there depend on the layout giving Latin letters under Cmd [infer] | **H** on Linux | S | Helper `latin(e)`: `e.key` if ASCII, else the letter from `e.code` (`KeyC` -> `c`). Use it in `modKey` and in a new binding that sends `letter & 0x1f` for plain Ctrl. Covers Russian, Greek, Hebrew, Arabic |
| I8. macOS dictation inserts one stray letter | | [docs] #6185 (open): seen with an Accessibility-API dictation app in a Tauri 2 app on macOS 27. Apple's own dictation not confirmed | M | M | Same shim: multi-character `insertText` goes to `term.input()` |
| I9. Shift-Enter and Ctrl-Enter look like Enter | kitty, Ghostty, WezTerm: kitty keyboard protocol | [ran] All send `\r`. Agent users expect Shift-Enter to insert a newline | H | S now, M full | Now: Shift-Enter sends `ESC CR`. Full: `vtExtensions: { kittyKeyboard: true }`, present in 6.1.0-beta.340 [code] (protocol agent's area) |
| I10. Ctrl-/ sends nothing | xterm, kitty and Ghostty send 0x1f (undo in readline and Emacs) [infer] | [ran] undefined for Ctrl-/ | M | S | One binding |
| I11. Ctrl-Tab sends a plain Tab | Others use it for tabs, or encode it | [ran] `\t`, so it triggers completion | M | S | Consume it now; use it for tabs later |
| I12. Find box and IME | | [code] `renderer.js:137-143` doesn't check `e.isComposing` or keyCode 229: Enter that commits a conversion also jumps to the next match, Esc that cancels one closes the box | M | S | `if (e.isComposing || e.keyCode === 229) return;` |
| I13. Shortcuts die while the find box has focus | Browsers and native apps keep them | [code] `keyBindings` only runs from xterm's handler, so Cmd-N, zoom and Cmd-F do nothing with focus in the find input | M | S | Run the same bindings from the input's keydown |
| I14. Composition preview ignores the theme | | [code] `xterm.css:79-87`: black background, white text. Overlay layers and xterm's helpers both have z-index 5, and the overlays come later, so math can cover the preview | L-M | S | CSS: `.composition-view { background: var(--bg); color: var(--fg); text-decoration: underline }` and helpers z-index 7 |
| I15. Math during composition | | [code] Row stays as source while the cursor is visible. With a hidden cursor the row can be typeset after 300 ms while you compose | L | S | Pause scanning of that row between `compositionstart` and `compositionend` |
| I16. Caps Lock with Cmd shortcuts | | `modKey` lowercases only off macOS (`renderer.js:11`). [ran] If WebKit reports `N`, Cmd-N fails. Whether it does is unverified | L | S | Always lowercase and test `shiftKey` separately |
| I17. Wheel in full-screen programs without mouse mode | iTerm2 and kitty scroll by the distance moved | [code] xterm sends one arrow key per wheel event in the alternate screen (`less`, `man`), whatever the delta. mathterm's better handler only covers mouse mode (`renderer.js:56-69`) | M | S | Extend the handler: alternate buffer and no mouse mode sends n arrow sequences |
| I18. Back/forward buttons and horizontal wheel aren't reported | kitty and xterm report buttons 8-11 and wheel left/right | [code] `bindMouse` maps only three buttons, and `deltaX` is ignored | L | M | Send SGR reports from our own listener |
| I19. Application keypad mode ignored | xterm | [code] `Keyboard.ts` never reads `applicationKeypad`. Digits and Enter work | L | S | Binding on `e.code` starting `Numpad` |
| I20. Ctrl-Shift keys on Linux | GNOME Terminal takes the same ones | C, V, F, N, M (and S in the PDF pane) are fixed. No loss today, since legacy encoding can't tell them from Ctrl. It matters once kitty keyboard is on | L now | M | Rebindable keys, and `"unbound"` (config agent) |
| I21. Ctrl-`-` taken for zoom on Linux | | `zoomMod` is plain Ctrl off macOS (`renderer.js:200-206`). Common convention, but not configurable | L | S | Config |
| I22. F13-F24 | | [ran] F13 sends nothing | L | S | Table in a binding |

Already fine: key repeat (press-and-hold accent picker disabled, overridable), Option-composed characters, AltGr (arrives as a normal character on Linux [infer]), Esc,
Option-Backspace, Option-Enter, Ctrl-Space, Ctrl-Shift-`_`, Alt-click to move the cursor (xterm default), mouse modifiers, trackpad momentum in mouse mode.
Emoji picker: xterm has a path for it (`_inputEvent`), but it is gated on `_keyDownSeen`, the same guard behind I5 and I8. Test Ctrl-Cmd-Space and Fn-E by hand.

**One shim fixes I4, I5, I6 and I8.** All four are WebKit event-order bugs in xterm's hidden textarea, all four reports come from Tauri 2 apps, and all are open.
A single capture-phase `ui/input.js` (~100 lines, tested with recorded event traces) is better value than waiting.

## Accessibility gaps

| Gap | Who does it well, and the detail | mathterm now (evidence) | Impact | Effort | How |
|---|---|---|---|---|---|
| **A1. Screen readers get no terminal text** | Terminal.app documents VoiceOver use. Ghostty exposes its surface as a text area with value, selection, line and range queries, and debounced change notifications [code] | [code] `screenReaderMode` defaults to false, isn't set and has no config key. WebGL draws to a canvas, so only an empty "Terminal input" field and stray math are exposed | **H** | S for a switch, L to be good | Config `"screenReader": true` -> `term.options.screenReaderMode`. xterm then adds a row list and an assertive live region (max 20 lines announced). Caveats: it disables the emoji `insertText` path, and text is read twice in some setups (#5382, open). No automatic detection from a web page; on macOS Rust could read `NSWorkspace.isVoiceOverEnabled` |
| **A2. Math exposure is the unique chance** | No terminal does this. VoiceOver reads MathML | [ran] KaTeX emits MathML, but overlays float outside xterm's row list, so math is read out of order, or twice next to raw LaTeX | M | M | First: `aria-hidden` on both layers when `screenReaderMode` is on, so LaTeX is read in order. Later: put the MathML into the matching accessibility row |
| **A3. Low contrast, no minimum** | iTerm2 has a minimum-contrast slider, Ghostty `minimum-contrast`, Windows Terminal `adjustIndistinguishableColors` | [ran] Default theme on its background: blue 2.81, red 2.83, magenta 2.53, brightBlack 2.28, brightRed 3.98 (WCAG AA is 4.5). `minimumContrastRatio` stays 1. Blue directories in `ls` are hard to read | **H** | S | Config `"minimumContrast"` -> `minimumContrastRatio`, and lighten the default palette's blue, red, magenta and brightBlack. `cellColor` (`automath.js:106`) must apply the same rule or math won't match its text |
| A4. Match count is nearly invisible | | [ran] `#find .count` uses `--dim` on `--status-bg`: 1.73 in the default theme, 1.37 in Catppuccin | M | S | Use `--fg` with 0.75 opacity |
| A5. Find box semantics | Native search fields have a name and announce results | [code] `index.html:48`: placeholder only, no label or role, count not announced, `outline: 0` with no replacement, no previous/next/close buttons | M | S | `role="search"`, `aria-label="Find"`, `aria-live="polite"` on the count, a focus ring, three buttons |
| A6. Status messages are silent | | [code] `#status` has no role; messages vanish after 1.5 s. Errors use the same path | M | S | `role="status"`; errors stay until a key is pressed |
| A7. No scrollback or selection by keyboard | kitty and Ghostty: jump between prompts, and keyboard selection. iTerm2: copy mode | Shift-PageUp/Down work (xterm). No line scroll, top/bottom, or keyboard selection | M | S / M | `term.scrollLines`, `scrollToTop` bindings (S). Copy mode through `term.select()` (M) |
| A8. Link opening needs a mouse | kitty hints: type a label to open a URL | Cmd-click only | M | M | Label visible `urlLinks()` results, open with the typed letter |
| A9. System preferences ignored | macOS: Increase Contrast, Reduce Motion, light/dark | [code] No media queries. Little motion exists, but programs can turn on cursor blink | L | S | `prefers-contrast: more` raises `minimumContrastRatio` to 7; `prefers-reduced-motion` holds `cursorBlink` off |
| A10. Zoom doesn't cover our own UI | | [code] Status bar and find box are fixed at 12px (`index.html:30,34`) | L | S | Scale with `--font-size` |
| A11. No bell alternative | iTerm2 and Ghostty: visual bell, Dock bounce, badge | No `onBell` handler in `ui/` | M | S | `term.onBell` -> brief flash (respect reduced motion) and `requestUserAttention` |
| A12. Color is the only match cue | | Active match differs from others by hue only | L | S | `activeMatchBorder` in the search decorations |
| A13. No `lang` on the page | | `index.html:2` | L | S | `lang="en"` |

## Bugs in current code

1. `renderer.js:36` and `:213`: unsanitized paste (S1).
2. `automath.js:199-220`: math hides text (S2), trusts every link protocol (S5), no limits (S6). `automath.js:21`: unbounded cache.
3. `renderer.js:20-27`: `macOptionClickForcesSelection` missing (I1).
4. OSC 8 `mailto:` links are dead: `linkHandler` lacks `allowNonHttpProtocols`, so xterm drops them, though `main.rs` and `notes/architecture.md` say they work [code].
5. `HTTPS://` links do nothing: `links.js:6` matches upper case, `open_url` compares lower case, and `renderer.js:16` doesn't catch the rejection. Fix: pass `new URL(uri).href`.
6. `renderer.js:137-143`: IME Enter and Esc in the find box (I12).
7. `renderer.js:11`: non-Latin layouts (I7).
8. `main.rs` `pdf_read` / `pdf_write` / `pdf_mtime` run on the main thread (S13).

## Small details worth copying

- Ghostty turns on Secure Input by itself at a password prompt and shows an indicator.
- Ghostty picks Option-as-Alt from the keyboard layout, so US users get Meta and others keep `@`.
- kitty's `quote-urls-at-prompt`: a URL pasted at a shell prompt is quoted, so `&` and `?` are safe.
- kitty strips the paste end marker repeatedly, so a nested marker can't reassemble.
- Ghostty shows link previews only for OSC 8 links if you choose, because only there can text and target differ.
- Ghostty's permission strings say "A program running within Ghostty would like to...", so you know who is asking.
- Ghostty ignores pasted-newline warnings when the program supports bracketed paste, so the warning stays meaningful.
- Only mathterm could do this: hold a key to peek at the LaTeX source under all math.

## Architectural limits

- **Text input goes through WebKit and a hidden textarea.** IME, dead-key, dictation and emoji bugs come from there. They can be patched one by one,
  but not to the level of a native NSTextInputClient / GTK IM terminal without replacing that layer.
- **Screen reader support is xterm's.** Ghostty-level VoiceOver would need a native accessibility element in Rust/objc2 over the web view, fed from the buffer.
- **One script context holds the shell.** Any script injection is code execution. Tauri's isolation pattern filters IPC but can't tell typed keys from injected ones.
- **Overlay honesty.** Replacing program output with typeset text always allows some mismatch. Filtering hiding commands narrows it; a peek key and
  leaving source visible in approval prompts are the rest.

## Not verified

- Anything in the running app: S5's keyboard route, whether WebKit keeps ESC in clipboard text on macOS (S1 was proven from xterm's paste function to zsh), S2 inside Claude Code.
- All Linux behaviour. I7 is read from WebKitGTK and xterm source.
- I4, I5, I6 and I8 come from issue reports, not my own runs.
- iTerm2's current defaults for OSC 52 and multi-line paste: its long docs page was only partly read. Whether kitty, Alacritty or WezTerm support screen readers: not checked.
- Emoji picker, Apple dictation, Caps Lock with Cmd, middle-click and Shift-Insert paste on Linux.

## Sources

xterm.js: https://github.com/xtermjs/xterm.js/pull/5716 , issues /6402 /6284 /6325 /5894 /6185 /5382 , PRs /6285 /5704 /6382 .
Ghostty: https://ghostty.org/docs/config/reference and `Config.zig`, `SurfaceView_AppKit.swift` on main. kitty: https://sw.kovidgoyal.net/kitty/conf/ and `utils.py`.
iTerm2: https://iterm2.com/documentation-one-page.html . Windows Terminal: https://learn.microsoft.com/windows/terminal/customize-settings/interaction .
KaTeX: https://katex.org/docs/security . WebKit: `PlatformEventFactoryMac.mm`, `WebKeyboardEventGtk.cpp`, `WebEventFactory.cpp` on main.
Terminal.app and VoiceOver: https://support.apple.com/guide/terminal/trml1020/mac
