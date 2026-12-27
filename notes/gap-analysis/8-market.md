# 8. Market: why people choose, love, leave and complain about terminals

All figures fetched 2026-12-24. "+N" = 👍 reactions on the GitHub issue (discussions: upvotes). HN links are `news.ycombinator.com/item?id=<id>`, written `HN <id>`.
Tags: **[V]** read directly from the source or run; **[I]** my inference.

## 0. Bottom line

1. **"Widely used general-purpose terminal" is not realistic for a solo project now.** Tabs, splits, speed and defaults are free from Ghostty (65k stars), kitty, iTerm2 and, since 2026-12-03, Rex (Ghostty's author, VC-backed, free, ~140k beta invitations). libghostty 1.0 (2026-11-06) made a good native terminal core free, and many new agent terminals are built on it.
2. **The math wedge is real but narrow, and it is closing at the agent layer.** Codex CLI, Gemini CLI, Antigravity CLI, OpenCode and Pi all now turn LaTeX into Unicode themselves. A terminal that looks for `$...$` never sees the source. Claude Code is the main holdout.
3. **There is a direct competitor**: [Folio](https://github.com/lulu-loopp/folio-terminal) (Windows + macOS, from 2026-08) typesets LaTeX in command output, and also has tabs, splits, a hotkey window, agent status, file/PDF preview, winget and a Homebrew tap. 78 stars. README does not mention nvim or tmux handling, or Linux.
4. **Best wedge:** the terminal for people who read and write math (Claude Code + nvim/LaTeX + PDF + tmux), good enough at basics that nobody has to leave it. Not "another agent cockpit".

## 1. Adoption signals

### Homebrew cask installs [V] (formulae.brew.sh/api/analytics/cask-install, windows ending 2026-12-24)

| Cask | 365 d | 90 d | 30 d | Stars |
|---|---|---|---|---|
| ghostty | 393,636 | 76,402 | 20,034 | 65,456 |
| iterm2 | 336,238 | 94,563 | 43,136 | 18,404 |
| warp | 145,446 | 37,858 | 21,815 | 66,425 |
| cmux (since 2026-01) | 67,858 | 13,278 | 3,946 | 29,316 |
| kitty | 60,355 | 21,300 | 9,160 | 36,226 |
| wezterm (+nightly) | 38,581 (+6,985) | 4,568 (+1,368) | 933 (+393) | 30,071 |
| alacritty | 18,524 | **3** | **1** | 66,650 |
| tabby | 11,308 | 2,479 | 713 | 75,967 |
| wave | 9,824 | 1,086 | 231 | 22,871 |
| rex-app (since 2026-12) | 5,327 | 5,327 | 5,326 | closed source |
| rio | 3,395 | 902 | 296 | 7,847 |
| hyper | 2,343 | 309 | 64 | 44,714 (repo archived) |
| *for scale:* claude-code / codex | 1.41M / 2.00M | 443k / 1.28M | 293k / 516k | |
| *orca (agent app, own tap)* | 70,767 | 56,758 | 37,727 | 210,749 |

Reading it:
- **Stars don't predict use.** Tabby has 76k stars and 713 installs a month; Hyper 45k and 64. kitty has half of Tabby's stars and 13x the installs.
- **Alacritty fell from a five-figure year to 3 installs in 90 days** because Homebrew disabled its cask on 2026-09-01, reason `fails_gatekeeper_check` ([cask JSON](https://formulae.brew.sh/api/cask/alacritty.json)). Its maintainer refuses to notarize ([#4673](https://github.com/alacritty/alacritty/issues/4673), +80). **mathterm is also un-notarized, so it cannot be in Homebrew cask at all** ([policy](https://docs.brew.sh/Acceptable-Casks)).
- iTerm2 out-installed Ghostty in the last 30 and 90 days though not over the year. Cause unknown; both self-update, so brew counts are new installs, not users.
- Limits: opt-out telemetry, macOS-heavy, counts CI and reinstalls, misses direct downloads. No Windows data.

### Surveys
I found no trustworthy terminal-share survey. [One blog](https://moltamp.com/blog/what-terminal-developers-use-2026/) credits "Stack Overflow 2025" with Windows Terminal ~31%, iTerm2 ~22%, Terminal.app ~18%, Warp ~3%. A search of the survey's own technology page for those names found nothing. **Don't cite it.**

### mathterm and its niche
- mathterm: 6 stars; 1-5 downloads per macOS release ([releases](https://github.com/davidlai3/MathTerm/releases)). The problem today is reach, not a missing feature.
- Math-in-terminal tools are all small: TFormula 86 stars, Folio 78, claude-math 29, kbrianps/claude-latex-math 17. On HN, TFormula got 3 points (HN 49034258) and LaTerM 4 (HN 45310646).
- Adjacent audience is large: VS Code LaTeX Workshop 6.09M installs (cumulative); render-markdown.nvim 5,356 stars, markview.nvim 3,736; BasicTeX + MacTeX about 24.7k brew installs in 90 d; tectonic 12.7k.

## 2. Most-wanted features per tracker [V]

| Terminal | Top requests (reactions, state) |
|---|---|
| **Ghostty** issues | scrollback search [#189](https://github.com/ghostty-org/ghostty/issues/189) +1019 closed; tmux control mode [#1935](https://github.com/ghostty-org/ghostty/issues/1935) +526 open; clickable file paths [#1972](https://github.com/ghostty-org/ghostty/issues/1972) +221 closed; scrollbar #111 +171 closed; scrollback in state restore #1847 +132 open; background image #3645 +108; new tabs/windows inherit cwd #1392 +105 |
| **Ghostty** discussions | session manager [#3358](https://github.com/ghostty-org/ghostty/discussions/3358) 689; send input to all panes #3227 423; Windows #2563 358; cursor trail #4199 348; scripting API #2353 263; popup pane #3197 246; copy mode #3488 222; smooth scrolling #2355 149; named tabs #3709 140; keyboard hints #2394 108; vertical tabs #2549 79; **paste a screenshot from the clipboard #10478 61** |
| **WezTerm** | dropdown/hotkey window [#1751](https://github.com/wezterm/wezterm/issues/1751) +265 open; drag-reorder tabs/panes #549 +134 open; cursor trail #6492 +98 and #7387 +91; tmux control mode #336 +97 open; smooth scrolling #3812 +51; auto light/dark (CSI 2031) #6454 +32 |
| **Alacritty** | ligatures [#50](https://github.com/alacritty/alacritty/issues/50) +1031 open; sixel #910 +550 open; multiple windows #607 +492; scrollback #124 +441; font config #957 +262; scrollbar #775 +208; input latency #673 +186; tabs #3129 +87; notarization #4673 +80 |
| **Warp** | local models [#4339](https://github.com/warpdotdev/warp/issues/4339) +1238; tmux support discussion [#501](https://github.com/warpdotdev/warp/discussions/501) 929; own API key #2788 +514; **login required without a reason #900 +462**; use the shell's own completion #1811 +373; markdown tables #4739 +99; mermaid #7115 +79; LaTeX #9677 +17 open |
| **Windows Terminal** | quake dropdown [#653](https://github.com/microsoft/terminal/issues/653) +805; "open here" in file manager #1060 +673; emoji #190 +567; **new tab in same directory #3158 +535**; sixel #448 +524; tab tear-off #1256 +326; restore session #766 +254; tmux control mode #3656 +224 open |
| **kitty** | daemon/sessions #391 +87; text sizing #8226 +63; pixel scrolling #1123 +46; config reload #1292 +45; background image #163 +38; search #718 +36 |
| **iTerm2** (GitLab) | **disable all AI features [11475](https://gitlab.com/gnachman/iterm2/-/issues/11475) 187**; build without ChatGPT 11470 145; stop DNS lookups on URLs 6050 137 |
| **Tabby** | splits #49 +81; drag tab to new window #581 +54; mosh #593 +50; hangs or black tabs after update #11200 +36, #11225 +24 |
| **Hyper** | multiple shells #1147 +179; line-height #75 +162; splits #56 +159; drag tabs #39 +110; new tab in same dir #4 +131; find #140 +99; laggy input #2838 +64; slow on big logs #687 +52 |
| **Wave** | Windows #76 +60; Flatpak #71 +35; remember last path #2057 +12; disable UI chrome #1022 +8 |
| **Rio** | splits #184, quake #89, search #162, kitty images #940 (all ~+10) |
| **foot** (Codeberg, by comments) | image protocol #481 50 comments; URL detection #14 |
| **cmux** | Linux [#330](https://github.com/manaflow-ai/cmux/issues/330) +169 open; Windows #1012 +52; persist tabs and layout #480 +50; flaky status #1027 +45; ssh workspaces with image paste #1664 +38; keybindings #135 +31; **"forces bypass permissions" #3547 +27**; hotkey window #2758 +27 |
| **Zellij / xterm.js** | zellij: kitty graphics #2814 +339, restore after restart #575 +149, double-click word select #1258 +147. xterm.js: ligatures #958 +72, RTL #701 +51, exploring libghostty #5686 |

**What repeats across trackers** (strongest first): find in scrollback; ligatures; hotkey/dropdown window; session restore or persistence; tmux control mode; same-directory new tabs; tab/pane dragging; inline images; scrollbar; smooth scrolling; cursor trail.
Caveat: reactions favour old issues and trackers that accept requests (kitty closes many quickly; Ghostty redirects requests to discussions).

## 3. Why people switch, praise and leave

**Speed that is felt, plus defaults that need no setup**
- "MacOS terminal had issues keeping up with Claude Code... slow rendering the text output or sometimes just stop altogether." HN 50264813
- "Ghostty just feels much smoother... also better about respecting platform conventions for things like keybinds and window/tab behavior." HN 50262674
- "The advertised point is it needs zero config... nerd fonts are included by default." HN 50262765
- "ghostty + fish = just works out of the box, no plugins or dotfiles needed." HN 50268256
- Counterpoint: "It's never 'I wish my terminal emulator ran faster.'" HN 50264997. Another user returned to Terminal.app over *input latency*, not throughput. HN 45441781

**Small touches singled out for praise**
- Minimum contrast: "I look forward to never manually theming a terminal" (HN 42517542).
- Cmd-, opens the config and Cmd-Shift-, reloads it: "it's genius" (HN 42521312).
- Drop-down terminal: "the one thing keeping me from switching" (HN 50271234).
- WezTerm rules that turn issue IDs and lint errors into links (HN 50262762).
- Copy button per command, "useful for sending outputs to LLMs" (HN 50283866).
- Quitting and reopening with "everything just there as you left it" (HN 50750662).
- Rex: "So much attention to detail", animations and default shortcuts (HN 50756988).

**Why people leave**
- *Unwanted AI:* "I switched from iTerm to Ghostty because iTerm started pushing... features that absolutely no one wanted. AI chat in the terminal emulator..." HN 50404503. Also "I quit using iTerm 2 because of the AI features. Ew." HN 50270286
- *Login and telemetry:* Warp #900 +462; "Warp sends a terminal session to LLM without user consent" HN 44953470 (94 points).
- *Closed source:* the recurring objection to Rex. "Trusting someone with everything I type feels like a significant risk." HN 50750282. "it being closed source means I won't be using it" HN 50754084
- *Stalled upkeep:* "I got tired of nothing happening in the WezTerm land." HN 50262884. Its stable cask is still 20240203.
- *Security:* "cat readme.txt is not safe if you use iTerm2" HN 47809190 (318 points). **Relevant: mathterm parses untrusted output too.**
- *One missing basic:* can't paste into the search box: "It's the dealbreaker that keeps me on iTerm2" HN 50275815. No settings UI: HN 50262815. No tmux -CC: HN 50268528. No scrollback restore: HN 50266473.

## 4. Web-based terminals and the prejudice mathterm will meet

**What happened:** Hyper (Electron, 2016) reached 44.7k stars, then was archived; its Homebrew cask is deprecated and it gets 64 installs a month. Tabby and Wave survive as niche apps (SSH manager; widget workspace).

**Reasons given, in users' words**
- "If modern means slow, laggy and made with js then sure" HN 45273564
- "when I actually tried a bunch of Electron-based terminal emulators on Mac... they all felt awful. They were slow in ways I did not realize terminal emulators even could be" HN 35125549 (from someone who says he dislikes reflexive Electron hate)
- "it's very slow to render text... stuck with Tabby frozen for several minutes" HN 45274170
- "I realised it's just a glorified browser, I stopped in my tracks and purged the thing" HN 45274254
- "Terminal emulator is just too competitive a market to even consider one implemented in Electron, particularly on macOS" HN 36608483
- "Why would I want to run a whole web browser for shell access? Hard pass." HN 29554573
- Of webviews in particular: a Tauri + xterm.js user "spent a ton of time trying to un-blur the text but failed" and rewrote it natively. HN 50119535
- "My issue with most of them is the xterm.js, which can't handle when the terminals get large" HN 46424565

**Counter-evidence: web tech is accepted when it buys something visible**
- VS Code's terminal is xterm.js. Orca (`@xterm/xterm` found in its mobile package) and Superset (Electron + `@xterm/*`) are agent apps with real use.
- T3 Code beats TUIs *because* it can render: "**after using T3 code I'm having a hard time going back to TUIs. Native latex rendering and being able to see plots and interactive html right in my chat session has been a game changer.**" HN 50750801 (in the Rex launch thread)

**For mathterm [I]:** don't lead with "Tauri" or "xterm.js", and don't claim speed. Lead with typeset math, which a character grid can't match. Publish measured input latency, memory and app size, since the first comment will ask. Open source and no AI, login or telemetry are real selling points against Rex, Warp and iTerm2.

## 5. The coding-agent shift

### What heavy Claude Code users complain about [V]
| Complaint | Evidence | Terminal's job? |
|---|---|---|
| Scroll jumps to the top | [#826](https://github.com/anthropics/claude-code/issues/826) +690 open, [#3648](https://github.com/anthropics/claude-code/issues/3648) +693 | Partly: synchronized output, stable scroll position |
| Copy gives indents, trailing spaces, hard line breaks | [#18170](https://github.com/anthropics/claude-code/issues/18170) +312 open, #43113 +80, #13378 +82 | **Yes, "smart copy" could fix it; nobody clearly owns this** |
| Flicker | #1913 +322, [#769](https://github.com/anthropics/claude-code/issues/769) +298; a third-party fixer hit 192 points (HN 46699072) | Yes: DEC 2026 |
| IME (Japanese, Korean) | [#1547](https://github.com/anthropics/claude-code/issues/1547) +243 open | Partly |
| Automatic light/dark | #2990 +241 | Yes: CSI 2031 and OSC 11 |
| Wheel sends arrow keys, fullscreen scrolling | #65833 +134 | Partly |
| Scrollback lost or duplicated | #4851 +97, #2479 +65, #42670 +53 | Partly |
| Shift-Enter | #1282 +67, #1758 +63 | **Yes: kitty keyboard protocol** |
| Image paste, worse over ssh | #1361 +46, #8324 +45, #5277 +34; "still piss me off" HN 50155107 | Yes |
| Clickable file paths | #13008 +56 | Yes: OSC 8 |
| Notifications, sound | #1288 +44, #57230 +62 | Yes: OSC 9/99/777, bell |
| Titles | #7229 +51 | Yes: OSC 0/2 |
| Markdown, mermaid | #13600 +66, #14375 +66 | Possible |
| **LaTeX in the TUI** | [#44479](https://github.com/anthropics/claude-code/issues/44479) +37 open, #63139 +19 closed as stale | **mathterm's feature** |

So terminal-LaTeX demand is about **a tenth to a twentieth** of the demand for calm scrolling and clean copying. The basics matter more even to math users.

### How terminals responded
- **OSC 7501, Program Status Protocol** (Oct 2026, [post](https://mitchellh.com/writing/program-status-osc7501), [spec](https://www.superlogical.com/rex/docs/build/program-status)). Programs report `idle / working / done / blocked / error`. **Claude Code already emits it** ([changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md): "Added Program Status Protocol (OSC 7501) support"). Query: `OSC 7501 ; ? ST`. This gives agent status with no hooks or per-agent code.
- cmux: vertical tabs plus "notification rings", its launch pitch (HN 47079718). Herdr (56k stars), Rex, Orca, Superset, Conductor: many parallel sessions, remote attach, phone apps.
- Claude Code adapts to named terminals (Ghostty, kitty, iTerm2, WezTerm, Warp) for image thumbnails, hand pointer and clicks. An unknown terminal gets only what it answers to queries.

**[I]** The "many agents" race has funded teams. mathterm should make *one* Claude Code session excellent, and use tmux/Herdr for the rest.

## 6. Math and markdown rendering

### Demand [V]
| Where | Evidence |
|---|---|
| Claude Code VS Code extension | [#16446](https://github.com/anthropics/claude-code/issues/16446) +153, shipped |
| Claude Code desktop | inline math bugs #65632 +94, #65777 +64 |
| Claude Code TUI | #44479 +37 open; #63139 +19: "I use Claude Code as a study companion for engineering coursework... I can't read the output without copying it into an external KaTeX renderer" |
| Codex CLI | [#18906](https://github.com/openai/codex/issues/18906) +27, #39171 +25, shipped |
| OpenCode | #11655 +45, #40508 +28, shipped |
| Zed / VS Code chat | Zed #40813 +83 open, #10899 +45; VS Code #255243 +47 |
| Warp | #9677 +17 open: "one of the highest-leverage rendering improvements" for researchers |
| Kaku | [#383](https://github.com/tw93/Kaku/issues/383) declined: inline rendering "would conflict with fixed-cell layout, selection, copy, scrollback, and reflow" |
| kitty, WezTerm, Ghostty, cmux, xterm.js | **none** found with LaTeX in the title. People ask the agent, not the terminal |

Audiences in these threads: engineering and math students, ML researchers, people keeping research notes in markdown. "If you want STEM to take Claude seriously, you need to let Claude output in a way that's usable" (#44479).

### Who renders it now
| Tool | Method | Leaves source for mathterm? |
|---|---|---|
| Claude Code TUI | none; strips `\,` `\\` `\[` ([#80702](https://github.com/anthropics/claude-code/issues/80702), closed as stale 2026-12-19) | Yes, damaged |
| Codex CLI ≥0.156 | Unicode, stacked fractions, matrices; raw source when unsupported | Only the hard ones, or all with **`tui.rendering.math = false`**, added at Folio's request ([#46097](https://github.com/openai/codex/issues/46097)) |
| Gemini CLI | `latexToUnicode.ts`; eats `$` from env vars (#30648) | No opt-out checked |
| Antigravity CLI ≥1.0.4 | built in; **`AGY_CLI_DISABLE_LATEX` turns it off** ([release](https://github.com/google-antigravity/antigravity-cli/releases/tag/1.0.4)) | With the variable |
| OpenCode, Pi | Unicode | No opt-out checked |
| Claude Code mods (needs 2.1.287+) | images through kitty graphics; about ten since October, e.g. [claude-latex-math](https://github.com/kbrianps/claude-latex-math) | Display math only |
| [TFormula](https://github.com/mikewang817/TFormula) | pty proxy + MathJax + kitty graphics, any CLI | Same idea as mathterm, inside Ghostty |
| Folio | native, in command output | Same idea, whole terminal |
| Claude desktop, VS Code extension, T3 Code (opt-in) | KaTeX | GUI; **the strongest substitutes** |

### What mathterm still has that these don't
- Works on **any** program: `cat`, nvim (raw source on the cursor line), tmux, ssh. Agent-side rendering covers only that agent.
- Real typesetting inline, where Unicode has no full sub/superscript alphabet (Codex #18906 discussion) and image mods skip inline math.
- Copy returns LaTeX. Images in the grid struggle here (ZealousEar's Codex branch: selection "has no formula text to recover").
- PDF pane beside the editor.

### Main threat [I]
If Claude Code ships Unicode math, as five rivals have, the headline demo stops working by default. Defend by (a) setting opt-outs, (b) improving nvim, markdown files and PDF, which no agent vendor will touch, and (c) asking for a verbatim switch, as Folio did successfully with Codex.

## 7. Gaps

| Gap | Who does it well, and the detail that makes it good | mathterm now / demand evidence | Impact | Effort | How, in this stack |
|---|---|---|---|---|---|
| Notarized, signed macOS app | Ghostty, iTerm2, kitty: in Homebrew cask | README tells users to run `xattr`; Alacritty's installs collapsed after the same failure | H | S + $99/yr | Apple Developer ID; Tauri notarizes from env vars in `release.yml` |
| Homebrew install | `brew install --cask x` | None. The main repo needs notarization and notability (threshold not checked); own taps need `brew trust` on Homebrew 7 (Folio README) | H | S after signing | Own tap first |
| Shift-Enter makes a new line | Ghostty, kitty, WezTerm: kitty keyboard protocol | xterm 6.0.0 `Keyboard.ts:100-104` sends plain CR for Shift-Enter; no override in `ui/renderer.js`. So it **submits the prompt**. +67, +63 | H | S | Now: map Shift-Enter to ESC CR, as `/terminal-setup` does elsewhere (test it). Later: `vtExtensions.kittyKeyboard`, in xterm 6.1 beta |
| Coexist with agents that render math | Folio got Codex to add a switch | `main.rs:131-132` sets only `TERM` and `MATHTERM` | H | S | Set `AGY_CLI_DISABLE_LATEX=1`; document Codex `tui.rendering.math = false` |
| Clean copy from Claude Code | `/copy` is the workaround; no terminal clearly solves it | +312 open, +82, +80 | H | M | On copy: strip common indent and trailing spaces, rejoin hard-wrapped prose. Offer as "Copy as text". mathterm already detects wrapped rows |
| Tabs | All but Alacritty and foot | One shell per window; `plans.md` item 3 "Later" | H | M | One xterm per tab in the page, or native macOS window tabs (Ghostty-like, less code) |
| Splits | Ghostty, kitty, iTerm2, WezTerm | None. Hyper +159, Tabby +81. tmux covers it for some | M | M-L | CSS layout; check math overlays per pane |
| New window/tab in the same directory | Windows Terminal +535, Hyper +131, Ghostty +105 | `main.rs:129` always starts in `$HOME` | H | S | Read the child's cwd (`proc_pidinfo` / `/proc`), or OSC 7 |
| Notification when a command or agent finishes | cmux rings, kitty OSC 99, Ghostty OSC 9/777 | Only OSC 52 has a handler (`clipboard.js:21`); no bell handler | H | S | `registerOscHandler` 9/777/99 + `tauri-plugin-notification` + dock badge |
| Agent status | Rex, Ghostty PR: OSC 7501 | None. Claude Code already sends it | M | S | OSC handler: dot in title or tab, dock badge on `blocked` |
| Terminal identity | Claude Code and others look at `TERM_PROGRAM` | Not set; inherits a wrong value if launched from another terminal | M | S | Set `TERM_PROGRAM=mathterm`, version, `COLORTERM=truecolor` |
| Image paste | Rex, cmux | Unverified with Claude Code. Ghostty +61, Claude +46, +45 | M | S-M | If the clipboard holds an image, write a temp file and paste its path |
| Inline images | kitty, iTerm2, Ghostty, WezTerm | None. Alacritty +550, WT +524, zellij +339 | M | S-M | `@xterm/addon-image` (Superset ships it); kitty support per version not checked |
| Ligatures | kitty, WezTerm, iTerm2 | None. Alacritty +1031, xterm +72 | M | S | `@xterm/addon-ligatures`; check WebGL and overlay alignment |
| Hotkey / dropdown window | iTerm2, Ghostty quick terminal | None. WT +805, WezTerm +265, Ghostty 107 | M | M | `tauri-plugin-global-shortcut`; floating over full-screen apps needs an NSPanel |
| Session restore | Terminal.app, iTerm2 | None. Ghostty +132, WT +254, cmux +50 | M | M | `@xterm/addon-serialize` for text; not live processes |
| Theme follows light/dark | Ghostty, kitty (CSI 2031) | Two fixed themes. Claude +241 | M | S | `matchMedia` + OSC 11 reply; `colorSchemeQuery` in 6.1 beta |
| More themes, config reload | Ghostty (Cmd-Shift-,), Rex (41 themes) | Config read at startup. kitty +45 | M | S | Reuse iTerm2-Color-Schemes; file watcher |
| Clickable file paths | Ghostty +221, Claude +56, cmux +24 | URLs and OSC 8 only (`links.js`) | M | M | Link provider; resolve against cwd; open in `$EDITOR` |
| Scrollbar | Ghostty +171, Alacritty +208 | Not tested | L | S | xterm option/CSS |
| Copy mode / keyboard hints | kitty hints, WezTerm quick select | None. Ghostty 222, 108 | L-M | M | Decorations + key handler |
| Minimum contrast | Ghostty | `minimumContrastRatio` not set anywhere in `ui/`. HN 42517542 | L | S | xterm `minimumContrastRatio` |
| Option as Meta | iTerm2, Ghostty, kitty (configurable) | `macOptionIsMeta` not set anywhere in `ui/`, no config key | M | S | xterm `macOptionIsMeta`, off by default (Option types accents on many layouts) |
| Cursor trail | kitty | None. Ghostty 348, WezTerm +98, +91 | L | M | Canvas overlay; popular but cosmetic |
| Typeset markdown file view | Folio, cmux, Warp | PDF pane only. Claude +66, Warp +99 | M | M | `mathterm-md notes.md`, reusing the PDF pane route with KaTeX |
| Mermaid | T3 Code, OpenCode, cmux | None. Claude +66, Warp +79 | M | M | Only in the markdown view, never over the live grid |
| Windows build | Folio, WezTerm, Rex | None. Folio is there first; cmux +52 | M | L | portable-pty supports ConPTY; costly to test |
| tmux control mode | iTerm2 only | None. Warp 929, Ghostty +526, WT +224 | M | L | Don't: plain tmux already works here |

## 8. Table stakes: missing these, people uninstall within a day

1. Installs and opens with no security warning (signed, notarized, brew).
2. Shift-Enter works in Claude Code.
3. No flicker, no scroll jumps, no visible typing lag, including with math on screen. The user-reported slow scrolling in math-heavy Claude Code chats (`plans.md`) **sits exactly on the core use case**.
4. Tabs, and new tab/window in the same directory.
5. Copy and paste that behaves: Option-click or Shift-drag selection past mouse mode, paste into the find box, clean copies.
6. Find in scrollback (done), clickable links (done), zoom (done).
7. Their font and theme, with Nerd Font glyphs and correct emoji/CJK widths.
8. Option as Meta, word and line navigation keys, IME.
9. Notifications or bell when something finishes.
10. **No false-positive math.** A shell variable or price turned into italics looks like a broken terminal. The toggle must be easy to find.

Expected soon after: splits, light/dark, ligatures, images, hotkey window.

## 9. Differentiators worth building (in order)

1. **Claude Code math that is always right**: repair stripped escapes, handle streaming, no scroll cost. This is the demo.
2. **Clean copy**: "Copy as text", "Copy LaTeX", and "Copy as image" for an equation (slides, chats). TFormula already sells copy-as-MathML/PNG.
3. **Click an equation** to enlarge it or see its source. Helps with cramped inline math, a known gap.
4. **nvim + PDF loop**: SyncTeX both ways, search, dark mode. Agent vendors won't build this.
5. **Typeset markdown viewer pane** with math and mermaid, for the notes and plans agents write.
6. **OSC 7501 status and notifications**: small effort, current, and few terminals have it.
7. **Trust**: MIT, no AI, no login, no telemetry, stated in the first screen of the README.

## 10. Deliberately do not build

- Built-in AI chat, accounts, telemetry (iTerm2 187 and 145; Warp +462).
- An agent orchestrator, worktree manager or phone app (Rex, Herdr, Orca, cmux have teams and funding).
- An own multiplexer or remote server; tmux control mode.
- A plugin system or scripting language before there are users.
- An SSH/SFTP manager (Tabby's niche).
- A rewrite to a native renderer or libghostty for its own sake. KaTeX in a webview *is* the advantage. Watch xterm.js #5686 instead.
- Speed claims or benchmark marketing.
- Widgets, in-app browser, animated effects.
- Windows, until macOS has steady users.

## 11. Positioning

| Option | Pitch | For | Against |
|---|---|---|---|
| A. General-purpose terminal | "A better kitty/Ghostty" | Largest market | Years of parity work, web-tech prejudice, free and funded rivals. Users see no reason to switch |
| B. Agent terminal | "The best place to run Claude Code" | Fastest-growing demand | Most crowded: Rex, Herdr, Orca, cmux, Superset, Conductor, Kaku, Supacode |
| **C. Terminal for math and research (pick)** | **"The terminal that typesets math: Claude Code, nvim, anything"** | Clear one-image demo; web stack is a strength; GUI users cite LaTeX as why they left TUIs (HN 50750801); Folio is the only like-for-like rival found, and it lacks Linux | Small niche; exposed to Claude Code shipping its own math; must still meet table stakes |

**Pick C**, with section 8 as the entry fee and OSC 7501 + Shift-Enter + notifications as the cheap part of B.

**Is it realistic?** As a mainstream default: no. As a loved tool for STEM students, ML and math people on macOS and Linux: plausible. The evidence supports interest, not scale, and comparable tools sit under 100 stars after 4-5 months. A reasonable first test is whether a signed build plus one good launch post retains users before investing in splits, Windows or session restore.

**Launch order [I]:** sign + brew tap → Shift-Enter, cwd, identity and opt-out variables → scroll performance with math → tabs + notifications → launch with a 20-second Claude Code clip, in the open LaTeX issue threads where people are already asking (posting is the user's call).

## 12. Not verified

- Reddit was blocked (HTML wall instead of data); Lobsters gave titles only. User quotes are HN and GitHub, which skew to experienced developers and under-represent students.
- Folio, TFormula and the Claude Code mods were read about, not run. No quality comparison with mathterm was done.
- Opt-outs for Gemini CLI, OpenCode and Pi not checked. Codex's switch comes from the maintainer's comment, not a run.
- Whether ESC CR gives a new line in Claude Code inside mathterm, image paste, IME and ligature alignment: not tested.
- Terminal.app in macOS 27: no source found on terminal changes. macOS 26 added 24-bit colour and new themes (9to5Mac, via search). HN 50266586 lists it as still lacking Shift-Enter distinction, OSC 8, images and OSC 9.
- Star counts for some 2026 agent projects are unusually high; treated as weak evidence.
- Why Ghostty's recent brew installs trail iTerm2's.
