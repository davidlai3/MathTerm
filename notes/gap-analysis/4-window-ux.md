# 4. Windowing, interaction, shell integration, platform feel

Checked 2026-12-24 against the repo at 338fcc5 (v0.2.0), xterm.js 6.0.0 source, tauri 2.12.5 / tao 0.37.2 / muda 0.20.0 / wry 0.57.2 /
portable-pty 0.9.0 (the versions in Cargo.lock). Paths: `rs` = src-tauri/src/main.rs, `js` = ui/renderer.js, `xt/` = node_modules/@xterm/xterm/src.

How each claim was checked:
- **[ran]** I ran it headless: a small Rust program with portable-pty in the same ownership layout as `start()`, xterm's own `Keyboard.ts`, real zsh/bash in a pty, or @xterm/headless.
- **[read]** read in source or docs.
- **[infer]** reasoned from the source, not observed. mathterm's GUI was never launched.

## A. Bugs in current code (fix before any feature)

| # | Bug | Evidence | Impact | Effort | Fix |
|---|---|---|---|---|---|
| A1 | **Closing a window runs whatever is typed at the prompt.** The writer thread's `pty_writer` is dropped when its channel closes, and portable-pty's `UnixMasterWriter::drop` writes `\n` + Ctrl-D to the pty. A half-typed `rm -rf x` is submitted. By the same mechanism a `[Y/n]` prompt gets Enter [infer]. | [ran] typed `echo RAN > file` with no Enter, then dropped master + sender: the file was created. portable-pty `unix.rs:393-405`; rs `start` writer thread, `Destroyed` handler. Not reproduced in the GUI | H (data loss) | S | Write through a plain dup'd fd (`master.as_raw_fd()`) or `mem::forget` the writer, and SIGHUP the shell first |
| A2 | **Closing a window doesn't hang up a running program.** The reader thread owns a cloned master fd, so the pty never closes. The code comment "Closing a window drops its pty, which hangs up its shell" is wrong while something runs in the foreground: the shell and program live on until the whole app quits. Idle shells only exit because of A1's Ctrl-D. | [ran] `sleep 4242` and its zsh were still alive 1.5 s after close, and died when the process exited | H (leaked ssh, servers, agents) | S | In `Destroyed`: `child.clone_killer().kill()` (SIGHUP on Unix), kept in `Pty`. [ran] SIGHUP to zsh ends the shell and the foreground `sleep`, and does not run half-typed text |
| A3 | **No way to select text on macOS while a program has mouse reporting on** (tmux `mouse on`, vim, htop). xterm forces selection only with Option *and* `macOptionClickForcesSelection`, default false; Shift is ignored on macOS. | [read] `xt/browser/services/SelectionService.ts` `shouldForceSelection`; option absent at js:20-27 | H | S | `macOptionClickForcesSelection: true` is one line, but turns off Option-drag column select on macOS. Shift-drag too (kitty, Ghostty) needs a small patch of `shouldForceSelection` |
| A4 | **Option-Left/Right type garbage** at a stock prompt instead of moving by word. xterm sends `ESC[1;3D/C`; Terminal.app and iTerm2's Natural Text Editing send `ESC b` / `ESC f`. | [ran] Keyboard.ts, then stock `zsh -il` and `bash --norc`: both inserted `3D` into the line | H | S | `keyBindings` entries that `pty.write` `\x1bb` / `\x1bf` |
| A5 | Cmd-Home/End, Cmd-Fwd-Delete, Cmd-F-keys send escape codes to the shell (`ESC[1;9H`, `ESC[3;9~`), which print `9H` / `9~`. Cmd-Enter submits the line; Cmd-Backspace deletes one character. | [ran] same | M | S | Swallow or map every Cmd combination before xterm sees it |
| A6 | Failed shell start leaves a blank window: `start` returns `Err`, and js:270 has no catch. Bad `$SHELL`, fd or pty limits. | [read] | M | S | Catch, show the error and command in the window |
| A7 | Shell exit closes the window at once whatever the exit code (rs, end of reader thread). A broken `.zshrc` or a crash is a window that flashes and vanishes, and the app quits with it. | [read] | M | S | If runtime < ~250 ms or status != 0, keep the window with "[exited 1] Enter: restart, Esc: close". Ghostty: `abnormal-command-exit-runtime` = 250 ms, and 1.4 shows an exit bar, red on failure |
| A8 | On Linux, `exit` with a background job still holding the tty probably leaves the window open: the reader ends on EOF, not on child exit. | [infer] | L | S | Wait on the child in its own thread |
| A9 | With the find box focused, app shortcuts are dead (Cmd-N, Cmd +/-, Cmd-F, Cmd-Shift-M): `keyBindings` hang off xterm's key handler only (js:246), `findInput` handles Esc and Enter only (js:137). | [read] | L | S | Move `keyBindings` to a capture-phase `window` listener, or to the menu (B1) |
| A10 | Closing a window with unsaved PDF form edits loses them silently (`dirty` in ui/pdf.js only blocks reloads). | [read] | M | S | Part of confirm-close (D1) |
| A11 | Dropping a file does nothing: Tauri's drag-drop handler is on by default and takes the drop, and nothing listens. | [read] tauri-utils `drag_drop_enabled` default true; no `drag` in ui/ | H | S | See F9 |

