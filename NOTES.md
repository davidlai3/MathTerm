# mathterm notes

A terminal that typesets LaTeX natively (KaTeX, vector text) instead of approximating it with Unicode or images.
The main feature is auto-detect: math in any program's output is typeset in place. It also shows PDFs in a pane, and images
(in markdown notes in nvim, and printed in the shell).

| File | What's in it |
|---|---|
| [notes/architecture.md](notes/architecture.md) | Source files and what each does; config, themes, zoom, keybindings |
| [notes/auto-detect.md](notes/auto-detect.md) | How auto-detect finds, sizes and draws math |
| [notes/dev.md](notes/dev.md) | Building, the screenshot hooks, gotchas |
| [notes/plans.md](notes/plans.md) | Known issues and plans, roughly in priority order |
| [notes/cross-platform.md](notes/cross-platform.md) | Linux support: what was done, what is still unchecked |
| [notes/changelog.md](notes/changelog.md) | What changed and why, newest first |
