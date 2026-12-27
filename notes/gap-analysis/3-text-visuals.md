# 3. Fonts, text rendering, color, visual polish

Checked 2026-12-24 against mathterm v0.2.0 (@xterm/xterm 6.0.0, addon-webgl 0.19.0).

**Evidence labels**
- **[ran]**: I ran it. Either `@xterm/headless`, or mathterm's real `ui/index.html` in an offscreen WKWebView with a stubbed `__TAURI__` at 2x scale (no visible window). Harness and images: `/private/tmp/claude-501/s/154263879037/scratchpad/swarm/3work/t/` (`wk.swift`, `def.png`, `jb.png`, `user.png`, `fixA.png`, `C.png`, `D.png`, `E.png`, `F.png`, `F2.png`, `G.png`, `H.png`).
- **[read]**: read in source or docs.
- **[inferred]**: reasoning, not tested.

The harness is not the Tauri app itself. It uses the same system WebKit, the same page and a plain `WKWebViewConfiguration`. Nothing was checked on Linux/WebKitGTK, on a real display, or in the running app.

Sources for "who does it well": Ghostty [Config.zig](https://github.com/ghostty-org/ghostty/blob/main/src/config/Config.zig) (main; latest release 1.4.0, 2026-10-27), kitty [definition.py](https://github.com/kovidgoyal/kitty/blob/master/kitty/options/definition.py) and [changelog](https://github.com/kovidgoyal/kitty/blob/master/docs/changelog.rst) (latest 0.51.1; "1.0.0 [future]" is unreleased), [WezTerm fonts](https://wezterm.org/config/fonts.html), [iTerm2 text](https://iterm2.com/documentation-preferences-profiles-text.html) and [colors](https://iterm2.com/documentation-preferences-profiles-colors.html), [Windows Terminal appearance](https://learn.microsoft.com/en-us/windows/terminal/customize-settings/profile-appearance), [alacritty.5](https://github.com/alacritty/alacritty/blob/master/extra/man/alacritty.5.scd).

---

## A. Bugs in the current code

| # | Bug | Evidence | Fix |
|---|---|---|---|
| A1 | **User-installed fonts are measured with the wrong font.** WebKit doesn't resolve fonts from `~/Library/Fonts` on a detached canvas or an `OffscreenCanvas`; xterm measures the cell on an `OffscreenCanvas` (`CharSizeService.ts`, `TextMetricsMeasureStrategy`). With `"fontFamily": "'JetBrainsMono Nerd Font Mono'"` the cell comes out 13px wide instead of 8.4px: huge gaps, 57 columns where 93 fit. With `, Menlo` after it, Menlo's width is used, which only looks right because the two are nearly equal. Any font with another width (Iosevka is narrower) would be spaced wrong. | [ran] `jb.png`; W = 13.21 detached/offscreen, 8.40 on an attached canvas | Load the font as bytes: Rust finds the file, `new FontFace(name, bytes)`. A url `@font-face` resolves correctly on all three canvas kinds [ran]; `src: local()` does not [ran]. |
| A2 | **Two fonts mixed on screen.** The WebGL atlas warm-up draws ASCII 33-125 in default colors on a detached canvas (`TextureAtlas.ts:120-131`, `domContainer` undefined), so default-colored text is drawn in the fallback font while colored/bold text uses the chosen one. The user's own config (`'JetBrainsMono Nerd Font Mono', Menlo, monospace`) hits this: plain text is Menlo. | [ran] `fixA.png` (row 1 Menlo, row 2 JetBrains Mono); `fixB.png` after `clearTextureAtlas()`, both right. Same bug reported upstream from a real Tauri 2 app: [xterm.js #6442](https://github.com/xtermjs/xterm.js/issues/6442) (2026-12-23, open) | Same fix as A1. Stopgap: `webgl.clearTextureAtlas()` once warm-up is done. |
| A3 | `automath.js:150-153` `textStyle` measures on a detached canvas too, so joined/reflowed rows get the wrong `letter-spacing` with a user font whose width differs from the fallback. | [ran] measurement; visual effect [inferred] | Same as A1, or append the canvas. |
| A4 | **`"lineHeight": 0.9` leaves a dead window: the shell never starts.** xterm throws for lineHeight < 1 and scrollSensitivity <= 0; the throw in `applyConfig` (`renderer.js:195-198`) rejects the `Promise.all` before `start`, with no message. A config file containing `null` does the same. | [ran] `started: false`, "lineHeight cannot be less than 1" | try/catch per option + `flash`; always reach `start`. |
| A5 | **OSC 10/11/4 colors are ignored by everything mathterm draws.** Overlays read `term.options.theme` (`automath.js:97,110,125`) and the padding reads `--bg`; xterm keeps dynamic colors in its ThemeService. After `OSC 11` a cream screen has black math boxes and a black frame. | [ran] `C.png` | Read colors from `term._core._themeService.colors` and update `--bg` on its `onChangeColors`. |
| A6 | Opening or closing find resets colors a program set with OSC 4/10/11/12: `setActiveMatchColor` (`renderer.js:129`) reassigns `options.theme`, which reloads the whole theme. | [ran] bg `#fdf6e3` -> `#1e1e1e` on `openFind()` | Change only the one color through the theme service. |
| A7 | **Selection isn't shown over math.** The opaque overlay hides the highlight, on the math and on all text redrawn after it in a joined row. The copied text is right. Find matches should be hidden the same way [inferred]. | [ran] `D.png` | On `onSelectionChange`, tint or drop overlays that intersect the selection. |
| A8 | **The bottom row is clipped in some window sizes.** `#term` has 4px padding with `box-sizing: border-box` (`index.html:11`); FitAddon reads the parent's computed height, which includes that padding, and only subtracts padding on `.xterm` itself. At the default font, 128 of 601 heights from 300 to 900px overflow by 1-4px. | [ran] 97px window: grid ends at 99px. Count is computed from the same formula | Move the padding to `.xterm`. |
| A9 | Ligatures appear only next to math. xterm draws `!=` as two glyphs, but a joined row is CSS text and the browser applies `calt`, so `!=` turns into a ligature on any line that has math (fonts with ligatures only). | [ran] `H.png` | Set `font-feature-settings` on overlay text explicitly, *after* the `font:` shorthand, which resets it (`E2.png`). |
| A10 | `COLORTERM` isn't set (`main.rs` sets only TERM, MATHTERM, PATH, LANG), and there's no `TERM_PROGRAM`. Launched from the Dock, programs that check it fall back to 256 colors although the renderer does truecolor. xterm.js also answers DECRQSS SGR with a fixed `0m` and XTGETTCAP with nothing, so probing doesn't help either. | [read] grep; [ran] Node's `getColorDepth`: 8 bits without it, 24 with it; [ran] headless queries | `cmd.env("COLORTERM", "truecolor")` plus `TERM_PROGRAM` / `TERM_PROGRAM_VERSION`. One line each. |

---

## B. Options that exist in xterm 6.0.0, and their value in mathterm today

Values read back from the running page [ran] unless marked. "Exposed" = settable in `config.json`.

| Option | Now | Exposed | Note |
|---|---|---|---|
| `fontFamily` | `Menlo, 'DejaVu Sans Mono', monospace` | yes | Replaces the whole list, so a typo falls to a proportional font. Always append `, monospace`. |
| `fontSize` | 14 | yes | Zoom is whole px, 6-48. |
| `lineHeight` | 1.2 | yes | Can't go below 1; throws (A4). |
| `letterSpacing` | 0 | no | Unit is **device** px, not CSS px: 1 at 2x gives 0.5px. |
| `fontWeight` / `fontWeightBold` | normal / bold | no | Accepts 1-1000, so variable-font weights work [read]. Overlays hardcode bold. |
| `cursorStyle`, `cursorBlink`, `cursorWidth`, `cursorInactiveStyle` | block, false, 1, outline | no | DECSCUSR works. Trap: ncurses' `cnorm` for xterm-256color is `CSI ?12l`, and xterm 6.0 writes that into `options.cursorBlink`, so a user's blink setting is lost after the first ncurses program [ran]. 6.1 beta puts it behind `quirks.allowSetCursorBlink`. |
| `minimumContrastRatio` | 1 (off) | no | Overlays don't apply it; they'd differ from the text around them. |
| `drawBoldTextInBrightColors` | true | no | `automath.js:115` hardcodes the same rule: change both. |
| `customGlyphs` | true | no | WebGL only. |
| `rescaleOverlappingGlyphs` | false | no | Fixes overlapping circled digits [ran] `G.png`. |
| `smoothScrollDuration` | 0 | no | Animates in whole rows, not pixels. |
| `scrollback` | 1000 | no | Low; kitty 2000, Ghostty 50 MB. |
| `allowTransparency` | false | no | Must be set before `open()`; mathterm opens before it reads the config. |
| `theme.selectionForeground`, `scrollbarSlider*`, `extendedAnsi` | unset | via theme object | `palette()` (`automath.js:96`) ignores `extendedAnsi`. |
| `overviewRuler.width` | unset (14px scrollbar) | no | Also sets the scrollbar's width. |

---

## C. Gaps

### Fonts and glyphs

| Gap | Who does it well, and the detail that makes it good | mathterm now | Impact | Effort | How, in this stack |
|---|---|---|---|---|---|
| Emoji and grapheme width | Ghostty defaults to Unicode grapheme width and supports mode 2027; kitty tracks Unicode 18 | Unicode 6 tables: 😀 🚀 ✅ are 1 cell, 👍🏽 splits into two glyphs, the family emoji into three [ran] `def.png`. Shells and tmux count 2, so the cursor drifts | H | S | `@xterm/addon-unicode-graphemes` 0.4.0: 😀 = 2, ❤️ = 2, family = 2 [ran]. Still marked experimental; test against zsh/tmux. No mode 2027 in 6.0.0 |
| Bundled default font | Ghostty embeds JetBrains Mono (variable + italic); WezTerm bundles JetBrains Mono, Nerd Font Symbols, Noto Color Emoji. Looks the same on every machine | System Menlo / DejaVu Sans Mono (`renderer.js:27`) | H | S | woff2 in `ui/vendor/fonts` + `@font-face`; CSP already allows `font-src 'self'`. **Await `document.fonts.load()` before `new Terminal`**, or the first measurement is wrong. Avoids A1/A2 for the default |
| Nerd Font symbols out of the box | Ghostty embeds "Symbols Only" and scales icons to the cell (`adjust-icon-height`); WezTerm has it in the default fallback | Empty boxes for U+F121, U+F09B, U+E718 [ran] `def.png` | H | S | Bundle Symbols Nerd Font Mono as the last `@font-face` with a `unicode-range`. The Mono variant is one cell wide, so no constraint code. Per-icon sizing needs an atlas patch |
| Any installed font works | All native terminals | A1, A2 | H | M | Rust `fontdb` or `font-kit` -> bytes -> `FontFace`. Also gives the bytes for ligature tables |
| Ligatures | Ghostty, kitty, WezTerm, iTerm2; Ghostty and kitty break the ligature under the cursor | None | H | S-M | `@xterm/addon-ligatures` 0.10.0 needs `queryLocalFonts` to read the font; WebKit lacks it [ran], so it silently uses its fixed fallback list (~50 sequences). That works: a character joiner with such a list drew real ligatures in WebKit + WebGL [ran] `E.png`. xterm un-joins under the cursor and across selection edges [read]. For exact results, feed A1's bytes to the bundled `font-ligatures`. Fix A9 with it. Long runs can be cut off: [PR #6392](https://github.com/xtermjs/xterm.js/pull/6392) |
| Font features (`ss01`, `zero`, `-calt`) | Ghostty `font-feature`; kitty per face | None | M | S | `term.element.style.fontFeatureSettings` + `clearTextureAtlas()`: `"calt" off` took effect in WebKit [ran] `E2.png`. Works because the atlas canvas is attached. `font-variation-settings` untested |
| Variable fonts | Ghostty `font-variation`, kitty choose-fonts UI | Weight not exposed | M | S | `fontWeight: 450` for the weight axis; other axes untested |
| Separate bold / italic family | Ghostty `font-family-bold`, kitty `bold_font` | One family | L | S | Compose one `@font-face` family from different files |
| Font fallback list and per-range maps | kitty `symbol_map`, Ghostty `font-codepoint-map` | CSS fallback works; no ranges | M | S | `@font-face { unicode-range }` is this feature natively. Needs bytes or url sources, not `local()` (A1) |
| Cell width / height / baseline tweaks | Ghostty `adjust-cell-*`, `adjust-font-baseline`; kitty `modify_font` | `lineHeight` only | M | S / L | Width: `letterSpacing`. Height < 1.0 and baseline need a patched addon |
| Text is squeezed at the default size | Ghostty rounds the cell to the nearest pixel (`Metrics.zig:265`) | xterm **floors**: Menlo 14px advances 8.43px in an 8px cell, 5.1% tight; 13px -4.1%, 15px -0.3% [ran] | M | S | Set `letterSpacing` to `round(w*dpr) - floor(w*dpr)`: gives 8.5px [ran] `G.png`. Redo on font, zoom and dpr change |
| Box drawing and blocks | All good ones draw these | Works: 128/128 box, 32/32 block [ran, counted in source]. DOM renderer uses the font | - | - | - |
| Powerline | Ghostty, kitty, iTerm2 draw them | 17 of 53 in U+E0A0-E0D4: triangles, semicircles, branch, lock. Flames, pixels, trapezoids come from the font | L | S | 6.1 beta covers U+E0A0-E0D4 |
| Braille (btop, plots) | kitty, Ghostty draw them | 0/256: font glyphs, look differs per font [ran] | M | S | 6.1 beta |
| Legacy computing symbols | kitty, Ghostty | 31 of 256; sextants are missing-glyph boxes [ran] | M | S | 6.1 beta covers U+1FB00-1FBFF, plus branch symbols U+F5D0-F60D and progress U+EE00-EE0B. Octants (U+1CD00) aren't in its documented list |
| Line thickness of box glyphs | Ghostty `adjust-box-thickness`, kitty `box_drawing_scale` | Fixed | L | M | Addon patch |
| Ambiguous width as double | iTerm2 setting, for CJK users | Always 1 | L | S | Custom `unicode.register` provider |
| CJK | Everyone | Works, 2 cells [ran]. Fallback font is the system's choice | L | S | Document a CJK entry in `fontFamily` |
| RTL / bidi | iTerm2 (on by default per its docs); kitty in unreleased 1.0 | Letters in logical order, unjoined [ran] `def.png` | L | L | Not in xterm.js ([#701](https://github.com/xtermjs/xterm.js/issues/701), open since 2017). A third-party `xterm-addon-bidi` exists; not evaluated |

### Text rendering

| Gap | Who does it well, and the detail | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| Thickness / smoothing | Ghostty `font-thicken` + strength; kitty `macos_thicken_font`, `text_composition_strategy`; iTerm2 thin strokes | WebKit's rasterizer, no control | M | S | `fontWeight` with a variable font is the practical knob. `-webkit-font-smoothing` on canvas text untested |
| Gamma-correct blending | Ghostty `alpha-blending = linear-corrected`; kitty gamma + contrast | sRGB blend, done by Canvas 2D | L | L | Would need a different shader and coverage-only atlas |
| Minimum contrast | Ghostty, kitty (HSLuv, keeps hue), iTerm2, Windows Terminal `adjustIndistinguishableColors` | One option away | M | S | `minimumContrastRatio`; skips box and powerline glyphs. Apply the same rule in `cellColor()` |
| Bold as bright | Ghostty default off, plus `bold-color`; Windows Terminal bold/bright/all/none | Forced on | M | S | `drawBoldTextInBrightColors` + `automath.js:115`. `bold-color`: not available |
| Faint strength | Ghostty `faint-opacity`, kitty `dim_opacity` | Fixed 50% | L | M | Constant in the addon |
| Underlines | kitty: 4 undercurl styles, adjustable gaps at descenders; Ghostty position and thickness | Single, double, curly, dotted, dashed, colored, with descender gaps: all draw. Curly is thin and shallow at 14px [ran] `def.png`. Overlay text knows only plain underline (`automath.js:129`) | M | S / M | Overlays: use `getUnderlineStyle` / `getUnderlineColor` (public in 6.1). Shape and thickness: addon patch |
| Blinking text (SGR 5) | kitty, in step with the cursor | Not drawn | L | S | `blinkIntervalDuration` in 6.1 beta |

### Cursor and selection

| Gap | Who does it well, and the detail | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| Cursor settings | Everyone | Good defaults (block, hollow when unfocused), nothing configurable except colors | M | S | Pass the options through; mind the `CSI ?12l` trap in section B |
| Bar at the prompt | Ghostty shell integration switches to a bar at the prompt | No | M | S | Needs shell integration; DECSCUSR already works |
| Blink easing, stop when idle | kitty easing curves, stops after 15s | Hard on/off at 600ms; 6.1 stops after 5 min | L | M | A DOM cursor could animate with CSS |
| Cursor trail / smooth cursor | kitty `cursor_trail` plus shader variants | No | M | M | A div over `.xterm-screen` following `onCursorMove` + CSS transition; no renderer change. Skip under `prefers-reduced-motion` |
| Cursor color by cell | Ghostty `cursor-color`, `cursor-text`, `cursor-opacity` | `cursor` / `cursorAccent` work; no "invert the cell" mode | L | M | Addon patch |
| Selection colors | Ghostty can use the cell's own fg/bg | Works, keeps syntax colors; gray `#4d4d4d` in the default theme | L | S | Theme keys |
| Selection over math | (ours only) | A7 | H | S | See A7 |

### Window, padding, chrome

| Gap | Who does it well, and the detail | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| Even padding | Ghostty `window-padding-balance`; kitty centers the grid by default | 4px left, 16px right at 700px wide: FitAddon always reserves 14px for the scrollbar [ran] | M | S | Own `proposeDimensions` (~10 lines) with an overlay scrollbar, leftover split both ways. Fixes A8 too |
| Configurable padding | All | Hardcoded 4px (`index.html:11`) | M | S | CSS variable |
| Padding takes the app's background | Ghostty `window-padding-color = extend`, with rules against ugly cases; kitty `neighboring_cell` | nvim or a status bar gets a frame in the terminal's color | M | S-M | On render, when all edge cells share a background, set the matching side of `#term` to it. `automath.js`'s `cellColor` already does the lookup |
| Background opacity | All | No | M | M | Tauri `transparent: true` + `macOSPrivateApi`; `allowTransparency` before `open()`, so read the config first. **Conflict:** the source shows through translucent overlays [ran] `F.png`. Cutting holes in the canvas with `clip-path: path(evenodd, ...)` fixes that [ran] `F2.png`; its cost while scrolling is unmeasured |
| Blur / glass | Ghostty blur and macOS 26 glass; Windows Terminal acrylic | No | M | S after opacity | Tauri `windowEffects` (macOS; unsupported on Linux) |
| Background image | Ghostty fit/position/opacity; kitty | No | L | S after opacity | CSS on `body`; same overlay conflict. CSP needs an `img-src` for user files |
| Titlebar matches the theme | Ghostty default `transparent`: takes the background color, follows OSC 11 live | Stock titlebar in the *system* appearance: a light bar over a dark terminal in light mode [inferred] | H | S | `titleBarStyle: "Transparent"` + window `backgroundColor`, or at least set the window theme from the background's luminance |
| Hidden titlebar / tabs in the titlebar | Ghostty, WezTerm, kitty | No | M | S / M | `titleBarStyle: "Overlay"`, `hiddenTitle`, `trafficLightPosition`; drag region needed. Tabs belong to the windowing report |
| Launch flash and jump | Native terminals show the first frame finished | Window is visible at 700x430, then resized, then centered; page is `#1e1e1e` until the config loads (`index.html:10`), and no window `backgroundColor` is set [read; not watched live] | H | S | `visible: false`, show after `centerLaunchWindow`; set `backgroundColor` from Rust |
| Grid size while resizing | Ghostty: centered "80 x 25", hidden after 750ms, not on the first layout | No | M | S | `flash()` from `refit`, skipping the first call |
| Resize quality | kitty debounces the pty resize (0.1s / 0.5s) but redraws live | Fits and sends `resize` on every event; programs get a burst of SIGWINCH | M | S | Fit at once, debounce `pty.resize` ~50ms. Visual smoothness not checked |
| Resize in cell steps | Ghostty, kitty (off by default) | No | L | S | `NSWindow.contentResizeIncrements` via objc2 |
| Scrollbar look | macOS overlay style; kitty rounded, grows on hover | VS Code style: 14px, square corners (`border-radius: 0`) [ran]; fades out | L | S | CSS on `.scrollbar > .slider` |
| Dim unfocused window or split | Ghostty splits at 0.7 opacity; kitty `inactive_text_alpha` | Only the hollow cursor | L | S | CSS opacity on blur; covers overlays too |
| Bell | Ghostty: dock bounce + bell in the title; kitty flash, dock badge | **Nothing at all**; `onBell` has no listener [ran, grep] | M | S | `term.onBell` -> CSS flash + `requestUserAttention` |
| Icon variants | Ghostty: 8 variants, custom colors | One icon | L | S | `NSApplication.applicationIconImage` at runtime; skip for now |

### Color and themes

| Gap | Who does it well, and the detail | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| Default theme quality | Most rivals ship a tuned default (not measured here) | Tango on `#1e1e1e`: blue 2.8:1, red 2.8, magenta 2.5, brightBlack 2.3 [computed]. `ls` directories and comments are hard to read | H | S | Change the default; aim for 4.5:1 except black/brightBlack |
| Theme choice | Ghostty ships hundreds, one line to pick; kitty themes kitten previews live | 2 dark themes, no light one | H | S | Generate `themes.js` from iTerm2-Color-Schemes (check licenses). Live picker: M |
| Light/dark switching | Ghostty `theme = light:X,dark:Y`; also kitty, iTerm2 | No | H | S | `matchMedia('(prefers-color-scheme: dark)')` + `applyTheme`; overlays rebuild already. Tell programs too: mode 2031 / `CSI ?996n` are unanswered in 6.0.0 [ran], on by default in 6.1 |
| Import a theme | iTerm2 `.itermcolors`, Ghostty theme files | Must hand-write an ITheme object | M | S | Small parser for Ghostty's `key = value` format |
| 256 colors from the theme | Ghostty `palette-generate` (off by default), kitty `palette_generate` | Fixed cube | L | S | Fill `theme.extendedAnsi`; make `palette()` read it |
| UI colors follow the theme | - | Find highlight colors are hardcoded for dark themes (`renderer.js:126-128`) | M | S | Derive from the theme |
| IME composition box | kitty `ime_preedit_style` | Black box, white text in every theme [ran] | M | S | 3 lines of CSS on `.composition-view` |
| Wide gamut (P3) | Ghostty `window-colorspace`, kitty `macos_colorspace` (both default sRGB) | sRGB; colors are 8-bit ints all through xterm | L | L | `drawingBufferColorSpace` exists in WebKit [ran], but it would reinterpret every color and the overlays would stop matching. Skip |
| Truecolor | Everyone | Renders fine, but isn't advertised (A10) | H | S | A10 |

### Motion and effects

| Gap | Who does it well, and the detail | mathterm now | Impact | Effort | How |
|---|---|---|---|---|---|
| Pixel-smooth scrolling | kitty since 0.46 (2026-03), on by default. **Not** Ghostty ([#2053](https://github.com/ghostty-org/ghostty/issues/2053), open) | Whole rows; `Viewport._handleScroll` rounds to a row [read] | H | M | [PR #6039](https://github.com/xtermjs/xterm.js/pull/6039) (open) keeps the leftover as a `translateY` on `.xterm-screen`. The math layers are children of that element, so they'd move with it. Needs an extra row drawn at the edge to avoid a gap [inferred]. Scrollback only: tmux and nvim still step by rows |
| Custom shaders | Ghostty (Shadertoy-style, cursor and palette uniforms), kitty since 0.49, Windows Terminal | No | M | M-L | A second WebGL pass can sample xterm's canvas, but **math is DOM and won't be in it**. CSS/SVG filters on `#term` cover both, for simple effects only |
| Zoom | Ghostty new windows inherit the size | Whole px steps; a new window goes back to the config size; no pinch. Math scales along | L | S | Pass the size in `new_window`; `gesturechange` for pinch |

---

## D. Conflicts with the math overlays

`automath.js` hides the source by painting an opaque box in the cell's background color, and redraws the rest of the row as CSS text. Consequences:

1. **Opacity, blur, background images, padding images:** opaque boxes show, translucent ones let the source through [ran]. Needs `clip-path` holes in the canvas, or another way to blank the source cells.
2. **Any color rule in the renderer must exist twice:** bold-as-bright, faint, minimum contrast, `extendedAnsi`, OSC colors, selection.
3. **Any text rule must exist twice:** weight, features, ligatures, underline styles, fallback order. `letterSpacing` >= 2 also adds a `char.left` offset the overlays ignore [read].
4. **Shaders** can't include math.
5. **Smooth scrolling** is compatible, by position in the DOM.
6. A cursor trail div must sit above z-index 5 (`.auto-layer`).

The cheapest structural fix: one module that answers "what color and font does this cell have now", reading xterm's ThemeService and options, used by every overlay.

---

## E. First five minutes, as a kitty or Ghostty user

Based on `def.png` and the code; the launch itself wasn't watched.

1. The window appears at one size, then resizes and moves to the center.
2. The titlebar is stock gray or white and doesn't belong to the terminal below it.
3. A starship or powerlevel10k prompt shows empty boxes for icons. Triangles are fine.
4. `ls` directories are dark blue on near-black (2.8:1 when not bold). It looks like an old Linux terminal.
5. Menlo looks slightly cramped sideways but airy vertically: cells are 5% narrower than the font, lines are 1.2x.
6. 4px on the left, about 16px on the right.
7. Emoji overlap their neighbors, and the cursor is off after them.
8. They set their usual font. If it's user-installed: wrong spacing, or plain text silently in Menlo.
9. They look for ligatures, opacity and `theme = ...`: none, none, two choices.
10. Trackpad scrolling steps by rows (as in Ghostty; kitty is smoother).

What already looks good: crisp box drawing, colored underlines with gaps at descenders, hollow cursor when unfocused, 120Hz drawing, and the math.

---

## F. Suggested order

1. **One day, mostly one-liners:** A10 truecolor, A4 dead window, A8 padding, graphemes addon, IME colors, bell, resize overlay, `letterSpacing` rounding, expose the section B options.
2. **Look:** bundled font + Nerd symbols, new default theme, light theme, auto switching, titlebar, no launch flash.
3. **Fonts:** load by bytes from Rust (A1-A3), then ligatures and features.
4. **Overlays:** colors from the ThemeService (A5, A6), selection (A7).
5. **Then:** xterm 6.1 when it's released (glyphs, 2031, blink), pixel scrolling, opacity + blur.

## G. Not verified

- Anything on Linux/WebKitGTK, including whether A1/A2 happen there.
- A1/A2 in the installed app itself. The evidence is my harness plus an independent report from another Tauri app.
- Launch flash, titlebar appearance and live-resize smoothness: read from code, not seen.
- Performance of `clip-path` holes, transparency and the graphemes addon.
- Non-weight variable axes; font smoothing CSS on canvas.
- xterm 6.1 beta was read (typings, source), not run in mathterm. Its release date is unknown.