## B. Muscle memory: keys that do nothing or the wrong thing

mathterm's whole set: Cmd-N, Cmd-F, Cmd +/-/0, Cmd-Shift-M, Cmd-S (PDF only), Fn-F and Ctrl-Cmd-F, plus Tauri's default menu:
Cmd-Q, Cmd-H, Opt-Cmd-H, Cmd-W, Cmd-Z, Shift-Cmd-Z, Cmd-X/C/V/A, Cmd-M, Ctrl-Cmd-F
(tauri `src/menu/menu.rs` `Menu::default`; accelerators in muda `src/items/predefined.rs`).
Sources for the other columns: [Apple's Terminal shortcut list](https://support.apple.com/guide/terminal/keyboard-shortcuts-trmlshtcts/mac); iTerm2 3.7.10's
own MainMenu.nib and DefaultGlobalKeyMap.plist (decoded locally); Ghostty main `src/config/Config.zig`.
"Nothing" = xterm sends no bytes; whether macOS also beeps is unchecked.

| Key | Terminal.app | iTerm2 | Ghostty | mathterm now |
|---|---|---|---|---|
| Cmd-T | new tab | new tab | new tab | nothing |
| Cmd-D / Shift-Cmd-D | split / close split | split right / down | split right / down | nothing (Shift-Cmd-D: debug capture in dev builds) |
| Cmd-W | close tab | close pane | close split | **closes the window at once, no confirmation, and triggers A1/A2** |
| Shift-Cmd-W | close window | close window | close window | nothing |
| Opt-Cmd-W | close other tabs | close all panes in tab | close tab | nothing |
| Cmd-Q | asks if processes run | asks | asks | **quits at once** |
| Cmd-1..9 | - | not in its menu nib (I believe tab N by preference) | go to tab | nothing |
| Shift-Cmd-[ ] | - | previous/next tab | previous/next tab | nothing |
| Ctrl-Tab / Ctrl-Shift-Tab | next/previous tab | cycle tabs | next/previous tab | **sends Tab / Shift-Tab to the shell** |
| Cmd-[ ] | - | previous/next pane | previous/next split | nothing |
| Opt-Cmd-arrows | bookmarks (up/down) | pane in direction | split in direction | nothing |
| Shift-Cmd-Enter | Return without a mark | maximize pane | zoom split | **submits the line** |
| Cmd-Enter | mark + Return | full screen (documented) | full screen | **submits the line** |
| Shift-Cmd-T | show tab bar | undo close | undo close | nothing |
| Cmd-K | clear to start | clear buffer | clear screen | **nothing** (probably the most missed) |
| Shift-Cmd-K | new remote connection | clear scrollback | - | nothing |
| Cmd-L | clear to previous mark | clear to start of selection | - | nothing |
| Cmd-G / Shift-Cmd-G | find next/previous | same | same | nothing (Enter / Shift-Enter in the box) |
| Cmd-E | find selection | same | same | nothing |
| Cmd-J | jump to selection | same | same | nothing |
| Cmd-Up / Cmd-Down | previous/next mark | scroll one line | previous/next prompt | nothing |
| Shift-Cmd-Up / Down | alternate screen | previous/next mark | previous/next prompt | nothing |
| Shift-Cmd-A | select between marks | select last command's output | - | nothing |
| Cmd-Home / Cmd-End | top / bottom | same | same | **types `9H` / `9F`** |
| Cmd-PgUp / PgDn | page up/down | same | same | **sent to the shell**; Shift-PgUp/PgDn does scroll |
| Opt-Left / Right | word left/right | with Natural Text Editing (NTE) | word left/right | **types `3D` / `3C`** |
| Cmd-Left / Right | - | line start/end (NTE) | line start/end | nothing |
| Cmd-Backspace | - | delete line (NTE) | delete line (`^U`) | **deletes one character** |
| Opt-Backspace | - | delete word | not checked | works (`ESC DEL`) |
| Opt-Fwd-Delete | - | delete word forward (NTE) | not checked | sends `ESC[3;3~` |
| Opt-B/F/D/. as Meta | Opt-Cmd-O toggles it | setting | on for US layouts | types `∫ƒ∂≥`; no setting |
| Option-click | moves cursor | same | same | **works** (xterm `altClickMovesCursor`) |
| Option-drag | rectangle | not checked | not checked | **works** |
| Double/triple click, Shift-click extend | yes | yes | yes | **works** |
| Shift-Cmd-double-click | select path/URL | quad-click smart select | right-click selects URL | nothing extra |
| Shift-Cmd-V | paste selection | same | same | nothing |
| Ctrl-Cmd-V | paste escaped | Advanced Paste (Opt-Cmd-V) | - | nothing |
| Opt-Shift-Cmd-C / Opt-Cmd-C | copy plain | copy with styles | - | nothing |
| Cmd-, | settings | settings | opens config | **nothing**; should open config.json |
| Cmd-S / Shift-Cmd-S | export text / selection | save selection / arrangement | - | nothing (PDF only) |
| Cmd-P | print | print | - | nothing |
| Cmd-R / Opt-Cmd-R | mouse reporting / soft reset | reset | - | nothing: no way to un-wedge a garbled terminal |
| Cmd-. | sends Ctrl-C | - | - | nothing |
| Cmd-I / Shift-Cmd-I | inspector / edit title | edit session / broadcast to all | Opt-Cmd-I: inspector | nothing |
| Shift-Cmd-N / Shift-Cmd-O | new command / - | - / open quickly | - | nothing |
| Shift-Cmd-P | - | - | command palette | nothing |
| Shift-Cmd-H, Cmd-; , Cmd-/ | - | paste history, autocomplete, find cursor | - | nothing |
| Shift-Cmd-C | show colors | copy mode | - | nothing |
| Cmd-` | next window | next window | same | should be native; unchecked. The Window menu may not list windows, as Tauri builds a plain "Window" submenu |
| Cmd-Z | undo typing | undo | undo close | menu sends `undo:` to the web view; harmless at best [infer] |

| Gap | Who does it well | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| B1 Real menu bar | iTerm2, Terminal, Ghostty: every action is in a menu, so it's discoverable, searchable in Help, and rebindable in System Settings > Keyboard | Tauri default; no New Window, Find or Settings item; Help is empty | H | S | Own `tauri::menu` with `on_menu_event`; share one action table with keys and palette. Keep `WINDOW_SUBMENU_ID` / `HELP_SUBMENU_ID` |
| B2 Option as Meta | Ghostty: on for US layouts, left/right separately; iTerm2 per profile | xterm `macOptionIsMeta` false, no setting | H | S | Config key + `term.options.macOptionIsMeta`. Left-only needs `e.location` / `getModifierState` tracking |
| B3 Cmd text-editing keys | iTerm2 Natural Text Editing preset; Ghostty sends Ctrl-A/E/U for Cmd-Left/Right/Backspace and `ESC b`/`ESC f` for Option-Left/Right by default | see table | H | S | ~8 `keyBindings` rows; on by default |

## C. Tabs, splits, windows

**One web view with many terminals, or many web views?**

| | One web view, many xterm instances | One web view per tab/split |
|---|---|---|
| Native macOS tabs | no: draw the bar yourself | yes: one window = one tab |
| Cmd shortcuts in page JS | yes | yes for whole windows. **No for child web views**: wry's `performKeyEquivalent` returns NO for children, so JS never sees Cmd keys (wry `wry_web_view.rs:44-56`); Tauri's `Window::add_child` is behind the `unstable` feature |
| Drag a pane between tabs | easy in one window (move a DOM node) | hard |
| Drag between windows | needs pty re-routing plus replaying the buffer (addon-serialize) | windows move whole |
| WebGL | WebKit keeps 16 active contexts per page and recycles the least recently active ([source](https://raw.githubusercontent.com/WebKit/WebKit/main/Source/WebCore/html/canvas/WebGLRenderingContextBase.cpp)): load WebglAddon only for visible panes | no practical limit |
| CPU | one JS thread parses and draws all; a flood in one pane stalls the others [infer] | isolated |
| Memory | cheap per pane | extra WebKit overhead each; not measured |
| Change to this code | large: `term` is a page global (~90 `term.` uses in 4 files), plus module state in automath.js, links.js, pdf.js | small |

**Recommendation:** (1) native tabs now, since a tab is just today's window: days, not weeks. (2) Then turn `renderer/automath/links/pdf` into a
per-terminal object, and build splits as many xterms in one web view. (3) Not child web views. Drawn tabs become possible after (2), and are needed for Linux.
Before (2), every new feature that adds page-global state makes it more expensive.

| Gap | Who does it well, and the detail | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| Tabs | Ghostty: native tabs, inline rename on double-click, tab colors, middle-click close, close-to-the-right | none; one window per shell | H | M (macOS native) | `tabbingIdentifier` in tauri.conf.json (without it Tauri disables tabbing) + objc2 `addTabbedWindow_ordered`, `selectNextTab`. The bar's "+" needs `newWindowForTab:` on the responder. Linux has none: L with drawn tabs |
| Splits | Ghostty/iTerm2: Cmd-D, directional focus, drag dividers, double-click to equalize, dim inactive panes | none; tmux only | H | L | The refactor above; layout tree in CSS grid/flex |
| Zoom a split | iTerm2 Shift-Cmd-Enter; Ghostty keeps zoom while navigating (`split-preserve-zoom`) | none | M | S after splits | CSS |
| Layouts | kitty: 7 (Tall, Grid, Stack...), one key cycles | none | L | M | Splits plus "equalize" is enough |
| Drag to rearrange | Ghostty 1.3+: grab handle at the top of a split, drop-side preview, undoable | none | M | M after splits | Pointer events in one web view |
| Move pane to tab/window | Ghostty `move_tab_to_new_window`, kitty detach | none | M | native tabs: S; splits across windows: L | Needs ptys keyed by session id, not window label (`Session`, rs) |
| Broadcast input | iTerm2: to tab/all, with a visible background pattern | none | L | S after splits | Loop over writers; show an unmissable indicator |
| **New window/tab in the same directory** | Ghostty: separate setting for window, tab, split. On macOS the kernel knows a process's cwd without shell help | always `$HOME` (rs `cmd.cwd(home)`) | **H** | S | OSC 7 if seen; else cwd of the foreground pid via `proc_pidinfo(PROC_PIDVNODEPATHINFO)` / `/proc/<pid>/cwd`. Works today with no shell integration |
| New window keeps font size | Ghostty `window-inherit-font-size` | resets to config | L | S | Pass in `new_window` |
| **Window title** | everyone | always "mathterm": `onTitleChange` is used only to pause auto-math (ui/automath.js:855) | **H** (Cmd-`, Dock, Mission Control, Window menu are useless with 5 windows) | S | `set_title` from `onTitleChange`; fall back to cwd + foreground process name. Clear stale titles when the program exits |
| Proxy icon, Cmd-click path in title | Terminal, Ghostty | none | L (delight) | S | objc2 `NSWindow.setRepresentedURL` with the cwd |
| Unsaved/busy dot in the close button | Terminal-style `documentEdited` | none | L | S | `setDocumentEdited(true)` while a program runs or the PDF is dirty |
| Bell | Ghostty default: bell in title, one Dock bounce, badge, no sound | BEL does nothing: no `onBell` ([ran] the event fires in headless) | H | S | `term.onBell` → `request_user_attention`, `set_badge_count`, title mark until focused |
| Activity / output in background tab | iTerm2, kitty | none | M | S with tabs | Title prefix |
| Progress | Ghostty/WezTerm/iTerm2: OSC 9;4 | swallowed silently [ran] | M | S | `@xterm/addon-progress` 0.2.0 + `set_progress_bar` (Dock) |
| Agent status | kitty 0.50 shows OSC 7501 (working / blocked / done / failed) in tabs | none | M, a timely one | S | `@xterm/addon-program-status` 0.1.0 (new) |
| Remember window size/position | Terminal, iTerm2 | always 80x25, centered | M | S | `tauri-plugin-window-state` 2.5.1; must cooperate with `sizeToCells` / `centerLaunchWindow` |
| Size in cells while resizing ("120x40") | iTerm2, kitty | none | L (delight) | S | `flash()` in `refit` |
| Snap resize to cells | Terminal; Ghostty option | leaves a partial-cell margin | L | S | objc2 `setContentResizeIncrements` |
| Instant (non-native) full screen | iTerm2, kitty, Ghostty option | native only | M | S-M | `set_simple_fullscreen`; not compatible with native tabs [infer] |
| Always on top / all Spaces | iTerm2 | none | L | S | `set_always_on_top`, `visible_on_all_workspaces` + menu item |
| tmux control mode (`-CC`) | iTerm2's signature feature: tmux windows as native tabs | none | M | L | After splits. A real differentiator, since users here live in tmux |

