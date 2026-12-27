# 2. Performance and engine architecture

Written 2026-12-24, against mathterm v0.2.0 (338fcc5).
Tags: **[ran]** measured by me, **[read]** read in code or docs, **[inferred]** my reasoning.

## Verdict

**Stay on Tauri + webview + xterm.js for now. Fix the four cheap problems below, then measure keypress-to-pixel latency before deciding anything bigger.**
If the engine has to change, the next step is **libghostty-vt in Rust with drawing kept in the webview** (path b), not a native grid (c) and not a fork (d).

- Parse speed is not what holds mathterm back. xterm.js parses 86-349 MB/s in WebKit (parsing only; 36 on `yes`). Native terminals are published at 17-251 MB/s end to end on a faster Mac, with Ghostty at 150-251.
- The Tauri event path is not what holds it back either: about 0.12 ms per 64 KB chunk.
- What does hold it back today is mathterm's own code and settings: 1000 lines of scrollback, a math scan whose cost grows with scrollback, and occlusion handling turned off.
- What the webview can never win: memory per window (40 MB floor for a bare terminal page, 163-282 MB seen live) and control over frame timing.
- What nobody has measured: mathterm's input latency, idle power, and anything on real Linux hardware. These decide the long-term answer.
- Path b is proven in the same stack. Terax (Tauri 2, about 9.5k stars) went xterm.js WebGL, then Ghostty WASM + WebGPU (0.9.0, 2026-10-16), then native libghostty-vt in Rust + WebGPU (1.0.1, 2026-12-24). It was not cheap: the first PR alone was +41,766/-4,871 lines over 242 files.

## Gaps

