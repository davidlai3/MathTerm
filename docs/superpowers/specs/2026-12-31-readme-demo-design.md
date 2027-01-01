# README and demo: design (approved 2026-12-31)

**Why:** win over people whose programming involves math: engineers, competitive programmers, math/physics researchers.
They should come away thinking "I can read the formula next to the code that implements it, without changing my setup."

**Goals**
- Math on screen from the first second, readable at README width (about 830px).
- A viewer who leaves after 5 seconds has still seen the point.
- The demo can be re-recorded with one command when the app changes. (The current video went stale.)

**Non-goals:** sound, captions beyond a short label per scene, showing every feature, app changes.

**Must not happen:** faked rendering, wrong math on screen, personal details on screen (name, paths, plan, status line),
the user's tmux server or config being touched.

## Approaches

1. **Quick cuts, one scene per kind of viewer (picked by the user).** Less story, but everyone sees their own work early.
2. One continuous session: more convincing as a workflow, but slower and speaks to one kind of viewer.
3. Before/after only: instantly clear, but no editing, Claude or PDF. Used as the opening of 1.

## Demo (about 25 s, looping)

| Scene | Length | What happens |
|---|---|---|
| C++ | 6 s | A DP solution in nvim. The LaTeX in its comments is raw, then typeset. |
| Editing | 5 s | The cursor enters the recurrence: source appears. A term is changed, the cursor leaves: it renders. |
| Python | 4 s | numpy code (softmax, gradient step) with typeset comments. |
| Claude Code | 5 s | A real reply explaining an algorithm's running time. |
| Paper | 5 s | tmux: `paper.tex` left, PDF right. A save rebuilds it and the PDF reloads. |

- Autoplaying GIF at `docs/demo.gif`, target under 10 MB. If it's too large or blurry: an mp4, which the user uploads
  through GitHub's website.
- Real app, built from `main`, 88x22 cells with a large font, `catppuccin-mocha`, a throwaway config and `tmux -L`.
- Raw → typeset happens live in one take: nvim's title names a `.tex` file, which pauses detection, and then the real one.
  (Planned as two takes cut together; this turned out simpler.)
- The Claude reply is real, from a short prompt, so it uses a little of the user's quota. Header and status line are kept
  out of frame. Its formulas must avoid `\,` and similar, which Claude Code strips (see `notes/plans.md`).
- The window has to be on screen while recording: off-screen windows capture blank (`notes/dev.md`).
- The scene files and one recording script live in `docs/demo/`. No new dependencies: `screencapture` records, Pillow
  (run by `uv`, as for the icon) writes the GIF. One screenshot per step instead of a video, so a busy machine can't make it stutter.

## README, top to bottom

1. Name, one-sentence pitch aimed at these readers, the demo GIF.
2. Highlights, one or two lines each: code comments, live editing, Claude Code and any other program, PDFs, images, copy
   gives LaTeX. New `nvim.png` and `claude-code.png` (the old ones show a removed table and a wrong formula).
3. Install.
4. How it works, then PDFs, images, config, keys, status, roadmap, how this was built, license: text mostly unchanged.

## Checks

- Look at frames from every scene: math correct, nothing personal, text readable at 830px.
- View the README as GitHub renders it: images load, links work.
- `npm test` still passes (`demo.md` and `demo.py` are only changed if a retake needs it).