## D. Session lifecycle

| Gap | Who does it well, and the detail | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| D1 **Confirm close when something runs** | Ghostty: silent at a prompt, asks otherwise; 1.4 adds "Review Windows..." on quit, which also covers minimized windows | none for Cmd-W, the red button or Cmd-Q | **H** | S (close), M (quit) | Close: `CloseRequested` + `prevent_close` when `process_group_leader() != shell pid` ([ran] differs while a command runs). Don't ask when the shell itself exited (rs calls `window.close()` then). Quit: the predefined Quit item is `terminate:`, and tao 0.37.2 implements no `applicationShouldTerminate`, so `ExitRequested` can't stop it [read]: use a custom Quit item. Dock > Quit and logout then still bypass it unless the delegate method is added with objc2. `tauri-plugin-dialog` 2.9.0 |
| D2 Undo close | Ghostty: the closed terminal keeps running for `undo-timeout` (5 s); iTerm2 the same, Shift-Cmd-T | none | H (delight) | S | On close, `hide()` the window and really close after 5 s. Very cheap with one web view per window |
| D3 Session restore | iTerm2: layout, cwd and scrollback after quit, and shells that survive an app crash; kitty 0.50 `restore_session_after_logout`; Terminal Resume | none | M | M: windows + cwd + scrollback. L: live shells | `@xterm/addon-serialize` 0.14.0 text + a JSON of windows. Live shells need ptys in a separate server process |
| D4 Saved arrangements / startup layout | iTerm2, kitty session files | none | L | M after tabs/splits | Same JSON as D3 |
| D5 Keep the app running with no windows | macOS norm; Ghostty default off on Linux only | quits after the last window | M | S | `prevent_exit` when `code` is None; new window on `RunEvent::Reopen`. Needs `.build()?.run(callback)` instead of `.run()` |
| D6 Restart shell in place | iTerm2 "Restart Session" | none | L | S | With A7 |
| D7 Process name in the close dialog | "Closing will end: ssh, vim" | none | M (delight) | S | Existing `foreground` command |

