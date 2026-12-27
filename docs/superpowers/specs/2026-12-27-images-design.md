# Images: design (approved 2026-12-27)

**Why:** see the images in markdown notes while editing them in nvim, usually inside tmux. Programs printing images is
a nice extra. As native to mathterm as possible: nothing to install or configure in nvim or tmux.

**Goals**
- In nvim, `![alt](path)` on its own line shows the image below it, with room made for it.
- Works in tmux: splits, scrolling, zoom, window switches.
- `mathterm-img FILE` prints an image in the shell, inside or outside tmux.
- Cmd-click on an image link in any other output previews it.

**Non-goals (now):** ssh, fetching web images (opening a note would contact outside servers), sixel / iTerm2 / kitty
protocols, images in the middle of a line of text, `![[wiki]]` links, editors other than nvim.

**Must not happen:** the note's file or its modified flag changes; nvim's undo history gains entries; typing stalls;
markers are left behind in nvim after mathterm goes away; an image is drawn over text.

## Approaches

1. Kitty graphics in mathterm + `snacks.nvim`: works over ssh, but needs a plugin, its config and ImageMagick.
2. **Detect links and draw over the screen, like math (picked by the user, for being the most native).** Its two problems,
   no blank rows and an unknown folder, are solved by asking the running nvim over the socket it always listens on.
3. xterm's image addon + `image.nvim`: least code, weakest in tmux, soft on Retina.

## Tried (nvim 0.12.5, tmux 3.7c, the user's config, throwaway server)

- Server process: a child of the pane's `nvim`; socket `$TMPDIR/nvim.$USER/*/nvim.<pid>.0`.
- `nvim --server SOCK --remote-expr` returned the note's full path though nvim was started elsewhere, and added virtual
  lines that `tmux capture-pane` shows as text. 6 ms; buffer still unmodified.
- `render-markdown.nvim` hides the path on screen (`![ast](img/ast.png)` shows as `ast`), so links must come from
  nvim's buffer, not the screen.
- Answers in normal, insert, operator-pending and command-line mode. **No answer at a "Press ENTER" prompt.**

## Design

**Markers.** One per reserved row: `[mt-img <8 hex id> <row>/<rows>x<cols>]`. An id names a registered file
(`~/.cache/mathterm/img/<id>` holds the absolute path, as for PDFs), so screen text can't open arbitrary files.

**Drawing (`ui/images.js`).** On every render, find the markers and draw that row's slice of the image over its `cols`
cells, on an opaque background. Rows are independent, so a half-scrolled image shows its visible part. A row is drawn
only if its marker is whole and the rest of its box is blank: a completion menu over an image hides those rows, not the
menu. Clipped to the pane (`paneRegions`). Images are `<img>` on `blob:` URLs (CSP: `img-src 'self' blob:`), so WebKit
decodes them: PNG, JPEG, GIF, WebP, SVG, at full Retina resolution. File mtimes are polled each second while on screen.

**nvim (Rust `nvim_images` + `ui/nvim-images.lua`, embedded in the binary).** Once a second while the window is visible:
1. Find the nvims shown in this window: descendants of its shell and, if a tmux client runs on its pty, of the panes of
   that client's session.
2. Run the Lua script in each through `--remote-expr`, using the running nvim's own executable. It gets the sizes known
   so far, and returns the image links in visible markdown buffers as absolute paths, resolved from the note's folder.
3. The frontend loads new images to learn their size; the next call reserves their rows.

The script keeps the rows as extmark `virt_lines` in its own namespace, only touching what changed. Marker text is colored
like the background, so it's invisible in another terminal attached to the same session. **Cleanup:** the script's timer
removes everything if mathterm hasn't called for 5 s, which covers quitting, crashes and detaching tmux. No autocommand.
Calls never overlap, run off the main thread, and are killed after 1 s (the "Press ENTER" case).

**Size.** Natural size, shrunk to fit the window's text width and half its height, at least 1 row. One image has one size
per nvim window; if a buffer is in two windows, the narrower one decides (virtual lines belong to the buffer).

**`bin/mathterm-img FILE`.** Registers the file and prints its marker rows. Size from `file`'s output, else 12 rows.
Registrations older than 30 days are deleted at launch; an image that old in the scrollback becomes blank.

**Preview.** A link provider like `links.js` for `![alt](path)`: Cmd-click (Ctrl-click on Linux) shows the image over the
terminal; Esc or a click closes it. Relative paths resolve from the pane's current folder (tmux's `pane_current_path`, or
the foreground process's). Only image files up to 50 MB are read. If the program hides the path, there's nothing to click.

**Config.** `"nvimImages": false` turns off everything that touches nvim. Default on.

**Errors.** Missing or unreadable image: no rows, no message (you may be mid-typing the path). Preview and `mathterm-img`
say what's wrong.

## Checks

- `node --test`: finding markers (split panes, half-scrolled, covered by a menu), link parsing.
- `cargo test`: process and socket matching, registration, the size limit.
- A real nvim in a `tmux -L` test server: rows appear, move with edits, follow a changed path; `&modified` stays 0, undo
  history unchanged; rows gone 5 s after the calls stop.
- In the app: nvim in a tmux split with the user's config, scrolling a note with several images, zoom.

## Risks, to check first

- Virtual lines and `render-markdown.nvim` on the same line while scrolling: tried on one short note only.
- The WebGL renderer under the image layer: the PDF pane does the same, so expected to work.
- Up to about a second before a new link's image appears.

## Changed while building

- A hidden window goes on asking nvim, every third tick, and has its rows kept for 60 s instead of 5: WebKit slows a hidden
  page's timers past 5 s, so the rows came and went.
- Any key closes the preview; only Esc is kept from the shell.

## Later version (user request)

- nvim at a "Press ENTER" prompt doesn't answer, so images stop updating, and past 5 s the rows can vanish until it's
  dismissed. Accepted for the first version. Add it to `notes/plans.md` when this ships.

## Left to the builder

Script layout, how processes are listed on macOS and Linux, layer structure and z-order, preview styling.
