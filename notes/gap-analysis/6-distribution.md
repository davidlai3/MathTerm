# 6. Distribution, reliability, testing, project operations

Checked 2026-12-24 against v0.2.0 (338fcc5), the published v0.2.0 release files, and the locked crate sources
(tauri 2.12.5, wry 0.57.2, portable-pty 0.9.0).

Evidence labels: **[ran]** I ran it. **[read]** read in code, docs or a downloaded file. **[inferred]** follows from
those but not observed. The app itself was never launched (brief), so pty results come from a harness that copies
main.rs's thread and file-descriptor structure: `swarm/dist6/ptytest/` (`src/main.rs` = today, `src/bin/fixed.rs` = fix).

Baseline: `npm test` 88/88 pass, `cargo test --locked` 5/5 pass (macOS). `npm audit --omit=dev`: 0 vulnerabilities. [ran]

## A. Defects in the current code

| # | Defect | Where | Evidence | Fix | Effort |
|---|---|---|---|---|---|
| A1 | **Closing a window can execute a half-typed command.** Dropping the session drops the `Sender`; the writer thread ends and drops portable-pty's `UnixMasterWriter`, whose `Drop` writes `\n` + Ctrl-D to the pty. Text at the prompt runs. Raw-mode programs receive Enter + Ctrl-D as keystrokes | main.rs:149-155, 535; portable-pty `unix.rs:393-405` | [ran] typed `touch EXECUTED` without Enter, closed: the file was created. A raw-mode program received exactly `\n \004`. For the *last* window the app also exits, so it's a race there [inferred] | Don't use `take_writer`; write through a dup of `master.as_raw_fd()`. Send SIGHUP to the shell on close. | S |
| A2 | **Closing a window doesn't hang up its programs.** The comment at main.rs:528 says it does, but the reader thread owns a dup of the master fd, so the pty stays open while another window keeps the app alive | main.rs:146, 160-172, 535 | [ran] `sleep 300` still alive 3 s after close, reader thread still blocked | Same: SIGHUP on close; reader breaks when `closed` | S |
| A3 | **Unbounded memory growth after closing a window with a chatty program.** `closed` disables the back-pressure wait (171), nobody acks, `emit_to` a missing window still returns Ok (tauri `listener.rs:309`), so `buf` grows forever | main.rs:45, 169-171 | [ran] `yes`: 142, 264, 396 MB after 1, 2, 3 s | Same fix. With it, all three cases were clean: no execution, processes dead, 0 MB [ran] | S |
| A4 | **Shell start failure gives a silent blank window.** `start` returns `Err`, the frontend has no `.catch`. Triggers: `$SHELL` pointing at a removed shell, pty limit reached | renderer.js:270; main.rs:123, 144 | [ran] bad shell returns a clear ENOENT message, which is then thrown away. No `unhandledrejection` or `onerror` handler anywhere in `ui/` [read] | `.catch(e => term.write(...))`; try the fallback shell | S |
| A5 | **Linux: a webview process crash is permanent.** wry has no `web-process-terminated` handler on WebKitGTK (0.57.2 and 0.58.2: zero matches); Tauri's hook is documented as unsupported there. The shell lives on, but unacked output blocks its programs at 128 KB | wry `src/webkitgtk`; main.rs:29, 171 | [read] | `with_webview` → `connect_web_process_terminated` → `reload()` (the webkit2gtk crate has the signal) | S-M |
| A6 | **macOS: a webview crash loses the screen.** Tauri reloads the page by default and `start` keeps the shell (good), but xterm's buffer is gone, and the reload reruns `sizeToCells` and `centerLaunchWindow`, so the window snaps to 80x25 (and recenters if it is `main`) | tauri-runtime-wry `lib.rs:5048-5074`; main.rs:119-122; renderer.js:265-270 | [read] | Skip sizing when `start` finds a session; keep a bounded output ring in Rust and replay it | M |
| A7 | **WebGL loss is permanent.** One context loss drops to the slower DOM renderer until the window closes | renderer.js:45 | [read] | Retry `useWebgl()` after a delay, a few times | S |
| A8 | **Nothing on wake from sleep.** VS Code clears xterm's texture atlas on OS resume, because of corrupted glyphs | no `clearTextureAtlas` in `ui/`; VS Code `xtermTerminal.ts:650`, `terminalNativeContribution.ts:33` | [read]; corruption not reproduced here | NSWorkspace did-wake / logind → `webgl?.clearTextureAtlas()` | S |
| A9 | **AppImage environment leaks into the shell.** Tauri's GTK hook exports `GDK_BACKEND=x11`, `GTK_THEME`, `GTK_PATH`, `GIO_EXTRA_MODULES`, `GSETTINGS_SCHEMA_DIR`, `XDG_DATA_DIRS`..., and main.rs passes the whole environment on. GUI programs started from the shell would get the wrong modules and forced X11 | main.rs:126-142; [hook source](https://raw.githubusercontent.com/tauri-apps/linuxdeploy-plugin-gtk/master/linuxdeploy-plugin-gtk.sh) | [read] hook + code; our AppImage not unpacked (no squashfs tool here) | When `$APPIMAGE` is set, `env_remove` those. WezTerm does a smaller version of this ([`fixup_appimage`](https://github.com/wezterm/wezterm/blob/main/env-bootstrap/src/lib.rs)) | S |
| A10 | In an AppImage, `resource_dir/bin` is under a temporary mount, so a tmux server keeps a dead `PATH` entry after mathterm quits and `mathterm-pdf` disappears | main.rs:133-138 | [inferred] | Copy the helper to `~/.local/share/mathterm/bin` | S |
| A11 | Linux: window may stay open after `exit` if a background job still holds the tty (the reader waits for EOF before `child.wait()`) | main.rs:164-175 | [inferred]; on macOS it closes correctly [ran] | Wait on the child in its own thread, then drain and close | S |
| A12 | A valid character split across reads is garbled if the same chunk also has an invalid byte (whole buffer goes through the lossy path) | main.rs:36-43 | [read] | Let xterm decode: send bytes (`Uint8Array`), which also avoids JSON | S-M |
| A13 | Any panic poisons `Session`'s mutex; every later `lock().unwrap()` then panics too, so all windows die together. No panic hook, no log, and stderr is invisible for a Finder launch | main.rs:50, 58, 118, 196, 203, 299, 535 | [read] | Panic hook writing a log file; `parking_lot::Mutex` or recover from poison | S |
| A14 | `pdf_read`, `pdf_mtime`, `pdf_write` are sync commands on the main thread: a PDF on a stalled network mount freezes every window | main.rs:402-444 (compare the note at 296) | [read] | `#[tauri::command(async)]` | S |
| A15 | `open_url` ignores failure (no `xdg-open` installed: click does nothing) | main.rs:364 | [read] | Return the error, `flash` it | S |
| A16 | An unreadable config (permissions, bad UTF-8) is treated as "no config", silently | main.rs:352 | [read] | Return the error unless NotFound | S |
| A17 | **README install steps are wrong on macOS 15+.** "Right-click → Open" no longer bypasses Gatekeeper; users must use System Settings → Privacy & Security ([Apple](https://developer.apple.com/news/?id=saqachfa)) | README Install; notes/dev.md Releasing | [read]; `spctl` says `rejected` for the v0.2.0 app [ran] | Fix the text now; notarize | S |
| A18 | Dev hooks are live in release builds: `MATHTERM_INIT` in the environment types a command into the first shell | main.rs:182, 521 | [read] | Gate on `debug_assertions` | S |

Already handled well: paste backlog off the main thread (main.rs:11), output back-pressure, atomic PDF save with temp-file
cleanup on failure such as disk full (main.rs:421-435), shell survives a page reload.

## B. macOS packaging

| Gap | Who does it well, and the detail that makes it good | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| Developer ID signing + notarization | Ghostty's DMG is [signed and notarized](https://ghostty.org/docs/install/binary); WezTerm notarizes in CI ([deploy.sh](https://github.com/wezterm/wezterm/blob/main/ci/deploy.sh)) | `Signature=adhoc`, `spctl: rejected` [ran] | H | S + account wait | $99/yr ([Tauri docs](https://v2.tauri.app/distribute/sign/macos/)). Set `APPLE_CERTIFICATE*` and `APPLE_API_*` secrets; Tauri signs, notarizes, staples |
| Entitlements | Ghostty and WezTerm ship apple-events, camera, audio-input, address book, calendars, location, photos ([Ghostty](https://github.com/ghostty-org/ghostty/blob/main/macos/Ghostty.entitlements), [WezTerm](https://github.com/wezterm/wezterm/blob/main/ci/macos-entitlement.plist)) | Hardened runtime is on, entitlements are empty [ran]. Programs in the shell likely can't use the mic, camera or AppleScript [inferred] | H | S | `bundle.macOS.entitlements` |
| Usage-description strings | Children's requests are charged to the terminal, and the string must be in *its* Info.plist ([Qt](https://www.qt.io/blog/the-curious-case-of-the-responsible-process)). Alacritty and WezTerm carry 12+ each, worded "An application in Alacritty would like to..." | None of them in the released Info.plist [ran] | H | S | `bundle.macOS.infoPlist`; copy the list from [WezTerm](https://github.com/wezterm/wezterm/blob/main/assets/macos/WezTerm.app/Contents/Info.plist), incl. local network, Bluetooth, audio capture |
| Stable signing identity | Permissions stick across updates | Ad-hoc: each build is a new identity, so granted permissions probably reset on update [inferred] | M | - | Comes with Developer ID |
| DMG | Drag-to-Applications window | `.zip` only | M | S | `--bundles dmg` (not on a headless-hostile runner: check CI) |
| Homebrew cask | One-line install and upgrade | None. Official cask needs a pass at Gatekeeper ([rules](https://docs.brew.sh/Acceptable-Casks)) and, if self-submitted, 225 stars / 90 forks / 90 watchers and a repo 30+ days old ([policy](https://docs.brew.sh/Package-Acceptance-Policy)). Repo has 6 stars | H | S | Own tap first (`davidlai3/homebrew-tap`), bumped by the release job; official cask later. **Alacritty's cask was disabled 2026-09-01, `because: :fails_gatekeeper_check`** ([cask](https://github.com/Homebrew/homebrew-cask/blob/main/Casks/a/alacritty.rb)), so fame doesn't exempt anyone |
| Auto-update | Ghostty uses Sparkle; kitty and WezTerm only *check* every 24 h and notify, configurable, off in distro builds | None: users never learn of a new version | H | M | `tauri-plugin-updater`: signatures are mandatory, static JSON on GitHub Releases works ([docs](https://v2.tauri.app/plugin/updater/)). Sparkle would need custom Objective-C bridging and is mac-only: skip. Never relaunch by itself: that kills shells. **Losing the private key strands every install: back it up** |
| Minimum macOS version | Ghostty's cask declares Ventura, kitty's Monterey | Claims 10.13 [ran], Tauri's default; never tested. The Apple silicon slice needs 11.0 | M | S | Pick one that is tested (suggest 13) and set `minimumSystemVersion`. pdf.js [doesn't list Safari for its modern build](https://github.com/mozilla/pdf.js/wiki/Frequently-Asked-Questions), only the legacy one (18+), and mathterm vendors the modern build |
| Universal build | Same as Ghostty, Alacritty | Already universal, 12.5 MB, 6.6 MB zipped [ran] | - | - | Keep. Homebrew drops Intel in or after Sept 2027 ([5.0 notes](https://brew.sh/2025/11/12/homebrew-5.0.0/)) |
| Finder integration | Ghostty: "New Tab/Window Here" service, opens folders and `.command` files | None | M | M | `NSServices` + document types; needs a cwd argument first |
| App metadata | Category, copyright | No category | L | S | `bundle.category`, `bundle.copyright` |
| Nightly/tip channel | Ghostty builds tip on every commit, kitty has a rolling `nightly`; both keep it a separate, opt-in feed | None | M | S-M | Rolling pre-release + second updater endpoint. After 0.4, not before |

## C. Linux packaging

| Gap | Who does it well, and the detail that makes it good | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| Ever run on a real machine | - | Never (notes/cross-platform.md). Everything below is secondary to this | H | M | One X11 and one Wayland session, one NVIDIA machine |
| **CI image retires 2027-04-17** | - | ci.yml and release.yml pin `ubuntu-22.04`, [fully unsupported by April 17](https://github.com/actions/runner-images/issues/14254) | H | S | Move to `ubuntu-24.04` (minimum glibc rises), or build in a Debian 12 container to keep old systems |
| Desktop entry | Alacritty/Ghostty: `Categories=System;TerminalEmulator;`, `Comment`, `Keywords`, `TryExec`, New Window action | Released .deb has `Categories=` empty and nothing else [ran], so menus may misfile it | H | S | `bundle.linux.deb.desktopTemplate` |
| Default-terminal support | [xdg-terminal-exec](https://github.com/Vladimir-csp/xdg-terminal-exec) requires the category plus `X-TerminalArgExec`; WezTerm's .deb registers `x-terminal-emulator` | Neither. **No `-e`, no command or directory argument at all**, so it can't be a default terminal | H | M | CLI args in main.rs, then the keys, `deb.provides` and `postInstallScript` |
| .deb metadata | - | `Description: (none)`, `Maintainer: mathterm`, no copyright file [ran] | M | S | `shortDescription`, `longDescription`, Cargo `authors`, `licenseFile` |
| NVIDIA/WebKitGTK blank windows | Tauri documents `__NV_DISABLE_EXPLICIT_SYNC=1` first, then `WEBKIT_DISABLE_DMABUF_RENDERER=1` ([docs](https://v2.tauri.app/develop/debug/linux-graphics/)) | Nothing, not even in the README | H | S | README section now. Set in `main()` only after detecting NVIDIA, and **remove it from the shell's environment** |
| Wayland | Native | AppImage forces X11 through its hook (A9): blurry with fractional scaling [inferred] | M | - | Prefer .deb/AUR/COPR; describe AppImage as the fallback |
| arm64 | Everyone | x86_64 only | M | S | `ubuntu-24.04-arm` runners are [free for public repos](https://github.blog/changelog/2025-08-07-arm64-hosted-runners-for-public-repositories-are-now-generally-available/). ARM AppImages [must be built on ARM](https://v2.tauri.app/distribute/appimage/) |
| AppImage size | - | 82 MB against a 3.4 MB .deb [ran] | L | - | Inherent: it bundles WebKitGTK |
| AUR | Arch users expect it | None | M | S | `mathterm-bin` from the .deb. Best reach per hour on Linux |
| Fedora COPR / .rpm | WezTerm keeps `.copr` in its repo | None | M | S-M | Tauri builds `rpm`; COPR hosts and updates it |
| Nix | Ghostty keeps a flake for dev builds | None | L | M | Wait for a contributor |
| Snap | WezTerm/Ghostty-class projects only: classic confinement is [reserved for mature, well-known apps](https://forum.snapcraft.io/t/classic-confinement-request-bossterm/49853) | None | L | - | Skip |
| Flatpak | Shell must run through `flatpak-spawn --host` over D-Bus, with [job-control and tty problems](https://discourse.gnome.org/t/vte-terminal-inside-flatpak/580). Ghostty builds one in CI but doesn't list it on its install page | None | L | L | Skip. `foreground` (`tcgetpgrp` + `ps`) would also break in the sandbox [inferred] |
| Updates | Distro repositories | None. The Tauri updater also has .deb/.rpm install code via `pkexec` ([source](https://github.com/tauri-apps/plugins-workspace/blob/v2/plugins/updater/src/updater.rs)), though its docs only describe AppImage | M | S | Updater for AppImage; notify only for packages |

## D. Windows

Not worthwhile now. Needed: a shell picker instead of `$SHELL -l`; ConPTY (portable-pty supports it) and its resize repaints,
which auto-detect's reflow would have to handle; no `process_group_leader`, so `autoDetectIgnore` stops working; WebView2
(Chromium) re-measurement of KaTeX; `open_url` without `cmd /c start`; NSIS installer; signing (Azure Artifact Signing's price
didn't load, unverified). Weeks of work, plus a third platform to support alone, while Linux is still untested.
Revisit after 1.0. Today: test the WSLg route the README suggests. Impact M, effort L.

## E. Reliability and support features

| Gap | Who does it well, and the detail that makes it good | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| Crash reports | Ghostty saves them locally, never sends them, lists them with `+crash-report`, and warns they contain stack memory ([README](https://github.com/ghostty-org/ghostty#crash-reports)) | None, and release builds are `strip = true`, so backtraces have no names | H | S-M | Panic hook → `~/.local/state/mathterm/`; keep debug symbols as a CI artifact |
| Logs | WezTerm debug overlay, kitty `--debug-*` | None | M | S | `tauri-plugin-log`; never log terminal contents |
| "Copy debug info" | Every tracker asks for it | The issue form asks for the version, but the app doesn't show it off macOS | M | S | Menu item: version, commit, OS, WebKit version, renderer in use, config |
| Version on the command line | All rivals | No `--version`, no args at all | M | S | `std::env::args` |
| Confirm close with a running program | iTerm2, Ghostty, kitty | None. Together with A1, close is the most dangerous action in the app | H | S | `foreground` already knows; `onCloseRequested` |
| Shells survive an app crash or update | WezTerm mux, iTerm2 session restoration | Lost | M | L | A pty server process. Until then recommend tmux |
| Long sessions | - | Not measured. Nothing found that grows during a session except A3 (dev capture is capped) | M | S | Soak test: 24 h of output, watch memory |

## F. Testing

What CI does: Linux only, `cargo check`, `cargo test` (5 tests, all about PDF files), `npm test` (88, headless). **Not covered:**
any pty code (A1-A4 went unnoticed), renderer.js, a real webview, macOS. `release.yml` runs no tests and doesn't wait for
`ci`, so a tag with failing tests still publishes.

| Gap | Who does it well | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| pty lifecycle tests | kitty has `child.py` tests | None | H | S | The scratch harness is most of it: move pty code to its own module and test close/exit/failure |
| macOS CI | Alacritty, kitty, WezTerm, Ghostty | None | H | S | Add `macos-latest` to ci.yml |
| Release gated on tests, as a draft | - | Publishes directly | H | S | `needs:` a test job; `gh release create --draft` |
| End-to-end in a real webview | Ghostty has macOS UI tests; xterm.js runs Playwright | None | H | M | `@wdio/tauri-service` has an embedded driver that [works on macOS](https://v2.tauri.app/develop/tests/webdriver/); plain `tauri-driver` doesn't. Start with one: launch, type `echo hi`, read the buffer, close |
| Screenshot comparison | - | `npm run shot`, by hand, blank about 1 in 6 and always blank on 2026-12-09 (notes/dev.md) | M | M | Run `ui/` in Playwright WebKit with a stubbed bridge (already done once by hand, per the changelog) |
| Conformance | Ghostty runs esctest in CI; Alacritty has 45 recorded "ref" tests | None; relies on xterm.js | M | S-M | esctest against a pty bridged to `@xterm/headless`; save the failures as a baseline |
| Fuzzing | Ghostty: AFL + Valgrind; kitty: sanitizer builds | One-off random formulas | M | S | Random bytes and formulas through `findMath()`: no throw, bounded time |
| Performance tracking | kitty runs `benchmark.py` in CI; Alacritty documents vtebench | Hand measurements in notes | M | S | Fail CI if `scan()` on a fixed screen exceeds a generous bound |
| Dependency and supply chain | WezTerm: `deny.toml` + a cooldown on new crates; Ghostty pins actions by hash; kitty scans dependencies | Actions pinned by tag, no Dependabot, no `cargo deny` | M | S | Dependabot + `cargo deny` + hashes. A terminal sees every password typed |

## G. Project operations

| Gap | Who does it well, and the detail | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| Security policy | kitty: private advisory, reply within 72 h | None, `isSecurityPolicyEnabled: false` | H | S | `SECURITY.md` + enable private reporting |
| Bug report form | - | Only "math renders wrong"; crashes and Linux reports have no form, though the README asks for them | H | S | Add bug and Linux forms |
| Discussions | Ghostty: users open discussions, maintainers promote them; "all issues are actionable" ([CONTRIBUTING](https://github.com/ghostty-org/ghostty/blob/main/CONTRIBUTING.md)). About 6,500 discussions against 2,300 issues | Off | M | S | Turn on; questions and ideas go there |
| Contributing guide | Alacritty, Ghostty | None (`notes/dev.md` is close) | M | S | Short file: build, test, AI rule |
| Release notes | Alacritty keeps a user-facing CHANGELOG | v0.2.0's notes are one PR title; the real changelog is developer notes | M | S | `CHANGELOG.md` in user terms, used as the release body |
| Version in one place | - | Bumped by hand in 3 files | L | S | Drop `version` from `tauri.conf.json` (falls back to Cargo) + CI check that the tag matches |
| Release candidates | Alacritty: `-rc1`, fixes only, then release | None | M | S | From 0.5 |
| Third-party licenses | WezTerm has `licenses/` | None shipped, though the app contains KaTeX, xterm.js (MIT), pdf.js (Apache-2.0), KaTeX fonts, and about 470 crates in the lock graph, 7 of them MPL-2.0. MIT and Apache require the notice | H | S | `cargo about` + the npm LICENSE files → `THIRD_PARTY.txt` in the bundle, opened from the menu |
| Telemetry stance | WezTerm's [PRIVACY.md](https://github.com/wezterm/wezterm/blob/main/PRIVACY.md) also explains why macOS blames the terminal for permission prompts | Unstated (none exists in the code) | M | S | One README line, plus the update check and its off switch once it exists |
| Website | All rivals | None, `homepageUrl` empty | M | S-M | One GitHub Pages page: video, install, config reference |
| Repo description | - | Says "A macOS terminal", though Linux ships | L | S | Edit |
| Governance | Ghostty is fiscally sponsored by Hack Club, which keeps 7% ([docs](https://ghostty.org/docs/sponsor)) | One person | L | - | Nothing until there are co-maintainers |
| Sponsorship | See below: don't expect income | None | L | S | `FUNDING.yml` at 1.0 |
| AI-written code | Ghostty accepts AI help if it's disclosed and understood ([policy](https://github.com/ghostty-org/ghostty/blob/main/AI_POLICY.md)); Alacritty bans it for contributions | README discloses it openly, which is right | M | - | Answer doubts with evidence: pty tests, esctest results, fuzzing, fast security replies. A1 found by a stranger would confirm the prejudice |

### What launching and growing cost the others
- **Ghostty** (65k stars): private beta, ended at about 5,000 users with 28,000 in the Discord; the author "didn't anticipate the
  hype", fewer than 10 moderators handled 30,000 people, and 1.0 was "less complete than I would have liked"
  ([reflection](https://mitchellh.com/writing/ghostty-1-0-reflection)). Now gates first-time contributors with a vouch system,
  because AI makes plausible low-quality pull requests trivial.
- **WezTerm** (30k): "I cannot keep up with the backlog of issues; it's turned into real work"; average sponsor $5/month
  ([sponsors page](https://github.com/sponsors/wez)). 2,071 open issues and PRs, last stable release February 2024, commits as recent as yesterday.
  Users stuck on stable [ask for releases](https://github.com/wezterm/wezterm/issues/7825). Lesson: make releasing a button.
- **kitty** (36k): 10 open issues and PRs out of about 9,800, closed fast by one full-time maintainer living on donations across his projects.
- Pattern: triage, not code, eats the time. Fewer platforms and a strict bug form are the cheapest defenses.

## H. Path from v0.2.0 to 1.0

Effort is for one developer with AI help. Known cash cost: **$99/yr**. Public-repo CI, including arm64, is free. A domain is optional (not priced).

1. **0.2.1, days.** A1-A4, README Gatekeeper text (A17), desktop entry and .deb metadata.
   *Gate:* pty close/exit/failure tests pass in CI on macOS and Linux.
2. **0.3, about a week plus Apple's approval.** Developer ID, notarization, entitlements, usage strings, tested minimum macOS, DMG, own Homebrew tap, license file, SECURITY.md, bug forms.
   *Gate:* a fresh Mac opens the download with no workaround (`spctl` says `accepted`), and a mic or camera request from a shell program shows a prompt.
3. **0.4, 1-2 weeks.** Updater, crash log, wake/WebGL recovery, close confirmation, release job gated on tests, CI off `ubuntu-22.04` (**before 2027-04-17**).
   *Gate:* 0.4.0 updates itself to 0.4.1 on both architectures; killing the web process on either OS leaves a usable window.
4. **0.5, Linux for real, 1-2 weeks.** X11, Wayland, NVIDIA on hardware; AppImage environment; CLI arguments and default-terminal keys; arm64, AUR, COPR.
   *Gate:* one non-author uses it daily on Linux for two weeks. If that fails, label Linux "experimental" and don't hold 1.0 for it.
5. **0.6-0.9, set by the other reports** (tabs, splits, config and so on). One end-to-end test, esctest baseline, fuzzing, performance bound, release candidates.
   *Gate:* 20-50 daily users, no data-loss or crash bug open, 30 days without a hotfix.
6. **1.0, then promote** (Show HN and the like). Website, CHANGELOG, official Homebrew cask once at 225 stars (or submitted by someone else at 75).
   *Gate:* every earlier gate still holds.

A small launch to the LaTeX, nvim and Claude Code crowd fits after step 2. The wide one shouldn't come before step 5:
a first impression on Hacker News comes once.

## I. Small details worth copying
- WezTerm's PRIVACY.md explains the "wants to access your Contacts" prompt as coming from the program, not the terminal.
- Usage strings that say "An application in Alacritty would like to..." instead of blaming the terminal.
- kitty turns off its update check in distro builds automatically.
- Ghostty's crash command, with an honest warning about what a report contains.
- `Keywords=terminal;tty;pty;` so launcher search finds it, and a right-click "New Window".
- WezTerm unsets AppImage's `ARGV0`, so programs don't show up as "WezTerm.AppImage".
- Finder's "New Ghostty Window Here".
- Cask `zap` lists the config and cache paths for a clean uninstall.

## J. Not verified
- The app was not launched. A1-A3 come from the harness plus reading Tauri's code; Cmd-Q (rather than closing a window) was not tested.
- Nothing was run on Linux: A5, A9, A10, A11 and all of section C's behavior claims are from source or docs.
- Mic, camera and AppleScript failure under the current signature: inferred from the empty entitlements and missing strings.
- Permissions resetting between ad-hoc builds, and glyph corruption after sleep in WKWebView: plausible, not reproduced.
- Which macOS versions v0.2.0 really runs on. Azure signing price. How Hacker News receives AI-written terminals (searches found nothing solid).