## E. Shell integration

xterm.js 6 has no handler for OSC 7, 133, 9, 777 or 1337: they are swallowed. `registerOscHandler`, `registerMarker` and `registerDecoration` are enough for everything below ([ran] handlers and markers fire).
Apple's `/etc/zshrc` emits OSC 7 only when `TERM_PROGRAM=Apple_Terminal`; mathterm sets no `TERM_PROGRAM` of its own.

| Gap | Who does it well, and the detail | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| **Auto-injection** | kitty and Ghostty: zsh through `ZDOTDIR`, fish through `XDG_DATA_DIRS`, bash through POSIX mode + `ENV`. No user files touched; the variables are restored at once. macOS's own bash can't be injected (Ghostty) | none | **H**, unlocks the rest | M | Ship scripts in `resources` like `bin/mathterm-pdf`. VS Code's are MIT; kitty's are GPLv3, so don't copy those. Must survive a user's own ZDOTDIR, starship, p10k, `-l`. Fish 4 marks prompts itself |
| Jump between prompts | Ghostty Cmd-Up/Down, iTerm2, VS Code | none | H | S after injection | Marker per `133;A`; `scrollToLine` |
| Copy / select last output | iTerm2 Shift-Cmd-A; Ghostty Cmd-triple-click; VS Code gutter menu | none | H | S | Lines between C and D markers |
| Last output in a pager | kitty Ctrl-Shift-G | none | M | S | Temp file + new window running `less -R` |
| Exit status marks | iTerm2/VS Code: gutter dot, red on failure, click for a menu | none | M | S | `registerDecoration` + overview ruler. The gutter is only 4 px today (`#term` padding) |
| Duration | Warp, VS Code hover; "took 2m 14s" | none | M | S | Timestamps at C and D; show only past ~5 s |
| **Notify when a long command finishes** | Ghostty 1.3: only if unfocused, over 5 s, bell or notification; iTerm2 Opt-Cmd-A for one command | none | **H** | S | D marker + `tauri-plugin-notification` 2.8.1. Unsigned/ad-hoc builds may not get notification permission: unchecked |
| Sticky command header | VS Code, Warp, iTerm2 "Offscreen Command Line": click jumps to the command | none | M | M | DOM overlay like the auto-math layer; must hide in the alternate screen |
| Click to move the cursor | Ghostty 1.3: plain click at a prompt (`click_events`, `cl=line`) | Option-click only | M | S | xterm has the arrow-key logic behind Option-click; gate a plain click on being inside a prompt |
| No confirm at a prompt | kitty, Ghostty | n/a | M | S | D1's pid test already covers it; 133 handles odd shells |
| Clean prompt on resize | kitty/Ghostty: erase the prompt and let the shell redraw | xterm reflows it, so multi-line prompts can smear [infer] | M | M | On resize between A and C, clear from A down |
| ssh | kitty's ssh kitten; Ghostty 1.4 `+ssh` installs terminfo and forwards COLORTERM | none; `TERM=xterm-256color`, so ssh mostly works | L | M | YAGNI until there's a custom terminfo. Only shell integration over ssh is lost |
| Remote cwd | iTerm2: new tab over the same ssh, scp drag and drop | none | L | L | Skip |
| Command history popup | VS Code Ctrl-Alt-R, iTerm2 | none | L | M | fzf / atuin do this better |