| Gap | Who does it well, and the detail that makes it good | mathterm now (file:line or test evidence) | Impact | Effort | How, in this stack |
|---|---|---|---|---|---|
| Scrollback is 1000 lines and can't be changed | Ghostty: 10 MB by default. The Tern benchmark ran the others at 10,000 lines | `ui/renderer.js:20-27` sets no `scrollback`; xterm default is 1000 (`OptionsService.ts:34`); `applyConfig` (`renderer.js:179-197`) has no key for it | H | S | `scrollback` option, default 10,000. Fix the next row first |
| Math scan gets slower with scrollback, on every rendered frame | Work per frame should depend on the screen, not the history | `ui/automath.js:363`, fence loop in `findIn`: `for (let y = ya ? lo : 0; ...)`. **[ran]** 1.2 ms at 1k lines, 5.0 at 10k, 24 at 50k, 46 at 100k (200x60). With the lookback removed: 0.7 ms at every size | H | S | Cap the lookback at ~2000 rows (~0.9 ms), or cache fence rows and scan only new ones |
| Hidden and covered windows keep drawing at full rate | Terax pauses on occlusion and sleep, and slows hidden panes to 100 ms and occluded windows to 250 ms | `main.rs:258-262` turns occlusion detection off; `tauri.conf.json:9` sets `backgroundThrottling: disabled`; `main.rs:88-110` lifts the 60 fps cap | H (battery) | M | Keep WebKit's detection off (it fixes a real focus bug). Watch `NSWindowDidChangeOcclusionState` in Rust and tell the page to skip draws and scans while covered; full refresh on return |
| Input latency never measured | kitty documents its latency and has knobs (`input_delay`, `repaint_delay`, `sync_to_monitor`) | No number anywhere in the repo | H | S | Typometer or a 240 fps phone camera, against Ghostty and Terminal.app on the same display |
| No performance regression check | Alacritty keeps vtebench; Terax has app, renderer and soak profiles | `test/` has no timing test | M | S | Put a scan-cost and parse benchmark in `npm test` with loose limits |
| Memory per window | Published at launch: Alacritty 46 MB, Ghostty 82, kitty 101, iTerm2 172 (Tern, footprint) | **[ran]** live app, two windows: 35 (main) + 106 (GPU) + 163 + 282 (pages) = 586 MB. Bare xterm+WebGL+KaTeX page: 40 MB for its web process | H | M | Tabs and splits inside one webview, so N shells share one page. Find what grows from 40 to 160-280 MB (heap snapshot; `htmlCache` in `automath.js:21` has no limit) |
| Memory per scrollback line | Ghostty limits scrollback by bytes, so wide windows can't blow it up | **[ran]** 1.4 KB/line at 80 columns, 2.8 KB at 200, 5.1 KB with emoji. 100k lines at 200 columns: ~280 MB. Cells are 12 bytes whether used or not | M | S to cap, L to fix | Offer up to ~50k lines, warn above. A real fix needs path b |
| Resize reflows all scrollback, on every resize event | xterm.js #4232 (open) would defer rows above the viewport | `renderer.js:152-156`: `refit` has no debounce. **[ran]** reflow per step: ~1 ms at 1k lines, 6 at 10k, 30-35 at 50k, 60-75 at 100k | M | S | At most one refit per frame; send the pty size when the drag settles |
| Synchronized output can drop to ~1 fps | Terax: a frame shows when the 2026 block closes | xterm.js #6071 (open): back-to-back 2026 frames only paint on the 1000 ms timeout. Vendored 6.0.0 has that timeout (`RenderService.ts:22`). Not reproduced here | M | S | Try 6.1 beta; if still there, patch to paint on block close. Claude Code-style redraws are the workload to test |
| Flood of very short lines | Alacritty's parser: 207 MB/s on `yes` | **[ran]** xterm.js in WebKit: 36 MB/s, its worst case | L | L | Accept. Flow control already keeps Ctrl-C quick |
| DOM fallback is slow on colorful screens | Terax falls back from WebGPU to WebGL, not to DOM | **[ran]** full 200x60 truecolor redraw: 45 ms DOM, ~1 ms WebGL (CPU side) | M | S | Say so in the status bar when the fallback kicks in; retry WebGL after context loss (`renderer.js:45` never does) |
| Linux WebGL may be software-rendered without any error | Native terminals talk to the GPU driver directly | Tauri docs: WebGL2 creation succeeds even on a software rasterizer, and names terminals as affected. mathterm never run on real Linux hardware | H (Linux) | M | Time a few draws at startup, report them, offer `renderer: dom`. Consider `__NV_DISABLE_EXPLICIT_SYNC=1` for NVIDIA on Wayland; don't disable DMABUF for everyone |
| Background throttling setting does nothing on Linux | n/a | `tauri-utils` `config.rs:2248`: unsupported on Linux/Windows; macOS 14+ only | L | S | Same page-side pause as above |
| Startup time not measured | Window shown (M6): Tern 177 ms, Ghostty 248, kitty 384, iTerm2 728 | **[ran]** process start to xterm+WebGL ready in a bare WKWebView: 148-172 ms. mathterm adds a login shell, two resizes and centering (`renderer.js:265-304`) | M | S | Log timestamps from `main` to first prompt. Set the window size in Rust from a saved cell size so it doesn't resize itself |
| Glyph atlas grows with per-cell background colors | Terax keeps coverage only and colors in the shader | xterm.js #6074 (open) | L | S to track | Take the upstream fix |
| Search is slow on big buffers | Ghostty searches in its core | xterm.js #4902, #5177, #6148 (open; one freezes on a very long wrapped line). Not measured here | M | M | Limit find-as-you-type to longer queries; revisit after raising scrollback |
| Invalid byte plus a split character corrupts one extra character | Streaming decoders keep the incomplete tail | `main.rs:36-39`: only the first UTF-8 error is checked. **[ran]** on the same match logic: `ff 61 e4 b8` is flushed whole | L | S | Walk to the last error, or send bytes and let xterm decode |

## What I measured

**Hardware:** Apple M5, 10 cores, 24 GB, macOS 26.6, AC power, Node 26.14, Safari's own WebKit.
**Common setup:** 200x60 grid, 6M characters per workload, 64 KB chunks. Best of 5, except the Node xterm column (median of 5). Other processes were running; load average was 1.5-4.6 for the runs below.
**WebKit runs:** a small Swift program with an offscreen WKWebView. No window, Dock icon or focus change. WebKit rounds its clock to 1 ms, so the fastest cells are good to about 10-30%.

### Parse throughput, MB/s, no drawing

| Workload | xterm.js 6.0 in WebKit | xterm.js in Node | ghostty-web WASM in WebKit | alacritty_terminal 0.26, native |
|---|---|---|---|---|
| `yes` | 36 | 27 | 83 | 207 |
| ASCII, 80 columns | 273 | 154 | 1200 | 228 |
| ASCII, full width | 333 | 176 | 2000 | 275 |
| 5000-character lines | 182 | 129 | 2001 | 251 |
| 16-color words | 136 | 104 | 162 | 213 |
| Truecolor, every cell | 194 | 161 | 240 | 363 |
| CJK | 349 | 270 | 562 | 343 |
| Emoji and combining marks | 144 | 112 | 185 | 193 |
| Cursor-addressed TUI redraw | 86 | 113 | 400 | 244 |
| Scroll region | 94 | 85 | 1000 | 212 |

