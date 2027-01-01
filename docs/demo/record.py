#!/usr/bin/env -S uv run
# /// script
# dependencies = ["pillow", "pyobjc-framework-Quartz"]
# ///
"""Record docs/demo.gif, docs/nvim.png and docs/claude-code.png from the real app (macOS).

    npx tauri build --no-bundle
    uv run docs/demo/record.py            # every scene, then the GIF
    uv run docs/demo/record.py cpp paper  # retake these, keep the other scenes' frames

One screenshot is taken per step (a key typed, a file saved) and the GIF's timing is set here, so the rendering is the
app's own but a busy machine can't make it stutter. The window has to stay on an unlocked screen; it may be covered.
The claude scene asks Claude Code one real question. Look at its frames: every answer is different.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import Quartz
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
APP = ROOT / "src-tauri/target/release/mathterm"
FRAMES = HERE / "frames"  # gitignored
COLUMNS, ROWS = 88, 22
FONT_PX = 30  # in the picture, which the README shows at about half size
WIDTH = 1640  # the GIF's
CANVAS, TEXT = "#11111b", "#cdd6f4"  # catppuccin-mocha, like the terminal

# --clean: none of the user's config. Terminal colors, so the theme is mathterm's.
NVIM = ("nvim --clean -n --listen {sock} -c 'set notermguicolors number noshowcmd noruler laststatus=0 "
        "noshowmode shortmess+=FWI title titlestring={title} guicursor=n:block-blinkon0,i:ver25-blinkon0' "
        "-c 'hi Comment ctermfg=14' {args}")


class Take:
    """The app running one command instead of a shell, and the frames shot from it."""

    def __init__(self, name, command, columns=COLUMNS, rows=ROWS, ignore=("*.tex",)):
        self.dir = FRAMES / name
        shutil.rmtree(self.dir, ignore_errors=True)
        self.dir.mkdir(parents=True)
        self.tmp = Path(tempfile.mkdtemp(prefix="mtdemo."))
        self.sock = self.tmp / "nvim"
        self.frames = []
        mode = Quartz.CGDisplayCopyDisplayMode(Quartz.CGMainDisplayID())
        scale = Quartz.CGDisplayModeGetPixelWidth(mode) / Quartz.CGDisplayModeGetWidth(mode)
        config = self.tmp / "config.json"
        config.write_text(json.dumps({
            "theme": "catppuccin-mocha", "fontSize": FONT_PX / scale, "columns": columns, "rows": rows,
            "nvimImages": False, "autoDetectIgnore": list(ignore)}))
        shell = self.tmp / "shell"
        shell.write_text(f"#!/bin/bash\ncd '{HERE}'\n{command.replace('{sock}', str(self.sock))}\n")
        shell.chmod(0o755)
        # A bare environment, as from the Dock: no $TMUX, no agent variables.
        env = {k: os.environ[k] for k in ("HOME", "USER", "TMPDIR", "PATH") if k in os.environ}
        self.app = subprocess.Popen([APP], env=env | {
            "LANG": "en_US.UTF-8", "SHELL": str(shell), "MATHTERM_CONFIG": str(config)})
        self.window = self._window()
        time.sleep(3)

    def _window(self):
        for _ in range(100):
            for w in Quartz.CGWindowListCopyWindowInfo(Quartz.kCGWindowListOptionOnScreenOnly, 0):
                if w["kCGWindowOwnerPID"] == self.app.pid and w["kCGWindowBounds"]["Height"] > 300:
                    return w["kCGWindowNumber"]
            time.sleep(0.1)
        raise SystemExit("no mathterm window: is the screen locked?")

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.app.terminate()
        self.app.wait(10)
        shutil.rmtree(self.tmp, ignore_errors=True)
        (self.dir / "frames.json").write_text(json.dumps(self.frames))

    def shot(self, ms, caption, settle=0.25):
        """Show what is on screen now for `ms` milliseconds."""
        time.sleep(settle)
        path = self.dir / f"{len(self.frames):03}.png"
        subprocess.run(["screencapture", "-x", "-o", f"-l{self.window}", path], check=True)
        self.frames.append([path.name, ms, caption])
        return path

    def keys(self, keys):
        subprocess.run(["nvim", "--server", self.sock, "--remote-send", keys], check=True, capture_output=True)

    def type(self, text, ms, caption, step=1):
        for i in range(0, len(text), step):
            self.keys(text[i:i + step].replace("<", "<lt>"))
            self.shot(ms, caption, settle=0.12)


def cpp():
    raw = "LaTeX in your code comments"
    done = "Typeset in place by mathterm"
    edit = "Still plain text: the cursor shows the source"
    # The title names a .tex file at first, which pauses detection. Cmd-Shift-M does the same by hand.
    with Take("cpp", NVIM.format(sock="{sock}", title="off.tex", args="+13 knapsack.cpp")) as t:
        t.shot(2000, raw)
        t.keys(":set titlestring=knapsack.cpp<CR>:<Esc>")
        t.shot(4200, done, settle=1)
        for _ in range(3):
            t.keys("k")
            t.shot(110, edit)
        t.keys("kk")
        t.shot(900, edit)
        t.keys("$F&w")
        t.shot(500, edit)
        t.keys("C")
        t.shot(300, edit)
        t.type(r"\text{if } w_i \le c", 70, edit)
        t.keys("<Esc>")
        t.shot(400, edit)
        for _ in range(4):
            t.keys("j")
            t.shot(110, edit)
        t.shot(2200, edit)


def python():
    with Take("python", NVIM.format(sock="{sock}", title="demo.py", args=f"+11 {ROOT}/demo.py")) as t:
        t.keys("kkztjj")
        t.shot(3800, "Any language, no plugins")


def claude_header(path):
    """Is Claude Code's logo on screen, and so the plan and folder next to it?"""
    r, _, b, _ = Image.open(path).convert("RGBA").getpixel((100, 110))
    return r > b + 60


