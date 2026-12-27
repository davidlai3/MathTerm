# Gap analysis: mathterm v0.2.0 against kitty, iTerm2, Ghostty, WezTerm (2026-12-24)

Merged from eight research reports in this folder (every gap, evidence, sources, "how").
**Don't push this folder until the security fixes in 0.2.1 are released: it describes unpatched holes, and the repo is public.**

Status: **[checked]** = re-checked in the code or by running it while merging. Everything else is as reported by one
agent; its report says whether it was run, read or inferred. Nothing was run in the real app window or on Linux.
Effort: S < 1 day, M = days, L = weeks.

## Conclusions

1. **Engine: keep Tauri + xterm.js.** Parsing (86-349 MB/s) and the pty path aren't the limit. Input latency was never
   measured: do that before any engine decision. If it must change, use libghostty-vt (1.0 since 2026-11, MIT, C ABI) for
   terminal state and keep drawing in the webview, because a native grid puts the KaTeX overlay at risk.
2. **Position: "the terminal that typesets math: Claude Code, nvim, anything".** "A better kitty" gives nobody a reason
   to switch. General-purpose quality is the entry fee, not the pitch.
3. **Main threat:** agents convert LaTeX to Unicode themselves (Codex, Gemini CLI, Antigravity, OpenCode, Pi), so
   `$..$` never reaches the screen. Claude Code is the main holdout. nvim, files and the PDF loop are safer ground.
4. **Direct rival:** Folio (`lulu-loopp/folio-terminal`, Windows + macOS, 78 stars) typesets LaTeX in output and has tabs
   and splits. Its README mentions no Linux build and no nvim/tmux handling.

## 0.2.1: fix first (all S)

| Bug | Where | Fix |
|---|---|---|
| [checked] Math hides text: `echo "$\phantom{";touch PWNED;"}$"` is drawn with the command invisible. Also `\label`, `\def`, `%` | `automath.js` `katexHtml` | Keep the source for anything that can hide text |
| [checked] Paste containing `ESC[201~` leaves bracketed paste, so the rest runs | xterm 6.0 `Clipboard.ts:21`; `renderer.js:36,213` | One `pasteText()` that strips control characters, both platforms |
| [checked] Closing a window sends Enter + Ctrl-D: a half-typed command runs | portable-pty `unix.rs:393`; `main.rs:149` | Plain fd instead of `take_writer` |
| Closing a window leaves its programs running; memory grows without limit if they print | `main.rs:160-176`, `Destroyed` handler | SIGHUP on close, reader stops when closed |
| [checked] `lineHeight: 0.9`, `scrollSensitivity: -1` (also a `null` config): no shell, no message | `renderer.js:195-198,267-270` | `try` per option; always call `start`; show errors, including a failed shell start |
| Auto-math can stay paused after nvim (title pop is off) | `automath.js:855` | `windowOptions: { pushTitle: true, popTitle: true }` |
| Macro bombs (~0.5 s per scan), cache never trimmed | `automath.js:21,199` | `maxExpand`, `maxSize`, length limit, cap `htmlCache` |
| Math links are real anchors that could navigate the window (inferred) | `automath.js:206` | No anchors; `on_navigation` allowlist |
| [checked] `mailto:` OSC 8 links never open; `HTTPS://` links refused | `renderer.js:15`, `open_url` | `allowNonHttpProtocols`; lowercase the scheme |
| README's "right-click, Open" no longer works on macOS 15+ (reported) | `README.md` | System Settings > Privacy, or the `xattr` line |

## One-liners and near one-liners with outsized effect

| Gap | Fix |
|---|---|
| [checked] Emoji are 1 cell wide, families split | `@xterm/addon-unicode-graphemes` |
| [checked] No `COLORTERM`: nvim and tmux drop to 256 colors | `cmd.env("COLORTERM", "truecolor")`, plus `TERM_PROGRAM` and `TERM_PROGRAM_VERSION`; clear inherited ones |
| [checked] Shift-Enter submits in Claude Code | Send `ESC CR` now; kitty keyboard protocol with xterm 6.1 (untested in Claude Code) |
| [checked] Can't select text in tmux/nvim with the mouse on macOS | `macOptionClickForcesSelection: true` (costs Option-drag column select; consider Shift-drag instead) |
| Option-Left types `;3D`, Option isn't Meta | Bindings for word/line movement and delete; `macOptionIsMeta` as an option |
| Cmd-K, Cmd-G, Cmd-, do nothing; Cmd-Enter submits | Bindings; swallow unknown Cmd keys |
| [checked] Scrollback fixed at 1,000 lines | `scrollback: 10000`, **after** capping the fence lookback (`automath.js:363`), which reads all of it every frame |
| New windows always open in `$HOME` | cwd of the foreground pid |
| [checked] Title always "mathterm", bell ignored | `onTitleChange` to the window; `onBell` to dock bounce |
| tmux drops undercurl, OSC 8, synchronized output | Extended terminfo under the same name + `TERMINFO` |
| WebGL never comes back after a context loss | Retry instead of staying on the slow renderer |
| Antigravity converts math itself | Set `AGY_CLI_DISABLE_LATEX`; document Codex `tui.rendering.math = false` |

## Big gaps, in order