- An earlier WebKit run under other load gave 20-60% lower numbers on several rows, so treat ratios under ~1.5x as noise.
- Ghostty's core is 4-11x faster on plain text, long lines and scrolling, but only 1.2-1.3x on colored text, which is most real output.
- I did not build native libghostty-vt (it needs Zig, not installed). WASM is probably a lower bound for it **[inferred]**.

### Pty to screen

Path **[read]**: 8 KB pty reads, `Out.buf`, `from_utf8_lossy`, JSON string inside a script, `evaluateJavaScript`, `term.write`, then an `ack` call back (`main.rs:32-61`, `renderer.js:255-262`). One chunk in flight; the reader stops at 128 KB; the ack is held above 256 KB unparsed.

| Step | Result |
|---|---|
| UTF-8 check + JSON + script text (Rust) | 870-1490 MB/s; payload grows 1.02-1.30x, because each ESC becomes 6 characters |
| Script delivery + ack, nothing done with the data | 541 MB/s, 0.12 ms per 64 KB chunk |
| Same with raw bytes over a custom scheme | 682-698 MB/s, 0.09-0.10 ms per chunk |

- **Switching to a Tauri channel is not worth it now.** Transport would gain about 1.3x on a step that isn't the bottleneck.
- Channels would hurt small interactive output: `ipc/channel.rs` sends payloads under 1 KB as a JSON number array and larger ones as a script call plus a second fetch. Terax dropped channels for this reason and wrote its own pull stream, which pays off with many terminals per window.
- Adding the steps up gives a ceiling near 150 MB/s for ASCII and 100 MB/s for colored text, before drawing **[inferred]**. The only in-app figure is the changelog's 113 MB in 4.5 s (25 MB/s) for a Python print loop, where Python may have been the limit.

### Math scan (`findMath`), real `automath.js`, median of 60, Node

| Screen | No math | With math |
|---|---|---|
| 80x25 | 0.49 ms | 0.97 ms |
| 120x40 | 0.64 ms | 1.16 ms |
| 200x60 | 0.87 ms | 1.15-1.42 ms |
| 300x100 | 1.49 ms | 2.01 ms |

Fine at 1000 lines of scrollback (a 120 Hz frame is 8.3 ms). Building new KaTeX overlays is not included; it needs layout in the real app.

### Drawing, full 200x60 screen, WebKit

| Renderer | Text | Truecolor, every cell |
|---|---|---|
| WebGL | ~1 ms | ~1 ms |
| DOM | 3 ms | 45 ms |

CPU side only, at the 1 ms clock limit. GPU and compositor time are not included, and the page was hidden with pixel ratio 1.

### Live app, observed from outside

- The user's own running windows, not idle. Over 20 s: main 1.7%, GPU process 0.5%, page 2.6% of a core. This is not an idle figure.
- One page process went from 163 to 245 MB in about 9 minutes. I don't know what it was showing, so this is a lead, not a leak.

## Published numbers