def claude():
    prompt = "why is merge sort O(n log n)? use latex"
    style = ("Answer in about 60 words. Put the recurrence and its solution each on one line as $$...$$ display math with "
             "blank lines around it, and other math in $...$. No headings, lists, code or backslash-comma spacing.")
    # None of the user's settings (status line, hooks), no tools, no account details (IS_DEMO).
    with Take("claude", "IS_DEMO=1 claude --no-chrome --permission-mode default --setting-sources project --tools '' "
              f"--append-system-prompt '{style}' -- '{prompt}'") as t:
        same, last = 0, None
        while same < 8 and len(t.frames) < 150:  # nothing moves once the reply is done
            now = t.shot(120, "Math in Claude Code's replies", settle=0.05).read_bytes()
            same, last = same + 1 if now == last else 0, now
        t.frames = [f for f in t.frames if not claude_header(t.dir / f[0])]
        t.frames[-1][1] = 4000
        shutil.copy(t.dir / t.frames[-1][0], ROOT / "docs/claude-code.png")


def paper():
    caption = "Papers: the PDF next to its .tex, reloaded on save"
    tmp = Path(tempfile.mkdtemp(prefix="mtpaper."))
    shutil.copy(HERE / "paper.tex", tmp)
    build = ["pdflatex", "-interaction=batchmode", "-halt-on-error", "paper.tex"]
    subprocess.run(build, cwd=tmp, check=True, capture_output=True)
    (tmp / "tmux.conf").write_text("set -g status off\nset -g default-terminal tmux-256color\nset -g escape-time 0\n"
                                   "set -g pane-border-style fg=brightblack\nset -g pane-active-border-style fg=brightblack\n")
    nvim = NVIM.format(sock="{sock}", title="paper.tex", args="+16 paper.tex").replace("'", '"')
    # mathterm pauses detection while a .tex file is open. It asks tmux's default server which file that is, and this is a
    # server of its own, so pause for the program it does see: our stand-in shell.
    try:
        with Take("paper", f"cd '{tmp}'; SHELL=/bin/bash tmux -L mtdemo -f tmux.conf new '{nvim}' \\; split-window -h 'mathterm-pdf paper.pdf' "
                  "\\; select-pane -L", ignore=["shell"]) as t:
            t.shot(1500, caption, settle=3)
            t.keys("i")
            t.type("It is normalized:\n\\[ \\int |\\psi|^2 \\, d^3x = 1. \\]", 60, caption, step=2)
            t.keys("<Esc>:w<CR>")
            subprocess.run(build, cwd=tmp, check=True, capture_output=True)
            t.shot(2800, caption, settle=4)
    finally:
        subprocess.run(["tmux", "-L", "mtdemo", "kill-server"], capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)


def notes():
    with Take("notes", NVIM.format(sock="{sock}", title="demo.md", args=f"+20 {ROOT}/demo.md"), rows=26) as t:
        shutil.copy(t.shot(0, ""), ROOT / "docs/nvim.png")


SCENES = {"cpp": cpp, "python": python, "claude": claude, "paper": paper}  # in the GIF, in this order


def assemble():
    pad, bar = 20, 84
    font = ImageFont.truetype("/System/Library/Fonts/HelveticaNeue.ttc", 38)
    pictures, durations = [], []
    for name in SCENES:
        for file, ms, caption in json.loads((FRAMES / name / "frames.json").read_text()):
            shot = Image.open(FRAMES / name / file).convert("RGBA")
            w = WIDTH - 2 * pad
            shot = shot.resize((w, round(shot.height * w / shot.width)), Image.LANCZOS)
            picture = Image.new("RGB", (WIDTH, shot.height + pad + bar), CANVAS)
            picture.paste(shot, (pad, pad), shot)
            ImageDraw.Draw(picture).text((WIDTH / 2, pad + shot.height + bar / 2), caption, TEXT, font, anchor="mm")
            pictures.append(picture)
            durations.append(ms)
    # One palette for all frames, so unchanged parts stay identical and Pillow only stores what changed.
    sample = Image.new("RGB", (WIDTH, sum(p.height for p in pictures[::8])))
    y = 0
    for p in pictures[::8]:
        sample.paste(p, (0, y))
        y += p.height
    palette = sample.quantize(255, method=Image.Quantize.MEDIANCUT)
    frames = [p.quantize(palette=palette, dither=Image.Dither.NONE) for p in pictures]
    out = ROOT / "docs/demo.gif"
    frames[0].save(out, save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=False)
    print(f"{out}: {len(frames)} frames, {sum(durations) / 1000:.1f} s, {out.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    for name in sys.argv[1:] or [*SCENES, "notes"]:
        if name != "gif":
            (SCENES | {"notes": notes})[name]()
    if all((FRAMES / name / "frames.json").exists() for name in SCENES):
        assemble()
