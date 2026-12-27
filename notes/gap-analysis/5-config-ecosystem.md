# 5. Configuration, theming, extensibility, documentation

Checked 2026-12-24 against mathterm v0.2.0 (338fcc5). Versions compared: Ghostty 1.4.0 (2026-10-27), kitty 0.51.1 (2026-11-23), Alacritty 0.17.0,
iTerm2 3.7.10, Windows Terminal 1.25.3551, WezTerm (last *stable* is still 20240203; `main` had a commit yesterday).

Evidence labels: **ran** = I executed it; **code** = read in the repo; **docs** = read in the vendor's docs, source or tracker; **inferred** = reasoning, not tested.
Scratch files: `/private/tmp/claude-501/s/154263879037/scratchpad/swarm/config-work/` (`cfg.js` config audit, `config.rs` parser prototype, `pt.py` tmux test, `contrast.py` theme test, `probe.js` xterm test).

## 1. Summary

1. **A wrong value in config.json can leave a window with no shell and no message.** Must fix before anything else here.
2. **Use Ghostty's `key = value` format**, parsed in Rust from one option table. It is the cheapest option, not only the nicest: an 85-line dependency-free prototype gives line numbers, "did you mean", includes, CLI overrides and `--docs`, and it read all 1,329 Ghostty-format theme files with no errors (ran).
3. **First extensibility surface: a `mathterm` CLI plus live reload.** Second: a small Unix-socket remote control. No plugin system, Lua or Python.
4. **Do not invent a math escape sequence.** kitty has an open spec PR for exactly this (OSC 8776, kind `math`), updated two days ago, and its author reports unpublished kitty and Ghostty prototypes. mathterm already has the renderer. This is both the biggest opportunity and the biggest threat to the project's one unique feature.
5. Documentation today is a 149-line README. Three working settings are missing from it.

## 2. Audit of the config code

Path: `config` (main.rs:349-353) reads the file to a string -> `applyConfig` (renderer.js:179-197) parses and applies -> `sizeToCells`, `centerLaunchWindow`, then `start` launches the shell (renderer.js:265-270).

### 2.1 What happens with bad input

**Ran**: the real `applyConfig` source against a real headless xterm 6.0, using the same promise shape as renderer.js:265-270.

| Input | Result |
|---|---|
| Missing file, `{}` | Defaults. Correct. |
| Syntax error, comment, trailing comma | 5 s toast with the parser's message, then all defaults. The message has line and column in V8 (Node); WebKit words its JSON errors differently and I could not check them. |
| **`"lineHeight": 0.9`** | **xterm throws "lineHeight cannot be less than 1". Shell never starts. No message.** |
| **`"scrollSensitivity": -1`** | **Same: throws, no shell, no message.** |
| **File contains `null`** | **Same: TypeError, no shell.** |
| `"columns": "wide"` | Inferred: NaN goes to `setSize` (renderer.js:278-282), Rust rejects it, no shell. |
| `"fontSize": "20px"` or `{}` | Font size becomes NaN. No message. |
| `"fontSize": 500` / `-5` | Clamped to 48 / 6. No message. |
| `"lineHeight": "tall"`, `"fontFamily": 42` | Stored as is in xterm's options. No message. |
| `"theme": {"background": "nope"}` | Stored as is; also written to the CSS variables. No message. |
| Unknown key (`font_size`) | Ignored. No message. |
| Unknown theme name | Toast listing the built-ins. Good. |
| `"renderer": "DOM"` | Ignored (WebGL is used). No message. |
| `"autoDetectIgnore": "*.tex"` (string) | `.map is not a function` in `ignoreMatch` (automath.js:862) on every check, so the ignore list silently stops working. |
| UTF-8 BOM | Whole file rejected. |
| Unreadable file, or `$MATHTERM_CONFIG` naming a missing file | Treated as "no config" (main.rs:352 `.ok()`). No message. |
| Two problems at once | Second toast replaces the first (`flash`, renderer.js:145). |

Root cause of the no-shell cases: `invoke('config').then(applyConfig, () => applyConfig(''))` (renderer.js:267). The second handler covers a failed `invoke`, not an exception inside `applyConfig`, and the chain ending in `start` has no `catch`. `notes/architecture.md` says a broken file "shows an error in the status bar instead of failing"; that is only true for JSON syntax errors.

### 2.2 Changing the config while running

Nothing happens until a new window opens. The file is read once per window, so a Cmd-N window gets the new settings while older windows keep the old ones.

`applyConfig` can't simply be called again:
- renderer.js:191 calls `useWebgl()` each time, which loads another addon.
- renderer.js:192-194 only assign when a key is present, so deleting a key does not restore its default.
- renderer.js:195-196 reset the user's current zoom.