**Best current source:** [Tern benchmark](https://web.stanford.edu/~kaicui/projects/tern), 2026-11-19, updated 2026-12-21. Mac mini M6, macOS 27, 4K 120 Hz. **Bias:** the author is presenting his own terminal, Tern. The table covers the competitors; Terminal.app and Rio are left out here.

| Terminal | Window shown | Source text | Colored | Memory at launch | Full scrollback, at rest | Idle CPU |
|---|---|---|---|---|---|---|
| Ghostty 1.4.0 | 248 ms | 167 MB/s | 150 MB/s | 82 MB | 91 MB | 3.3 ms/s |
| Alacritty 0.17.0 | 227 ms | 146 | 166 | 47 MB | 86 MB | 0.4 |
| kitty 0.50.0 | 384 ms | 135 | 132 | 101 MB | 148 MB | 5.0 |
| WezTerm 20240203 | 231 ms | 51 | 62 | 49 MB | 118 MB | 0.4 |
| iTerm2 3.7.7 | 728 ms | 93 | 17 | 172 MB | 394 MB | 18.6 |

**Input latency.** No source measures current versions of all these with one good method.

| Source | Date, bias | Result |
|---|---|---|
| [Luke Harris](https://dev.to/lkhrs/measuring-terminal-latency-26m7) | 2022; independent; phone video, 2-3 clips each; author calls it inaccurate | kitty 37.5 ms, Terminal.app 45.4, WezTerm 45.8, Alacritty 57.9, iTerm2 62.5 (GPU) / 87.5; VS Code *editor* 62.5 |
| [Dan Luu](https://danluu.com/term-latency/) | ~2017; independent; software capture | median idle: Terminal.app 6 ms, Alacritty 31, **Hyper 32**, iTerm2 44 |
| [Chad Austin](https://chadaustin.me/2024/02/windows-terminal-latency/) | 2024-02; independent; Windows, 240 fps camera | Alacritty 62.5 ms, WezTerm 66.7, Windows Terminal 66.7 |
| [Michael Sun](https://dev.to/michael_sun_18a5c4c96768d/ghostty-10-vs-warp-oss-vs-wezterm-14-days-of-daily-use-real-latency-memory-and-workflow-3ekp) | 2026-05; no raw data | Ghostty under 5 ms, WezTerm ~15 ms; finer than his method supports, so not usable |

**Throughput, other sources**
- [kitty docs](https://sw.kovidgoyal.net/kitty/performance/): kitty 0.33 averages 135 MB/s, Alacritty 0.13 54, WezTerm 49. **Bias:** kitty's author, his own tool, drawing suppressed. Versions are from about 2024.
- [tty7](https://raw.githubusercontent.com/l0ng-ai/tty7/main/scripts/bench/README.md), 2026-07-04, M1 Pro: 11 MB `cat` in 179 ms Ghostty, 185 kitty, 239 Alacritty; idle RSS 105-130 MB. **Bias:** its own terminal.
- [Warp docs](https://docs.warp.dev/how-does-warp-compare/performance): 2022 versions, vendor-run. Too old to use.

**Web-based terminals:** I found no sourced current numbers for the VS Code terminal, Hyper or Tabby. Hyper in 2017 (32 ms, 178 MB) is the only one, and it shows a web terminal's latency level with that year's Alacritty.

## Status of the engines

| Project | Status on 2026-12-24 | For mathterm |
|---|---|---|
| **libghostty-vt** | **1.0 on 2026-11-06, now 1.1.0. Stable C ABI, semver, MIT.** macOS, Linux, Windows, WASM and more. Covers parsing, screen, scrollback, render state, key/mouse encoding, selection, search, Kitty graphics. No drawing, no fonts | The engine to adopt if one is needed |
| Embedders named in the [1.0 post](https://mitchellh.com/writing/libghostty-1-0) | JetBrains IDEs, Vercel Turborepo, OrbStack, KDE (experimental), Neovim (PR approved, waiting) | Safe bet on survival |
| Rust bindings: `libghostty-vt` crate | 0.2.2, 2026-09-28, community. That predates 1.0. Terax wrote its own (`terax-vt`, ~3.2k lines, Apache-2.0) | Usable; expect to patch. Building needs Zig |
| Full libghostty (renderer, `ghostty.h`) | Its header calls it internal, with the macOS app as "the only consumer". Renderer and widget libraries were announced in 2025 with no date | Not something to depend on |
| **ghostty-web** (coder) | npm 0.4.0 is a year old; heavy work on the `next` channel, including breaking API changes this week; ~100 open issues and PRs. Canvas renderer | **Not viable yet.** #235: scrollback rows don't report wrapping, which auto-detect needs. #208: redraws every frame even when idle. #192: key handler contract is inverted |
| Restty | WebGPU + libghostty-vt with an xterm.js-style API, 427 stars | Watch; not evaluated |
| alacritty_terminal | 0.26.0 (2026-04), Apache-2.0 | Good fallback, easy to build (I did). Fewer protocols than Ghostty's core |
| wezterm-term | Not on crates.io; last WezTerm release was 2024-02-03, though commits continue | Don't build on it |
| xterm.js | 6.0.0 is a year old; 6.1 beta active, last commit 2026-12-07 | Alive |

## The paths

| Path | Effort | Risk | What it fixes | What it can't fix | KaTeX overlays |
|---|---|---|---|---|---|
| **a. Stay on xterm.js, optimize** | 1-2 weeks | Low | Scrollback, scan cost, battery, resize | Memory per line; protocols xterm.js lacks; webview latency | Unchanged |
| **b. libghostty-vt in Rust, draw in the webview** | 2-4 months | Medium: own renderer, selection, links, IME, search, accessibility | Parser speed, compact scrollback, many or persistent sessions, protocol coverage | **Webview latency and per-window memory**; WebKitGTK | Kept: still DOM over a canvas. `automath.js` must read rows sent from Rust instead of `term.buffer`; detection could later move to Rust |
| **c. Native GPU grid, transparent webview on top** | 6+ months | High: input, focus and scroll sync across two layers; wry child webviews are X11-only on Linux; transparency on macOS needs private calls | Latency, frame pacing, memory for plain windows | Little, if it works | At risk: math and text come from two compositors, so overlays can lag or tear while scrolling. Avoiding that means drawing math natively, i.e. replacing KaTeX's layout |
| **d. Fork or upstream into Ghostty/WezTerm** | Months, then endless rebasing | High: Ghostty closes PRs from people who aren't vouched for and restricts AI-written ones; WezTerm hasn't released since early 2024 | Everything native, for free | You ship someone else's terminal | Must be rewritten in Zig or Rust. Upstream acceptance of a math renderer is unlikely **[inferred]** |

Effort is my estimate, for one developer with AI help. For b it leans on Terax: PR opened 2026-08-26, first release 2026-10-16, native version 2026-12-24, by a team already deep in the problem, and its docs still list Windows and Linux validation as open.

**The distinction that matters:** b fixes the parser and the buffer. Only c fixes latency and frame pacing. Don't do b to cure a latency problem.

## Recommendation

**Now (about two weeks, path a):**
1. Cap or cache the fence lookback, then ship `scrollback` with a 10,000-line default.
2. Pause drawing and scanning in covered windows.
3. At most one resize per frame.
4. Measure latency, idle CPU and startup against Ghostty on the same Mac. Run on one real Linux machine with an NVIDIA card and one with Intel or AMD.
5. Send every buffer read in `automath.js`, `links.js` and `pdf.js` through one small set of functions (row cells, wrapped flag, cursor, size). There are about 13 `getLine` and 11 `getCell` mentions in `automath.js`. It's useful for caching rows now, and it's most of what makes b affordable later.

**Change course when:**

| Trigger | Then |
|---|---|
| Users need 100k+ lines, sessions that survive a restart, or 10+ terminals per window | b |
| A must-have protocol (Kitty graphics or keyboard, graphemes) is missing or broken in xterm.js and its addons, and two attempts at fixing it upstream stall | b |
| xterm.js has no stable release by the end of 2027, or its maintainers step back | b |
| Median keypress-to-pixel is more than one frame (8.3 ms at 120 Hz) behind Ghostty after the fixes above | Prototype c for two weeks on macOS only: does the overlay stay locked to the text while scrolling? If not, accept the latency |
| WebKitGTK falls to software rendering on common Linux hardware | b won't help. Either c on Linux or call Linux best-effort |
| ghostty-web ships a stable release with #235 and #208 fixed | Spend two days trying it as a shortcut to b |

**Can this stack be a contender?** Yes on throughput, startup and features. No on lowest memory. Latency is unknown, and it's the one that could overturn this. The math overlays are the reason to exist, and they are cheapest in a webview.

## Other topics asked about

- **120 Hz:** done on macOS by private API, with a check so it degrades to 60 (`main.rs:88-110`). Repo notes record 8 ms frames in a dev build; I didn't re-check. Linux unknown.
- **Idle:** the code has no idle timers of its own outside an open PDF (1 s poll), and the cursor doesn't blink by default. So idle should be near zero **[inferred]**. Terax reports 0.24% CPU for a focused idle terminal in the same kind of webview.
- **GPU process:** shared by all windows (one process, 106 MB with two windows open).
- **App size:** 9.5 MB installed, against 283 MB for iTerm2 on this machine. Worth advertising.

## Not verified

- Input latency, idle power, real startup, and end-to-end throughput inside mathterm.
- Anything on Linux, including WebGL speed in WebKitGTK.
- Native libghostty-vt speed.
- Overlay build cost while scrolling math-heavy output.
- The synchronized-output bug (#6071) in mathterm itself.
- Terax's own figures, which come from its docs.

Benchmark code is in `/private/tmp/claude-501/s/154263879037/scratchpad/swarm/perf/`. The repo was not modified.