| # | Gap | Effort | Notes |
|---|---|---|---|
| 1 | Developer ID signing, notarization, entitlements, usage strings | S + account | $99/yr. [checked] Homebrew disabled Alacritty's cask on 2026-09-01 for failing Gatekeeper |
| 2 | Confirm close/quit when something runs, naming it ("Closing will end: ssh, vim") | S | Cmd-Q needs a custom menu item |
| 3 | Installed fonts measured wrong in WebKit ([checked] upstream #6442 open) | M | Load font bytes from Rust into `FontFace` |
| 4 | Bundled font, Nerd Font symbols, better default theme, light/dark pair | S-M | Default blue and red are about 2.8:1 on the background |
| 5 | Config: ~40 options, live reload, line-numbered errors, "did you mean", keybindings | M | `key = value` with Ghostty's names: its themes and configs then load as they are |
| 6 | Tabs | M on macOS | Native tabs: a tab is just today's window |
| 7 | Shell integration (OSC 7 / 133), auto-injected | M | Unlocks prompt jumps, copy last output, exit marks, sticky header |
| 8 | Notifications: long command done, OSC 9/777/99, OSC 7501 agent status, 9;4 progress | S-M | Only when unfocused and over ~5 s |
| 9 | Auto-update, crash log, recovery after a webview crash | M | Losing the updater key strands installs |
| 10 | IME / dead key / dictation bugs in WebKit | M | One capture-phase shim; four open upstream issues |
| 11 | Linux on real hardware, desktop entry, NVIDIA guidance, CI image | M | `ubuntu-22.04` runners retire 2027-04-17 |
| 12 | CLI: `--version`, `-e`, `--working-directory`, `open -a mathterm dir` | S | Needed to be a default terminal |
| 13 | Splits | L | Blocked by the page-global `term` |
| 14 | Inline images (sixel, iTerm2, partial kitty) | M | Needs `wasm-unsafe-eval` in the CSP |
| 15 | Quick terminal, hints, command palette, copy mode | S-M each | |
| 16 | Screen reader support | S switch, L properly | Terminal text is invisible to VoiceOver today |
| 17 | Ligatures, opacity/blur, pixel scrolling | M each | Opacity needs holes cut under the overlays |

## Refactors that unlock the rest

1. **One action table** (name, default key, function) for keys, menu, palette, config and remote control.
2. **A terminal object instead of the global `term`** (~90 uses in 4 files): needed for splits.
3. **One "what does this cell look like" module**: colors, contrast, faint, OSC 10/11, ligatures and selection are done
   twice, once by xterm and once by the overlays. Selection is invisible over math because of this.
4. **pty code in its own module with tests** for close, exit and failure. Nothing covers it today.

xterm 6.1 (beta) brings the kitty keyboard protocol, paste cleaning, braille/legacy glyphs and mode 2031. It also removes
`coreMouseService`, so the wheel handler (`renderer.js:57`) would silently fall back to jumpy tmux scrolling.

## Small details

- **Only mathterm can do these:** hold a key to peek at the LaTeX under all math; click an equation to enlarge it or copy
  LaTeX / MathML / SVG; letter hints on equations; `math-macro = \RR=\mathbb{R}` in the config; `\ce{}` chemistry.
- **Window:** "120x40" while resizing; no jump at launch; titlebar in the theme's color; padding that takes nvim's
  background; even padding; unfocused splits dimmed; proxy icon for the cwd; pointer hides while typing; undo close.
- **Shell:** drop a file to get its escaped path; paste an image to get a temp file's path; Shift-Cmd-A selects the last
  output; `clear` keeps the screen in scrollback; scrollback in `$EDITOR`; "[exited 1] Enter: restart".
- **Config:** Cmd-, creates a fully commented file; a theme picker that recolors your real screen; `explain font-size`.
- **Find:** regex, case and whole-word toggles (the addon has them); seed from the selection; keep the last search.
- **Trust:** indicator when secure input is on; link hover shows look-alike domains as punycode; "clipboard set by
  program"; permission prompts worded "A program running in mathterm would like to..."; local-only crash reports;
  "no AI, no login, no telemetry" in the README.

## Don't build

AI chat, accounts, telemetry, plugins or a scripting language, SSH manager, own multiplexer, Warp-style input editor,
native Windows, Flatpak/Snap, RTL, P3 color, a native renderer for its own sake.

## Roadmap

| Release | Contents | Gate |
|---|---|---|
| 0.2.1 | The fix-first table | pty and paste tests pass on macOS and Linux CI |
| 0.3 "works like a terminal" | One-liners, Mac keys, safe close, signing, own Homebrew tap | Opens on a fresh Mac without a workaround |
| 0.4 "mine" | Action table, config + live reload, fonts, themes, light/dark, updater, crash log | A kitty user can carry over font, theme and keys |
| 0.5 "daily driver" | Tabs, shell integration, notifications, IME shim, Linux on hardware | One other person uses it daily for two weeks |
| Small launch | A 20-second Claude Code / nvim clip to LaTeX, nvim and ML people | People still use it a month later |
| 0.6+ | Splits, images, quick terminal, hints: in the order users ask | esctest baseline in CI, 30 days without a hotfix |
| 1.0 | Website, option reference, wide promotion | All gates still hold |

## Open decisions

- Pay for the Apple Developer account ($99/yr)? It gates Homebrew, auto-update trust and most installs.
- Comment on kitty's content rendering spec (kitty PR #10578, open): programs send source text and the terminal renders it,
  with `math` as an example kind. mathterm could be a second implementation, but the spec may change or not merge.