xterm itself is not the obstacle: `scrollback`, `cursorStyle`, `cursorBlink`, `macOptionIsMeta`, `minimumContrastRatio`, `letterSpacing` and `fontWeight` all accept live changes (ran). `allowTransparency` must be set before `open()` (docs, xterm.d.ts).

### 2.3 Settings users expect that are hardcoded

| Setting | Now | Where |
|---|---|---|
| **Scrollback** | xterm's default, **1,000 lines** (ran). Ghostty just raised its default from 10 MB to 50 MB | not set in renderer.js:20-27 |
| Shell / command | `$SHELL -l` | main.rs:126-127 |
| Working directory | always `$HOME`; Cmd-N does not inherit | main.rs:128-130 |
| Environment variables, TERM | fixed | main.rs:131-142 |
| Close on exit / hold | always closes | main.rs:173-175 |
| Cursor style, blink, unfocused style | block, steady | not set, renderer.js:20 |
| Option as Meta | off | not set, renderer.js:20 |
| Font weight, bold weight, letter spacing | xterm defaults | not set, renderer.js:20 |
| Minimum contrast | 1 (off) | not set, renderer.js:20 |
| Bold as bright | on; the overlay code also assumes on | automath.js:114-115 |
| Word separators, copy on select, right/middle click | xterm defaults / none / blocked | renderer.js:74 |
| Smooth scroll, fast-scroll multiplier, scroll on input | xterm defaults | renderer.js:20 |
| Bell | nothing handles `onBell` | absent in ui/ |
| Screen-reader mode | off | not set, renderer.js:20 |
| Window padding | 4px | index.html:11 |
| Opacity, blur, decorations, title | none / native / "mathterm" | tauri.conf.json `windows` |
| Launch position, Cmd-N offset | centered, 24 px | renderer.js:295-304, main.rs:287 |
| Font size limits | 6 to 48 | renderer.js:171 |
| Find highlight colors | `#d08770`, `#6b5a24` | renderer.js:114-116 |
| UI font | 12px -apple-system | index.html:30,34 |
| Every keybinding | code | renderer.js:201-221, automath.js:936, pdf.js:239-250, main.rs:218 |
| Link modifier, URL pattern, allowed schemes, opener | Cmd/Ctrl; http(s); http(s), mailto; `open` | renderer.js:16, links.js:6, main.rs:360-363 |
| OSC 52 clipboard write | always allowed | clipboard.js:20, renderer.js:347 |
| Math on at start | on; the toggle is per window and not remembered | automath.js:9, 936 |
| Math delimiters | all four, always | automath.js:26-28 |
| KaTeX macros | only `\label` | automath.js:205 |
| Math size limits and growth | constants | automath.js:29, 38, 41, 45; renderer.js:316 |
| PDF poll interval, PDF keys, scroll step | 1000 ms, fixed | pdf.js:104, 246-249 |

### 2.4 Bugs found

1. **Bad value -> window with no shell, no error** (section 2.1). renderer.js:267, 270. Ran.
2. **Status bar and find box can be unreadable with light themes.** `applyTheme` sets their background to the theme's ANSI black and their text to its foreground (renderer.js:163-164). Of 358 light themes in iTerm2-Color-Schemes, **281 fall below 3:1 contrast**; GitHub Light Default is 1.0:1, invisible. 236 of 971 dark themes also fall below 3:1. Ran.
3. **Find matches are unreadable on light themes.** Fixed `#6b5a24` under the theme's foreground: 332 of 358 light themes fall below 3:1. renderer.js:115. Ran (color arithmetic, not a screenshot).
4. **App shortcuts die while the find box has focus.** `keyBindings` hangs only on xterm's key handler (renderer.js:246), and the find input handles only Esc and Enter (renderer.js:137-143). So Cmd-N, Cmd-F, zoom and Cmd-Shift-M do nothing there. Code.
5. `autoDetectIgnore` as a string throws repeatedly (automath.js:862). Ran.
6. Config read errors are swallowed (main.rs:352). Code.
7. `columns`, `rows` and `scrollSensitivity` work but are missing from the README (they are in notes/architecture.md). `$MATHTERM_CONFIG` too. Code.
8. `$XDG_CONFIG_HOME` is ignored (main.rs:351; already listed as open in notes/cross-platform.md). Code.
9. Zoom reset (Cmd-0) compares `e.key === '0'` (renderer.js:206). On AZERTY that key gives `à` unshifted. Inferred.

## 3. Gap table

