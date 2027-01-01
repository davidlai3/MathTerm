# mathterm

**A terminal that typesets the math in your code.** Write LaTeX in a comment, and mathterm shows the formula right next to
the code that implements it. It works with the terminal editor and shell you already use (nvim, vim, tmux, zsh...): no
plugins, nothing to configure.

![Demo: LaTeX in a C++ comment is typeset in place, edited in nvim, and typeset again. Then Python comments, a Claude Code reply, and a LaTeX paper next to its PDF.](docs/demo.gif)

## What you get

- **Readable formulas in any language.** `$...$` and `$$...$$` in C++, Python or Markdown become real vector text (KaTeX), in
  your comment color.
- **Live editing.** Put the cursor on a formula and you get its LaTeX back. Move away and it's typeset again.
- **Every program, not just your editor.** `cat`, `less`, `git diff`, Claude Code's replies, inside tmux too.
- **PDFs next to the source.** `mathterm-pdf paper.pdf` opens one in a pane and reloads it when it's rebuilt. [More](#pdfs-in-tmux)
- **Images in your notes,** shown below their links in nvim. [More](#images)
- **Still plain text.** Your files aren't touched, and copying a formula gives you its LaTeX.

![nvim editing a markdown file in mathterm: inline and display math typeset in place](docs/nvim.png)

![Claude Code explaining in mathterm why merge sort takes n log n time, with its formulas typeset](docs/claude-code.png)

## Install

### macOS

Apple silicon and Intel.

1. Download `mathterm-macos.zip` from [Releases](https://github.com/davidlai3/MathTerm/releases) and unzip it.
2. Move `mathterm.app` to Applications.
3. The app isn't notarized by Apple yet, so macOS blocks the first launch. Open it once, then allow it under
   **System Settings > Privacy & Security > Open Anyway**. Or run this before opening it:

   ```sh
   xattr -dr com.apple.quarantine /Applications/mathterm.app
   ```

### Linux

x86_64, glibc 2.35+ (Ubuntu 22.04 or newer). Built in CI but not yet tried on real hardware: reports welcome.
From [Releases](https://github.com/davidlai3/MathTerm/releases), either:

- `mathterm-linux-x86_64.AppImage`: `chmod +x mathterm-linux-x86_64.AppImage`, then run it.
- `mathterm-linux-amd64.deb` (Debian, Ubuntu): `sudo apt install ./mathterm-linux-amd64.deb`.

Cmd shortcuts become Ctrl-Shift (Ctrl-Shift-C / Ctrl-Shift-V copy and paste), see [Keys](#keys).

### Windows

Not supported natively. The Linux build may run under WSLg (WSL's Linux GUI support); untested.

### Build from source

Requires Node and Rust (`brew install rust` on macOS, [rustup](https://rustup.rs) on Linux). On Linux also
Tauri's build deps: `sudo apt install build-essential libwebkit2gtk-4.1-dev librsvg2-dev`.

```sh
npm install
npm run app    # macOS: builds mathterm.app and installs it in /Applications
npx tauri build --bundles deb   # Linux: .deb in src-tauri/target/release/bundle/deb/
```

`npm start` runs it from source instead (dev mode).

## How it works

mathterm is a normal terminal: xterm.js in a Tauri window, with your login shell in a pty. After every
redraw it scans the visible text for `$...$`, `$$...$$`, `\(...\)` and `\[...\]`. It then lays typeset
math over the cells where the source sits, in the source's own colors.

- **Editors:** the line under the cursor (or a `$$` block containing it) shows the raw LaTeX, so you can
  edit it, like Obsidian's live preview. Line numbers and splits are handled.
- **Room to breathe:** display math grows into the blank lines around it, which is how Claude Code and most
  markdown lay out equations, so it renders at full size instead of being squeezed into one row.
- **Few false positives:** `$5 and $10` stays text, code fences and `` `inline code` `` are skipped, and
  anything KaTeX can't parse is left alone.
- **No gaps:** math usually renders narrower than its LaTeX source, so the text after it is redrawn
  flush against it.
- **Copy works:** the cells still hold the source, so copying an equation gives you its LaTeX.

Cmd-Shift-M (Ctrl-Shift-M on Linux) toggles detection.

## PDFs in tmux

`mathterm-pdf hw7.pdf` shows a PDF in the pane it runs in: a tmux split next to `nvim hw7.tex`, say,
with `latexmk -pvc` rebuilding it. It reloads when the file changes and keeps your place. Scroll with the
trackpad, or `j`/`k`, `space`/`b`, `g`/`G`, `+`/`-` while its pane is active; `q` closes it. mathterm puts it
on the `PATH` of its shells (and of tmux servers started from them). Local files only. Fillable forms can be
filled in: click a field, type, Esc to get back to the terminal, Cmd-S (Ctrl-Shift-S on Linux) to save over the file.

## Images

- **In your notes:** open a markdown file in nvim, and an image link on its own line (`![tree](img/tree.png)`) shows the
  image below it, in tmux too. There's nothing to install or set up in nvim: mathterm asks it over the socket it
  already has, and makes room with virtual lines, so the file isn't touched. The image updates when its file changes.
  End the alt text with `|center` to center that image: `![tree|center](img/tree.png)`.
- **In the shell:** `mathterm-img plot.png` prints one (`mathterm-img --center plot.png`: in the middle).
- **Anywhere else** (`cat note.md`): Cmd-click an image link (Ctrl-click on Linux) to see it; Esc or a click closes it.

PNG, JPEG, GIF, WebP and SVG; nvim 0.10 or newer. Local files only: images on the web aren't fetched, and it doesn't work over ssh.

## Config

`~/.config/mathterm/config.json`:

```json
{
  "theme": "catppuccin-mocha",
  "fontSize": 14,
  "fontFamily": "Menlo, 'DejaVu Sans Mono', monospace",
  "lineHeight": 1.2,
  "autoDetectIgnore": ["*.tex", "*.sty", "*.cls"],
  "nvimImages": true,
  "renderer": "webgl"
}
```

Built-in themes are `default` and `catppuccin-mocha`. `theme` can also be an object with xterm.js theme
keys (`background`, `foreground`, `black` ... `brightWhite`) to use any other scheme.

`autoDetectIgnore` pauses math detection while the running program was opened on a matching file, e.g.
`nvim hw7.tex`, since a `.tex` source usually has its PDF next to it. Patterns are globs matched against the
file name of each argument, so program names work too (`"htop"`). The value shown is the default. With
nvim's `set title`, switching files with `:e` is picked up as well.

`nvimImages: false` turns off images in nvim; mathterm then never talks to it.

`renderer: "dom"` uses xterm's DOM renderer instead of WebGL (slower scrolling; try it if rows draw stale).

### Keys

| macOS | Linux | |
|---|---|---|
| Cmd-C / Cmd-V | Ctrl-Shift-C / Ctrl-Shift-V | Copy / paste |
| Cmd-N / Cmd-W | Ctrl-Shift-N / window manager | New / close window |
| Cmd-F | Ctrl-Shift-F | Find in scrollback (Enter / Shift-Enter: next / previous, Esc: close) |
| Ctrl-Cmd-F or Fn-F | F11 | Full screen |
| Cmd-+ / Cmd-- / Cmd-0 | Ctrl-+ / Ctrl-- / Ctrl-0 | Zoom in / out / reset |
| Cmd-Shift-M | Ctrl-Shift-M | Toggle math detection |
| Cmd-click | Ctrl-click | Open a link (hover shows the URL) |

## Status

Early prototype. Linux is new and untested outside CI. Known gaps:

- Inline math split across rows by a program that wraps its own output (rather than the terminal wrapping it)
  stays raw LaTeX. Widening the window usually fixes it.
- Tall inline math with text directly above and below is shrunk to fit its row.
- TUIs that draw code blocks without backticks (Claude Code does) can get `$var$`-like text typeset.

Detection is heuristic, so real examples help most. If something renders wrong, please
[open an issue](https://github.com/davidlai3/MathTerm/issues/new/choose) with the raw text.

## Roadmap

- **Detection polish:** check Claude Code's handling of inline `$...$` and `\(...\)`, and recognize code
  blocks drawn without backticks.

The [plans](notes/plans.md) and [changelog](notes/changelog.md) are in `notes/`.

## How this was built

mathterm was built with heavy use of AI: most of the code was written by Claude (Anthropic's model) through
Claude Code, from my direction, testing and bug reports. I set the design and priorities and checked every
change against real use (Claude Code chats, nvim, tmux). The development notes in [`notes/`](notes/) record
what was tried, what broke and why, including approaches that were reverted. Issues and PRs are welcome
either way.

## License

MIT, see [LICENSE](LICENSE).