## F. Selection, copy, paste, links, search

| Gap | Who does it well, and the detail | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| F1 Word separators | Ghostty `selection-word-chars`; iTerm2 smart selection knows URLs, paths, quotes, emails | xterm default `` ()[]{}',"` ``: `foo=bar`, `a\|b`, `x:12` select as one word. Not configurable | M | S | `wordSeparator` option + config key |
| F2 Copy on select | iTerm2; Ghostty 1.4: none/primary/clipboard/both | none | M | S | `onSelectionChange` + `copy`, debounced |
| F3 Trim trailing whitespace, join soft wraps | Ghostty `clipboard-trim-trailing-spaces` | **works**: xterm trims each row and joins `isWrapped` rows [read] | - | - | Gap: rows wrapped by tmux aren't joined. ui/links.js already has that logic for URLs; reuse it |
| F4 Copy as HTML / ANSI / Markdown | Ghostty 1.3 puts plain + HTML on the clipboard | plain only | M | S | `addon-serialize` `serializeAsHTML`; multi-format needs the clipboard plugin's `write_html` |
| F5 **Copy math as LaTeX, or as an image** | nobody: mathterm's own feature | overlays sit above the real cells, so a selection yields the source; the highlight under the math may be hidden [infer]. notes/plans.md says copying gives spaces: re-check | M | S-M | Right-click or Option-click an equation: Copy LaTeX / MathML / SVG. KaTeX already emits MathML |
| F6 Selection kept while output scrolls | iTerm2 | **works** (tracks trims); cleared on typing and vertical resize [read] | - | - | |
| F7 Selecting in mouse-reporting programs | Shift-drag (kitty, Ghostty) | impossible on macOS (A3) | H | S | A3 |
| F8 Right-click menu | Ghostty, iTerm2, Terminal: Copy, Paste, Search, Split, Open link | suppressed (js:74). xterm still selects the word under a right click | M | S | `tauri::menu` `popup_menu`; not when the program has the mouse |
| F9 **Drop files as escaped paths** | everyone. iTerm2: Option-drop uploads over ssh; Ghostty: drop on the Dock icon opens there | nothing happens (A11) | **H** | S | Listen to `tauri://drag-drop`, quote each path, `term.paste` |
| F10 Paste an image | Claude Code reads the clipboard itself on Ctrl-V, so text paste isn't enough for Cmd-V | Cmd-V with an image pastes nothing | M | S | Save as a temp PNG, paste its path (iTerm2 offers this over ssh) |
| F11 Paste safety | iTerm2/kitty/Ghostty warn on multi-line pastes at an unbracketed prompt | none | M | S | Security agent's area; same code path as F9 |
| F12 Paste history, paste escaped, paste slowly | iTerm2, Terminal | none | L | S | Skip all but "paste escaped" |
| F13 Middle-click paste | Linux norm; Ghostty `middle-click-action` | not set up; xterm relies on the browser, says so far only Chrome is known to work. X11 primary selection isn't written | H on Linux | M | `arboard` primary clipboard in Rust + `auxclick` |
| F14 Copy mode / vi mode | iTerm2 Shift-Cmd-C, WezTerm, Alacritty vi mode, kitty via pager | none | M | M | No xterm addon. `term.select` + own cursor overlay; ~200 lines |
| F15 **Hints / quick select** | kitty hints (`line`, `path:line`, hash, URL), WezTerm Quick Select: lowercase label copies, uppercase copies and pastes | none | M (H for keyboard users) | M | Overlay letters on regex matches. mathterm's overlay layer and links.js's row joining are most of it |
| F16 Open `file:line` | VS Code, iTerm2 semantic history, kitty | URLs only; `open_url` allows just https, http and mailto | M | M | Path link provider, resolved against the cwd (E, or the pid's cwd). Never run arbitrary schemes: call the editor with arguments |
| F17 Find: regex, case, whole word, all | iTerm2: Filter mode, search all tabs; Ghostty 1.3 shares the system find pasteboard | plain, case-insensitive; Enter / Shift-Enter; match count shown | M | S | The addon already has `regex`, `caseSensitive`, `wholeWord`: three toggles |
| F18 Cmd-F keeps the last search; seeds from the selection | Ghostty 1.4, macOS norm | last text stays; not seeded | L | S | |
| F19 Scrollback in `$EDITOR` / pager | kitty Ctrl-Shift-H, Ghostty | none | M | S | serialize → temp file → new window with `$EDITOR` |
| F20 Clear: Cmd-K | everyone | none | **H** | S | `term.clear()` keeps the prompt line ([ran]); skip on the alternate screen |
| F21 Scroll to bottom | Ghostty: on key press yes, on output off by default | matches (xterm `scrollOnUserInput`) | - | - | Add a "jump to bottom" button while scrolled up with new output |
| F22 Reset terminal | Terminal Opt-Cmd-R | none | M | S | `term.reset()` + SIGWINCH |
| F23 Save output to a file | Terminal Cmd-S | none | L | S | serialize + `tauri-plugin-dialog` |
| F24 Hide pointer while typing | Ghostty, Terminal | none | L (delight) | S | CSS `cursor: none` until mousemove |

## G. Launching and macOS / Linux integration

| Gap | Who does it well | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| `open -a mathterm <dir>`, folder on the Dock icon | Terminal, iTerm2, Ghostty | opens in `$HOME`; `RunEvent::Opened` ignored [read] | H | S | Handle `Opened` file URLs → `new_window(cwd)`. Dropping on the Dock needs `CFBundleDocumentTypes` `public.folder` in `src-tauri/Info.plist` |
| Finder "New Terminal Here" | iTerm2 has two Services | none | M | M | `NSServices` in Info.plist + objc2 `setServicesProvider`. A Finder Sync extension isn't practical here |
| CLI: `mathterm [dir]`, `-e cmd`, `--title` | all | `main()` reads no arguments. Linux `x-terminal-emulator -e` and `xdg-terminal-exec` need `-e` | H on Linux, M on macOS | M | `tauri-plugin-cli` 2.5.0 or clap; `start` takes an argv. Put the binary in the bundled `bin/` |
| Single instance | Ghostty 1.4 `+new-tab`, kitty `--single-instance` | macOS yes by default; Linux starts one process per launch | M | S | `tauri-plugin-single-instance` 2.5.5 forwards argv + cwd |
| Default terminal | Ghostty menu item, iTerm2 | not offered; no document types in Info.plist | M | S-M | Declare `public.unix-executable` with role Shell; objc2 `setDefaultApplicationAtURL`. Linux: `.desktop` `TerminalEmulator` category |
| **Quick / dropdown terminal** | iTerm2 hotkey window (pin, over full-screen apps, double-tap modifier), Ghostty (position, size, autohide) | none | H | M | `tauri-plugin-global-shortcut` 2.4.1 + borderless window + `visible_on_all_workspaces`. Over full-screen apps it needs an NSPanel (community plugin or objc2). Wayland: compositor/portal only |
| Dock menu | iTerm2: New Window, profiles | none; tao has no `applicationDockMenu` | L | S-M | Add the method to the delegate class with objc2 |
| URL scheme (`ssh://`, `mathterm://`) | iTerm2 | none | L | S | `tauri-plugin-deep-link`. Never run a command from a URL without asking |
| AppleScript | iTerm2 (large), Ghostty 1.3 preview; Raycast/Alfred use it | none | M | L | `.sdef` + Cocoa scripting from Rust. A small CLI or socket is far cheaper |
| App Intents / Shortcuts | Ghostty | none | L | **very hard**: needs a Swift target whose metadata Xcode extracts | Skip |
| Services: send selection out | Terminal | the Services menu exists; whether the web view offers the xterm selection is unchecked | L | S | |
| Settings: Cmd-, | all | none | M | S | `open` the config file, creating a commented default |
| Secure keyboard entry | Terminal, iTerm2, Ghostty (auto at password prompts) | none | M | S | Security agent |
| Emoji picker, dictation | native | should work through the text area; `Ctrl-Cmd-Space` item missing from the menu | L | S | muda `EmojiAndSymbols` |
| Handoff, Touch Bar, Print | Terminal | none | L | - | Skip |

## H. Power features: copy or skip

| Feature | Verdict |
|---|---|
| Command palette (Ghostty Shift-Cmd-P, kitty, WezTerm) | **Copy.** M/S once B1's action table exists; makes auto-math and themes discoverable |
| Undo close, notify on finish, quick terminal, hints | **Copy** |
| Instant replay (iTerm2 Opt-Cmd-B) | Later. Dev builds already record output (js:223-245), so a replay is close, but it costs memory all day |
| Triggers (iTerm2: regex → highlight/notify) | Later, two actions only: highlight and notify |
| Profiles (iTerm2) | Light version: config sections chosen by `mathterm --profile` |
| Password manager | **Skip.** Use the system's or 1Password's CLI |
| Captured output, coprocesses, badges, toolbelt, floating panes, built-in browser | **Skip** |
| Warp blocks | Copy the useful half with OSC 133: select/copy one command's output, sticky header, red mark on failure |
| Warp's input editor, iTerm2 Auto Composer | **Skip.** Replaces zle, fights every shell plugin and vi mode |
| AI chat | **Skip.** Users run Claude Code inside the terminal; being the best place to run it (math, OSC 7501, image paste, notify) is the better bet |

## I. Architectural blockers

1. **One terminal per page.** `term` and its helpers are globals. Splits, drawn tabs, undo-close of a split and moving panes all wait on a per-terminal object.
2. **Ptys are keyed by window label** (`Session`, rs). Moving a pane needs a session id, with output routed to whichever window owns it.
3. **Child web views don't deliver Cmd keys to JS** (wry), so web-view-per-split is out.
4. **Quit can't be intercepted** through Tauri events with the predefined Quit item.
5. **Background tabs keep drawing**: `backgroundThrottling` is disabled and occlusion detection is turned off (rs `refocus_webview`). Fine for a few windows, costly with 20 tabs. Ghostty 1.4 cut 20 hidden tabs from about 385 to 18 MiB by releasing GPU memory: drop WebglAddon in hidden tabs.
6. App Intents need Swift tooling. AppleScript is possible but slow to build.

## J. Unverified

- Nothing was checked in the running app: A1/A2 in the GUI, whether unhandled Cmd keys beep, Cmd-`, the Window menu's window list, Services with a selection, emoji picker.
- Anything on Linux (A8, F13, single instance).
- Memory per web view; whether an ad-hoc-signed build may post notifications.
- "not checked" cells in B: iTerm2's Cmd-1..9 is from memory, and Ghostty's remaining cells weren't read.
- From general knowledge, no source opened this session: quit confirmations in Terminal and iTerm2, iTerm2 shells surviving a crash, Alacritty vi mode, Raycast use of AppleScript, script licenses, some "all"/"everyone" cells.

## Sources

[Ghostty shell integration](https://ghostty.org/docs/features/shell-integration), [1.2](https://ghostty.org/docs/install/release-notes/1-2-0), [1.3](https://ghostty.org/docs/install/release-notes/1-3-0), [1.4](https://ghostty.org/docs/install/release-notes/1-4-0),
[Config.zig](https://raw.githubusercontent.com/ghostty-org/ghostty/main/src/config/Config.zig) ·
kitty [shell integration](https://sw.kovidgoyal.net/kitty/shell-integration/), [overview](https://sw.kovidgoyal.net/kitty/overview/), [hints](https://sw.kovidgoyal.net/kitty/kittens/hints/), [changelog](https://sw.kovidgoyal.net/kitty/changelog/) ·
iTerm2 [shell integration](https://iterm2.com/documentation-shell-integration.html), [highlights](https://iterm2.com/documentation-highlights.html), [menus](https://iterm2.com/documentation-menu-items.html), [copy mode](https://iterm2.com/documentation-copymode.html), [hotkey window](https://iterm2.com/documentation-hotkey.html) ·
WezTerm [keys](https://wezterm.org/config/default-keys.html), [quick select](https://wezterm.org/quickselect.html) ·
[Warp blocks](https://docs.warp.dev/terminal/blocks/block-basics) · [VS Code shell integration](https://code.visualstudio.com/docs/terminal/shell-integration) · [Terminal.app shortcuts](https://support.apple.com/guide/terminal/keyboard-shortcuts-trmlshtcts/mac)

Test programs: `/private/tmp/claude-501/s/154263879037/scratchpad/swarm/4-ux/` (`ptytest/` close behavior, `kb/run.ts` key mapping, `kb/zshkeys.py` shell reaction, `hl/t.js` xterm hooks, `web/nib.py` iTerm2 menu keys).