| Gap | Who does it well, and the detail that makes it good | mathterm now | Impact | Effort | How, in this stack |
|---|---|---|---|---|---|
| **Config errors never break the window** | Ghostty: a dialog lists every error; Return reloads, Esc ignores (1.4). WezTerm: shows the error and uses defaults | Shell doesn't start, no message (2.1) | H | S | Today: `try` per option plus a `catch` that still calls `start`. Later: the Rust parser drops bad values |
| Errors with file, line, suggestion | Ghostty `+validate-config` | JSON syntax only | H | S | Prototype prints `bad.conf:2: unknown option font_size, did you mean font-size?` |
| Live reload | kitty 0.47+ reloads on save (0.1 s debounce); Alacritty, WezTerm and Warp too. Ghostty needs Cmd-Shift-, | None (2.2) | H | S-M | Rust thread checks mtimes of loaded files each second, emits `config`. Following symlinks matters for dotfile managers: kitty had this bug (#10066) and `stat` avoids it. `notify` crate if wakeups matter |
| Comments in the config | All but strict JSON; Windows Terminal uses JSON with comments | Comment = whole file rejected | H | S | New format |
| Core options (scrollback, shell, cwd, cursor, padding, option-as-meta...) | kitty documents 220 options and 108 shortcuts; Ghostty about 200 options | 9 keys | H | M | Most are one-line pass-throughs to `term.options`; list in 4.2 |
| Custom keybindings | See 4.4 | None | H | M | Table-driven replacement for `keyBindings` |
| Themes: count | iTerm2-Color-Schemes, 1,329 (Ghostty bundles it, WezTerm 1,001 listed, kitty 300+) | 2 (themes.js:3-22) | H | S | Read Ghostty theme files directly. All 1,329 as JSON: 318 KB, 108 KB gzipped (ran) |
| Theme licensing | The repo now has `licenses.yml` and `gen.py --redistributable` | n/a | M | S | Don't bundle everything: 582 entries are `unknown` (Dracula is one) and 18 `nonfree`. Bundle the redistributable set, let users drop any file in `themes/` |
| Light/dark theme pair | Ghostty `theme = light:A,dark:B`; kitty `*-theme.auto.conf` | None | H | S | `matchMedia('(prefers-color-scheme: dark)')` change event; works in both webviews. Also needs mode 2031 reports (protocol agent) |
| UI colors for any theme | Ghostty has `search-*` options | Bugs 2 and 3 | H | S | Derive with CSS `color-mix(in srgb, var(--bg) 88%, var(--fg))`; one line, always legible |
| Live theme picker | `ghostty +list-themes`: TUI preview, search, light/dark filter, `g`/`G`. `kitten themes` writes the choice for you | None | M | M | In-app overlay: arrow keys call `applyTheme` on the real terminal, Enter writes `theme =`. Better than a TUI because your own screen is the preview |
| Partial theme overrides | Ghostty: `background = ` beats the theme | Only by copying a whole theme object | M | S | Falls out of 4.3 |
| Color overrides by palette index 16-255 | Ghostty `palette = N=#...`, `palette-generate` | xterm has `theme.extendedAnsi`; automath's `palette()` ignores it (automath.js:96-105) | L | S | Pass through, and fix `palette()` with it |
| Print defaults with docs | `ghostty +show-config --default --docs`, paged; `+explain-config font-size` (1.4) | None | H | S | Same option table; prototype has `--docs` |
| "Open config" shortcut that creates a commented file | kitty Cmd-,; Ghostty template | None; user must create the folder and file | H | S | `cmd+,` action: write the `--docs` output commented out, then open in `$EDITOR` in a new window |
| Menu item for Settings | iTerm2, Ghostty | Tauri's default menu only (no `.menu(` in main.rs) | M | S | Tauri `Menu` API; add Settings and Reload |
| CLI overrides | Ghostty: every key is a flag. kitty `-o`, WezTerm `--config` | The binary reads no arguments (no `env::args` in main.rs), so `--version` opens a window | H | S | `--key=value` goes through the same `set()`; in the prototype |
| `--version`, `--help`, `-e cmd`, `--working-directory` | Everyone | None | H | S | Dispatch in `main()` before Tauri starts |
| List fonts / themes / actions / keybinds | `ghostty +list-{fonts,themes,keybinds,actions,colors}` | None | M | S | Themes, actions, keybinds from tables. Fonts: `font-kit`/`fontdb` crate, or `fc-list`; the webview can't enumerate fonts in WebKit |
| Missing font is reported | WezTerm `warn_about_missing_glyphs` | Silent fallback | M | S | Compare canvas widths against two generic fallbacks, or look up with `fontdb` |
| Includes, optional includes | Ghostty `config-file = ?x`; kitty `include`, `globinclude`, `${KITTY_OS}` | None | M | S | In the prototype |
| Per-OS config | kitty `${KITTY_OS}.conf`; Ghostty optional includes | None | M | S | `config-file = ?${os}.conf`, with `${os}` substituted. Skip conditionals |
| Per-directory / per-host profiles | iTerm2 automatic profile switching: user@host:path&job rules, scored, reverts when it stops matching | Only `autoDetectIgnore`, which already matches the foreground command | M | L | Needs OSC 7 and shell integration first. The useful 20%: a different background when the foreground command is `ssh prod*`; `foreground` (main.rs:298) already supplies it |
| Named profiles | iTerm2, Windows Terminal | None | L | M | Skip: `mathterm --config=FILE` covers it |
| Settings GUI | iTerm2 (searchable), Windows Terminal; **Warp's panel and `settings.toml` sync both ways** and it migrates old settings. Ghostty has none yet, only plans | None | M | M | The UI is HTML and the option table carries type, range and doc, so a form can be generated. Write back by replacing one line, which keeps comments. A real advantage over GPU-drawn terminals |
| Editor help for the config file | Windows Terminal's JSON schema gives completion in VS Code | None | L | S | `key = value` has no schema; ship a Vim/VS Code syntax later, or skip |
| Keybinds: unbind, sequences, chains, tables | Section 4.4 | None | M | M | Section 4.4 |
| `performable:` keys | Ghostty: Ctrl-C copies if there's a selection, otherwise goes to the shell | None | M | S | Action returns false -> key passes through. The current handlers already work that way |
| Global hotkey / quick terminal | iTerm2 hotkey window, Ghostty `global:`, kitty kitten, Windows Terminal `globalSummon` | None | M | M | `tauri-plugin-global-shortcut`; Wayland support is poor |
| Non-Latin layouts | kitty 0.47: falls back to the US key only when the pressed character is non-ASCII, so Dvorak is unaffected | `e.key` compare (renderer.js:11) | M | S | `e.code` fallback with the same rule |
| Physical keys | WezTerm `phys:`, Alacritty scancodes | None | L | S | `code:KeyT` = `KeyboardEvent.code` |
| Show what a key sends | `kitten show-key` | None | L | S | `mathterm show-key`, or a dev overlay |
| Command palette | Ghostty, kitty, Windows Terminal; shows the shortcut next to each action, so it teaches keys | None | M | S-M | Fuzzy list over the action table |
| Import from other terminals | Warp migrates its own old settings. I found no built-in importer from *other* terminals in the docs I read | None | M | S | With Ghostty's names, importing Ghostty is "load it, list what was ignored". kitty: a rename table of about 25 keys. iTerm2: colors, font and size via `plutil -convert json` |
| base16/base24 import | tinted-theming: 374 base16, 254 base24 schemes, MIT | None | L | S | Many already exist in Ghostty format; skip the parser |
| Remote control | `kitten @` (42 commands, JSON `ls`, match expressions, passwords); `wezterm cli`; `alacritty msg` | None | H | M | Unix socket, section 5 |
| AppleScript / Shortcuts | Ghostty 1.3+: windows, tabs, terminals, `perform action`. iTerm2 marks AppleScript deprecated in favor of Python | None | L | L | Needs an `.sdef` and Cocoa scripting under Tauri. Skip; `do shell script "mathterm @ ..."` works from both |
| URL scheme | iTerm2 | None | L | S | `tauri-plugin-deep-link`. Security-sensitive; skip |
| Scripting API / plugins | iTerm2 Python API, WezTerm Lua events, kitty kittens | None | L | L | Skip: large support cost, no users yet |
| User CSS | Hyper built its ecosystem on it | None, though the webview makes it easy | L | S | `custom-css = file`, documented as unsupported. CSP already allows inline styles and blocks remote loads |
| Triggers | iTerm2: regex or event -> about 30 actions (highlight, notify, run command) | None | M | M | Start with `highlight = regex=#color` via `registerDecoration`. Event triggers need shell integration |
| Command-finished notification | Ghostty `notify-on-command-finish = unfocused` + `-after`; kitty same | None | M | M | Needs OSC 133; `tauri-plugin-notification` |
| `kitten ssh`, `ghostty +ssh` | Copies terminfo and shell integration to the remote host | TERM is `xterm-256color`, so ssh already works without it | L | - | Skip. An advantage worth keeping |
| `kitten icat`, `diff`, `transfer`, `hints`, `clipboard` | Bundled, discoverable, work over ssh | Only `mathterm-pdf` | M | M | `hints` is the one to build (all links, paths and **equations** on screen get letter labels). For `icat`, support the kitty graphics protocol and people's tools work |
| Copy an equation's LaTeX by clicking | Nobody | Selection only | M | S | Overlays have `pointer-events: none`; put it in `hints` or on a modifier-click |
| KaTeX macros in config | Nobody; Obsidian needs a plugin | Fixed (automath.js:205) | M | S | `math-macro = \RR=\mathbb{R}`; clear `htmlCache` on change (automath.js:21) |
| Chemistry `\ce{}` | KaTeX's own mhchem extension | Not loaded | L | S | `katex/dist/contrib/mhchem.min.js`; add to the `vendor` script |
| Remembered math toggle | n/a | Resets in each window | L | S | `math = true` plus the `toggle_math` action |
| Reference docs | kitty: every option, plus protocol specs. Ghostty: one source generates website, man page, `--docs` | README, 24 lines on config | H | M | Generate from the option table |
| Man pages, shell completions | kitty, Ghostty, Alacritty | None | M | S | Generate both from the same table |
| Website | ghostty.org, sw.kovidgoyal.net | GitHub homepage field empty; description still says "macOS terminal" | M | S | GitHub Pages from `docs/`; the demo video is already the pitch |
| FAQ / troubleshooting | kitty's FAQ | 3 known gaps in the README | M | S | tmux, ssh, Claude Code, "why is this not typeset" |
| Release notes for users | Ghostty's are hand-written, with "adapt your config" sections | Auto-generated GitHub text | L | S | One paragraph and a screenshot per release |
| Security notes | Ghostty 1.4 lists its advisories | None | M | S | `SECURITY.md`; state OSC 52 and link policy |

## 4. Proposed design

### 4.1 Format

| Option | For | Against |
|---|---|---|
| Keep JSON | No work | No comments, one mistake loses everything, awkward for repeated keys |
| JSON with comments | About 20 lines | Still nested and quoted; no theme or CLI reuse |
| TOML | Familiar, highlighted; `toml` 1.2 is already in the dependency tree | Line numbers for *unknown keys* need spanned parsing; keybinds are verbose; themes need conversion |
| **`key = value`** | 85 lines, no dependency; line numbers free; the same syntax serves flags, themes and includes; **Ghostty theme files and most Ghostty configs load unchanged** | No schema support in editors; no nesting (not needed) |
| Lua | Most powerful | Large dependency, support burden, config can hang |

**Recommendation: `~/.config/mathterm/config`, `key = value`, with Ghostty's option names wherever the meaning matches.** Look in `$XDG_CONFIG_HOME` first.

Parse in Rust, not in the page: the CLI needs it without a webview, and shell, cwd, environment and opacity are needed before the page exists. One table (`key, kind, default, doc`) drives defaults, validation, `--docs`, man page, completions, reference page and settings form.

Prototype results (ran): 85 non-comment lines, no crates. A file with 7 planted mistakes gave 7 messages with line numbers and kept every valid line. It parsed 1,329 themes in 113 ms, so loading one is about 0.1 ms.

Rules:
- `#` comments on their own line. An empty value restores the default. List keys repeat.
- A bad value keeps the previous good value and adds an error. **The shell always starts.**
- A theme file may set colors only. Ghostty warns that its themes can set any option; avoid that.
- Order: defaults < theme < config and includes < flags.

### 4.2 Starter options (46)

Ghostty has the same name for most of these. mathterm-specific: `line-height`, `letter-spacing`, `font-weight*`, `bold-is-bright`, `bell`, `link-modifier`, `math*`, `renderer`, `remote-control`.

| Option | Default | Applies |
|---|---|---|
| `font-family` (repeatable) | `Menlo`, `DejaVu Sans Mono` | live |
| `font-size` | `14` | live, keeps zoom offset |
| `font-weight`, `font-weight-bold` | `normal`, `bold` | live |
| `line-height` | `1.2` | live |
| `letter-spacing` | `0` | live |
| `theme` | `default`; accepts `light:A,dark:B` | live |
| `background`, `foreground` | from theme | live |
| `cursor-color`, `cursor-text` | from theme | live |
| `selection-background`, `selection-foreground` | from theme | live |
| `palette` (repeatable) | from theme | live |
| `minimum-contrast` | `1` | live |
| `bold-is-bright` | `true` | live |
| `cursor-style` | `block` | live |
| `cursor-style-blink` | `false` | live |
| `scrollback-limit-lines` | `10000` (measure memory first) | live |
| `mouse-scroll-multiplier` | `1` | live |
| `copy-on-select` | `false` | live |
| `selection-word-chars` | xterm's | live |
| `right-click-action` | `none` (`paste`, `menu`) | live |
| `link-modifier` | `cmd` / `ctrl` | live |
| `clipboard-write` (OSC 52) | `allow` (`ask`, `deny`) | live |
| `clipboard-paste-protection` | `true` for multi-line without bracketed paste | live |
| `bell` | `visual` (`none`, `sound`) | live |
| `macos-option-as-alt` | `false` (macOS) | live |
| `command` | `$SHELL -l` | new windows |
| `working-directory` | `inherit` (`home`, path) | new windows |
| `env` (repeatable) | none | new windows |
| `wait-after-command` | `false` (closes the window) | live |
| `window-width`, `window-height` (cells) | `80`, `25` | new windows |
| `window-padding-x`, `window-padding-y` | `4` | live |
| `background-opacity` | `1` | new windows (`allowTransparency`) |
| `confirm-close-surface` | `true` while a program runs | live |
| `math` | `true` | live |
| `math-ignore` (repeatable) | `*.tex`, `*.sty`, `*.cls` | live |
| `math-delimiters` | `$ $$ \( \[` | live |
| `math-macro` (repeatable) | none | live |
| `renderer` | `webgl` | new windows |
| `keybind` (repeatable) | section 4.4 | live |
| `remote-control` | `false` | live |
| `config-file` (repeatable, `?` = optional) | none | live |

### 4.3 Reload

- Rust keeps the list of loaded files and polls their mtimes once a second (pdf.js:104 already polls this way). Changes are sent to every window, plus `cmd+shift+,` to force a reload.
- The page receives the **complete resolved config** and assigns every option, which fixes the "deleted key" problem. Call `useWebgl()` only if the renderer changed. Zoom is stored as an offset from `font-size`.
- Math: clear `htmlCache` when macros change, then `queueScan()`. Overlays already rebuild on cell-size changes.
- Errors: a panel, not a 5 s toast. It lists every message, stays until dismissed and closes itself once the file is valid.

### 4.4 Keybindings

```
keybind = mod+t=new_window            # mod = cmd on macOS, ctrl+shift elsewhere (today's `mod`, renderer.js:10)
keybind = ctrl+a>f=find               # sequence, 1 s timeout
keybind = performable:ctrl+c=copy     # only when there is a selection
keybind = code:KeyJ+mod=scroll:-10    # physical key
keybind = shift+enter=text:\x1b\r     # send bytes
keybind = mod+k=clear
keybind = chain=toggle_math           # adds an action to the previous line
keybind = mod+n=unbind                # give the key back to the program
keybind = clear                       # drop all defaults
```

Ghostty's syntax, so its docs and users' habits carry over. First actions: `copy paste find new_window close_window font_size:±N reset_font_size toggle_fullscreen toggle_math reload_config open_config copy_equation scroll:N scroll_to_top scroll_to_bottom clear text: ignore unbind`.

Matching: compare `e.key`, then `e.code` if the character is non-ASCII. Attach the handler to `window` in the capture phase, which also fixes bug 4. Skip key tables, `global:` and `all:` for now.

Limits of this stack: macOS menu shortcuts (Cmd-C, Cmd-V, Cmd-W, Cmd-Q) are taken by Tauri's default menu before the page sees them, so rebinding them means building the menu ourselves. Fn combinations need the AppKit monitor (main.rs:212). Both are workable.

### 4.5 Migration

If `config` is absent and `config.json` exists, translate its 9 keys, write `config`, rename the old file to `config.json.bak`, and say so once. About 30 lines. With 9 keys and few users, supporting both formats forever isn't worth it.

### 4.6 Order of work

| Step | Effort |
|---|---|
| 1. Shell always starts; type-check the 9 keys; fix UI colors, find colors, find-box shortcuts | S |
| 2. Rust option table and parser, migration, error panel, pass-through options | M |
| 3. Live reload, theme files, light/dark pair, bundled themes | S-M |
| 4. CLI: `--version`, `--help`, `config`, `themes`, `actions`, flags | S |
| 5. Keybinds and the action table, then a command palette on top | M |
| 6. Generated reference page, man page, completions | S |
| 7. Socket remote control | M |
| 8. Settings form, theme picker | M |

If only one thing is done: step 1. If it must stay cheap: steps 1-4, keeping hardcoded keys a little longer.

## 5. Extensibility: what to ship first

**First: the `mathterm` command.** `bin/` is already first on the `PATH` of mathterm's shells (main.rs:135-138), so it needs a small shim there and argument handling in `main()`.

```
mathterm --version | --help
mathterm [--key=value ...] [-e cmd ...]
mathterm config show [--default] [--docs] | check | edit | set KEY VALUE | explain KEY
mathterm themes [--light|--dark]    mathterm actions    mathterm keybinds
```

`mathterm config set theme Nord` plus live reload already gives scripts control of every window, with no new protocol.

**Second: remote control over a Unix socket.** `std::os::unix::net::UnixListener`, mode 0600, path in `$MATHTERM_SOCKET`, JSON lines.

```
mathterm @ ls | new-window [--cwd D] [-e cmd] | action NAME | set KEY=VALUE | send-text T | get-text [--scrollback]
```

- `action` reuses the keybinding table, so every feature becomes scriptable automatically.
- Socket only. Never accept commands from terminal output: kitty refuses this by default, and a file you `cat` must not control the terminal.
- `remote-control = false` by default. Alacritty's socket is on by default, but it can only create windows and change config; `send-text` is code execution.

**Skip for now:** AppleScript, Python, Lua, plugins, kitten-style apps.

## 6. Math as a public protocol

### 6.1 kitty is specifying this now

- [kitty #10474](https://github.com/kovidgoyal/kitty/issues/10474) (2026-09-14) proposed that programs send source text with a kind and the terminal renders it. kitty's maintainer first resisted, then wrote "In principle this is acceptable to me" and asked for a spec using an OSC number.
- [PR #10578](https://github.com/kovidgoyal/kitty/pull/10578), "Content rendering protocol spec", is **open, last updated 2026-12-22**: 944 lines, OSC **8776**, with `math` among its example kinds. The author reports unpublished prototypes in kitty and Ghostty, with Codex as a client.
- The maintainer's November review asks for real changes: a text fallback sent with the source, kind names with a URL and version (`github.com/x/y//barcode/qr_1`), glob queries, more font metrics. A November commenter argues against the whole idea because each kind has many dialects. **It may change a lot or never merge.**
- In 2021 the maintainer rejected rendering math in kitty itself ([#3346](https://github.com/kovidgoyal/kitty/issues/3346)), and the current design needs a renderer the user installs. **mathterm would be the terminal where `math` works out of the box.**

```
query:   ESC ] 8776 ; a=q:t=math:R=1 ESC \          reply: ESC ] 8776 ; a=q:R=1:s=OK:B=...:D=... ESC \
render:  ESC ] 8776 ; a=d:t=math:R=2:M=80:N=12 ; <base64 LaTeX> ESC \
reply:   ESC ] 8776 ; a=d:R=2:s=OK:i=42:c=8:r=2:w=..:h=..:b=.. ESC \
then the program prints c x r placeholder cells (U+10EEEE + diacritics, image ID as text color)
```

### 6.2 It fits this code

- `term.parser.registerOscHandler(8776, ...)`, the same call clipboard.js:21 uses. An unhandled OSC leaves the text untouched in xterm (ran).
- xterm stores the placeholders as width-1 cells with their diacritics intact (ran), so finding them is a scan like `findPdfRects` (pdf.js:24).
- Drawing reuses `makeOverlay`/`drawMath` with KaTeX. No image support is needed for `math` alone.
- Copying must return the source instead of the placeholders.
- Risk: the spec shares image IDs with the kitty graphics protocol, so coordinate with whoever adds images.

**tmux decides the design** (ran, tmux 3.7c, real pty):

| Mechanism | Through tmux |
|---|---|
| Custom OSC around the text (`begin`...`end`) | Dropped by default. With `allow-passthrough on` it arrives, but **at the wrong place** (cursor at 1;1), separated from its text. Unusable |
| Placeholder cells (OSC 8776) | The cells survive and carry the position. The request itself needs `allow-passthrough` |
| OSC 8 link with a custom scheme (`mathterm-tex:<base64>`) | Survives with default passthrough, once tmux has the `hyperlinks` feature |

A begin/end sequence, the obvious first idea, should therefore not be built.

### 6.3 Plan

1. **Now (S): document what already works.** A page "Math for program authors": print LaTeX verbatim with these delimiters, put display math on its own lines, don't unescape `\,` or `\\` inside math, and `MATHTERM=1` marks a mathterm shell. The variable exists (main.rs:132) but no user document mentions it. It isn't carried over ssh.
2. **Now (user's decision): comment on PR #10578 as a second implementer.** Useful points: KaTeX as a built-in renderer, baseline alignment for inline math, sizing in rows, a defined LaTeX subset for `math`. I posted nothing.
3. **When the kind syntax settles (M): implement `a=q` and `a=d` for `math`** behind `content-protocol = true`.
4. **If kitty rejects it:** publish the OSC 8 form as a small spec. Its cost: other terminals show an underlined link that opens nothing.

### 6.4 Command-line tools

- **`mathterm cat file.md`: skip for now.** Plain `cat` already typesets math here. It would only add Markdown styling, which `glow`, `bat` and `mdcat` do.
- **`mathterm tex '\frac12'` (S, after step 3):** a short script that queries, renders, prints placeholders, and prints the source on failure. It is the reference client other tools copy.
- **Rendering math in *other* terminals:** KaTeX produces HTML, so this needs a second renderer (MathJax SVG plus a rasterizer, as [pi-math](https://pi.dev/packages/@monotykamary/pi-math) does). A different product; skip.
- **A snippet for CLAUDE.md** asking for `$$...$$` on its own line and no Unicode math. It costs nothing and serves the main audience, given that Claude Code strips some backslashes (notes/plans.md).

### 6.5 Demand and competition

- Claude Code: [#44479](https://github.com/anthropics/claude-code/issues/44479), "LaTeX rendering support in terminal output", is open with 37 thumbs-up. [#63139](https://github.com/anthropics/claude-code/issues/63139) (19) was closed for inactivity.
- Google's Antigravity CLI added LaTeX rendering itself in [1.0.4](https://github.com/google-antigravity/antigravity-cli/releases/tag/1.0.4) (2026-06-01), with an off switch. **If agents render math themselves, screen detection matters less**, which is another reason to become the best host for a standard.
- I found no math rendering in iTerm2 3.7's release notes, Ghostty 1.4's notes, or Warp's 2026 changelog search results. Absence from search is weak evidence for Warp.

## 7. Delightful details worth copying or inventing

1. "Did you mean `font-size`?" on unknown keys (prototype has it).
2. `ghostty +explain-config font-size`: one option's documentation in the terminal.
3. Cmd-, creates a fully commented config the first time.
4. Theme picker that recolors your real screen, math included, as you press the arrow keys.
5. Ghostty's config error dialog: Return reloads, Esc ignores.
6. Command palette entries that show their shortcut.
7. **`math-macro = \RR=\mathbb{R}`**: your paper's macros work in every program's output.
8. **Hints for equations**: a letter on each equation; press it to copy the LaTeX.
9. The non-ASCII rule for key fallback, so Russian layouts work and Dvorak isn't broken.
10. An empty value means "default", so `--docs` output is itself a valid config.

## 8. Architectural blockers

- `applyConfig` is one-shot and additive; reload needs the rewrite in 4.3.
- Keybindings are closures spread over four files; user bindings, palette and remote control all need the single action table first.
- The app has no CLI entry point, and each launch is a separate process, so remote control needs a rule for picking an instance (`$MATHTERM_SOCKET`, else the newest).
- Per-host and per-directory settings, triggers on events and finish notifications all wait on shell integration (OSC 7, OSC 133).
- Rebinding macOS menu keys needs a custom menu.
- WebKit can't list installed fonts; that has to come from Rust.

None of these is a limit of xterm.js or Tauri. **Nothing in this area is impossible in the current stack**, and a settings form and theme picker are easier here than in a GPU-drawn terminal.

## 9. Not verified

- Nothing was run in the real app. The no-shell result comes from the real `applyConfig` code in Node; the window's appearance is inferred.
- `columns: "wide"`, the AZERTY zoom key, WebKit's JSON error wording, and light/dark events in WebKitGTK.
- Contrast figures are WCAG arithmetic on theme files, not screenshots.
- Memory cost of 10,000 scrollback lines (performance agent).
- OSC 8776: I read the spec and review; the prototypes are unpublished.
- Effort figures are estimates.

## Sources

Ghostty: [config](https://ghostty.org/docs/config), [reference](https://ghostty.org/docs/config/reference), [keybinds](https://ghostty.org/docs/config/keybind), [AppleScript](https://ghostty.org/docs/features/applescript), [1.3.0](https://ghostty.org/docs/install/release-notes/1-3-0), [1.4.0](https://ghostty.org/docs/install/release-notes/1-4-0).
kitty: [conf](https://sw.kovidgoyal.net/kitty/conf/), [mapping](https://sw.kovidgoyal.net/kitty/mapping/), [remote control](https://sw.kovidgoyal.net/kitty/remote-control/), [themes](https://sw.kovidgoyal.net/kitty/kittens/themes/), [changelog](https://sw.kovidgoyal.net/kitty/changelog/).
WezTerm: [config files](https://wezterm.org/config/files.html), [keys](https://wezterm.org/config/keys.html), [cli](https://wezterm.org/cli/cli/index.html), [color schemes](https://wezterm.org/colorschemes/index.html).
Alacritty: [config](https://alacritty.org/config-alacritty.html), [msg](https://alacritty.org/cmd-alacritty-msg.html).
iTerm2: [dynamic profiles](https://iterm2.com/documentation-dynamic-profiles.html), [profile switching](https://iterm2.com/documentation-automatic-profile-switching.html), [triggers](https://iterm2.com/documentation-triggers.html), [Python API](https://iterm2.com/python-api/), [downloads](https://iterm2.com/downloads).
Windows Terminal: [actions](https://learn.microsoft.com/en-us/windows/terminal/customize-settings/actions), [JSON fragments](https://learn.microsoft.com/en-us/windows/terminal/json-fragment-extensions), [schema](https://github.com/microsoft/terminal/blob/main/doc/cascadia/profiles.schema.json).
Warp: [settings](https://docs.warp.dev/terminal/settings/).
Themes: [iTerm2-Color-Schemes](https://github.com/mbadolato/iTerm2-Color-Schemes), [tinted schemes](https://github.com/tinted-theming/schemes).
