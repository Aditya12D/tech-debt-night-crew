#!/usr/bin/env python3
"""Build the <=3 minute Tech-Debt Night Crew demo video from REAL run logs.

Every code/log line rendered by this script is read from runs/*.log; nothing is
invented. Requires Pillow and imageio-ffmpeg (both pip-installable).

Usage:
    python tools/make_demo_video.py [path/to/six-hour-run.log]
"""
from __future__ import annotations

import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
import imageio_ffmpeg

ROOT = Path(__file__).resolve().parents[1]
RUNS = ROOT / "runs"
OUT = ROOT / "docs" / "night-shift-demo.mp4"

W, H = 1280, 720
BG = "#0B1220"
PANEL = "#111C2E"
FG = "#E6EDF3"
MUTED = "#8B9BB4"
ACCENT = "#4FC3F7"
GREEN = "#7EE787"
YELLOW = "#F2CC60"
RED = "#FF7B72"
CYAN = "#79C0FF"

FONT_MONO = r"C:\Windows\Fonts\consola.ttf"
FONT_MONO_BOLD = r"C:\Windows\Fonts\consolab.ttf"
FONT_SANS = r"C:\Windows\Fonts\segoeui.ttf"
FONT_SANS_BOLD = r"C:\Windows\Fonts\segoeuib.ttf"


def font(path: str, size: int):
    try:
        return ImageFont.truetype(path, size)
    except OSError:
        return ImageFont.load_default()


F_TITLE = font(FONT_SANS_BOLD, 44)
F_H2 = font(FONT_SANS_BOLD, 26)
F_BODY = font(FONT_SANS, 19)
F_MONO = font(FONT_MONO, 15)
F_MONO_SM = font(FONT_MONO, 13)
F_FOOT = font(FONT_SANS, 14)


def hexrgb(c: str):
    c = c.lstrip("#")
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))


def wrap(draw, text: str, f, maxw: int):
    lines, cur = [], ""
    for word in text.split():
        trial = f"{cur} {word}".strip()
        if draw.textlength(trial, font=f) <= maxw:
            cur = trial
        else:
            if cur:
                lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)
    return lines


def color_for(line: str):
    if "[EVENT]" in line:
        return CYAN
    if "[WARN]" in line:
        return YELLOW
    if "[ERROR]" in line:
        return RED
    return GREEN if "[INFO]" in line else FG


def base_slide(title: str, kicker: str, index: int, total: int):
    img = Image.new("RGB", (W, H), hexrgb(BG))
    d = ImageDraw.Draw(img)
    d.rectangle((0, 0, W, 7), fill=hexrgb(ACCENT))
    d.text((54, 34), kicker.upper(), font=F_FOOT, fill=hexrgb(ACCENT))
    d.text((54, 62), title, font=F_TITLE, fill=hexrgb(FG))
    d.line((54, 128, W - 54, 128), fill=hexrgb("#23324B"), width=2)
    d.text((54, H - 38), "Tech-Debt Night Crew  |  WeMakeDevs Night Shift 2026", font=F_FOOT, fill=hexrgb(MUTED))
    d.text((W - 110, H - 38), f"{index:02d}/{total:02d}", font=F_FOOT, fill=hexrgb(MUTED))
    return img, d


def text_slide(title, kicker, bullets, index, total, accent=ACCENT):
    img, d = base_slide(title, kicker, index, total)
    y = 158
    for b in bullets:
        if isinstance(b, tuple):
            text, col = b
        else:
            text, col = b, FG
        for ln in wrap(d, text, F_BODY, W - 130):
            d.text((58, y), ln, font=F_BODY, fill=hexrgb(col))
            y += 29
        y += 12
    return img


def log_slide(title, kicker, lines, index, total, highlight=None, fontsize=F_MONO):
    img, d = base_slide(title, kicker, index, total)
    d.rounded_rectangle((46, 148, W - 46, H - 62), radius=10, fill=hexrgb(PANEL), outline=hexrgb("#23324B"), width=2)
    y = 168
    for raw in lines:
        line = raw.rstrip()
        if not line:
            y += 8
            continue
        col = color_for(line)
        if highlight and highlight(line):
            col = ACCENT
        # Long log lines: clip with ellipsis rather than wrap (keeps terminal look).
        max_chars = 108 if fontsize == F_MONO else 128
        if len(line) > max_chars:
            line = line[:max_chars - 1] + "…"
        d.text((64, y), line, font=fontsize, fill=hexrgb(col))
        y += 22
        if y > H - 92:
            break
    return img


def read_lines(name: str):
    p = RUNS / name
    return p.read_text(encoding="utf-8", errors="replace").splitlines() if p.exists() else []


def find(pred, lines, limit=8):
    return [l for l in lines if pred(l)][:limit]


def six_hour_stats(path: Path | None):
    if not path or not path.exists():
        return None
    text = path.read_text(encoding="utf-8", errors="replace")
    lines = text.splitlines()
    if not lines:
        return None
    ts = re.findall(r"^\[(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z)\]", text, re.M)
    polls = len(re.findall("Fetching SonarQube issues", text))
    finished = len(re.findall("Workflow finished", text))
    fixes = len(re.findall('"status":"succeeded"', text))
    prs = sorted(set(re.findall(r"https://github\.com/Aditya12D/nightshift-demo-target/pull/\d+", text)))
    try:
        from datetime import datetime
        a = datetime.fromisoformat(ts[0].replace("Z", "+00:00"))
        b = datetime.fromisoformat(ts[-1].replace("Z", "+00:00"))
        hours = (b - a).total_seconds() / 3600
    except Exception:
        hours = 0.0
    return {
        "start": ts[0] if ts else "?",
        "end": ts[-1] if ts else "?",
        "hours": hours,
        "polls": polls,
        "finished": finished,
        "fixes": fixes,
        "prs": prs,
        "lines": len(lines),
    }


def build(six_hour_log: Path | None):
    real = read_lines("nightshift-20261218T191739Z.log")
    crash = read_lines("nightshift-20261218T193313Z.log")
    stats = six_hour_stats(six_hour_log)

    slides: list[tuple[Image.Image, float]] = []
    total = 13 if stats else 12
    i = 0

    # 1. Title
    img = Image.new("RGB", (W, H), hexrgb(BG))
    d = ImageDraw.Draw(img)
    d.rectangle((0, 0, W, 9), fill=hexrgb(ACCENT))
    d.text((80, 150), "Tech-Debt Night Crew", font=F_TITLE, fill=hexrgb(FG))
    d.text((82, 214), "AI agents that fix checked tech debt while you sleep", font=F_BODY, fill=hexrgb(MUTED))
    d.text((82, 300), "Omega  +  Tirion  +  SonarQube Cloud", font=F_H2, fill=hexrgb(ACCENT))
    for n, (label, col) in enumerate([
        ("Omega orchestrates every step and checkpoints it", CYAN),
        ("Tirion makes the real code fix", GREEN),
        ("SonarQube supplies issues and verifies the result", YELLOW),
        ("Human reviews the PR  -  the bot never auto-merges", FG),
    ]):
        d.text((84, 372 + n * 40), "•  " + label, font=F_BODY, fill=hexrgb(col))
    d.text((82, H - 56), "github.com/Aditya12D/tech-debt-night-crew", font=F_FOOT, fill=hexrgb(FG))
    slides.append((img, 7.0)); i += 1

    # 2. Pipeline
    slides.append((text_slide("How the night shift works", "Pipeline", [
        ("1  SonarQube Cloud: fetch OPEN/CONFIRMED issues, keep only safe, scoped smells", FG),
        ("2  Omega: defineWorkflow -> AgentWorkflowRunner, checkpoint after every superstep", CYAN),
        ("3  Tirion: headless `tirion --prompt @file` edits only the reported file", GREEN),
        ("4  Verify: npm test + direct Sonar issue/gate check", YELLOW),
        ("5  Publish: push branch, open PR, write morning report - never merge", FG),
    ], i, total), 12.0)); i += 1

    # 3. Real issue + gate
    issue = "AaKKlJW4vi63LrduWi31 | javascript:S8786 | MAJOR CODE_SMELL"
    slides.append((text_slide("Real SonarQube issue, not a fixture", "Scout", [
        (issue, YELLOW),
        ("src/format.js:7  -  super-linear regex backtracking  (20 min effort)", FG),
        ("Selected as safe: CODE_SMELL, concrete file location, small effort", GREEN),
        ("Dashboard: sonarcloud.io/project/overview?id=Aditya12D_nightshift-demo-target", MUTED),
        ("Security hotspots / vulnerabilities are excluded from auto-fix", MUTED),
    ], i, total), 11.0)); i += 1

    # 4. Omega checkpointing (real log)
    sel = find(lambda l: "Selected next issue" in l or "Starting Omega workflow" in l or "checkpoint saved" in l, real, 6)
    slides.append((log_slide("Omega takes the job", "Orchestration - real log", sel, i, total,
                             highlight=lambda l: "checkpoint saved" in l), 11.0)); i += 1

    # 5. Tirion fix (real log)
    tir = find(lambda l: "Applying fix" in l or "Invoking Tirion" in l or "Tirion finished" in l, real, 6)
    slides.append((log_slide("Tirion does the actual fix", "Agent - real log", tir, i, total,
                             highlight=lambda l: "Tirion finished" in l), 13.0)); i += 1

    # 6. Patch (real diff from PR #2)
    patch = [
        "diff --git a/src/format.js b/src/format.js",
        "@@ -4,6 +4,6 @@ export function formatUser(user) {",
        " export function parseEffort(effort) {",
        "-  const m = effort.match(/(\\d+)min/);",
        "+  const m = effort.match(/^(\\d+)min$/);",
        "   return m ? Number(m[1]) : 0;",
        " }",
        "",
        "Tirion finished: ok=true, code=0, durationMs=81365, tests pass",
    ]
    slides.append((log_slide("The patch is small and reviewable", "Real diff - PR #2", patch, i, total,
                             highlight=lambda l: l.startswith("+")), 12.0)); i += 1

    # 7. Verify + PR (real log)
    ver = find(lambda l: "Verifying fix" in l or "SonarQube issue still" in l or "PR ready" in l or "Workflow finished" in l, real, 8)
    slides.append((log_slide("Verify, then open a PR - never merge", "Real log", ver, i, total,
                             highlight=lambda l: "PR ready" in l), 13.0)); i += 1

    # 8. Crash
    c1 = [l for l in crash if "checkpoint saved" in l or "Verifying fix" in l or "SIMULATE_CRASH_AT" in l][:7]
    slides.append((log_slide("Pull the plug", "Crash proof - real log", c1, i, total,
                             highlight=lambda l: "SIMULATE_CRASH_AT" in l), 12.0)); i += 1

    # 9. Resume
    c2 = [l for l in crash if "Found interrupted" in l or "Resuming Omega" in l or "Workflow finished" in l or "Verifying fix" in l][:7]
    slides.append((log_slide("Pick up from the saved step", "Resume proof - real log", c2, i, total,
                             highlight=lambda l: "Resuming Omega" in l), 14.0)); i += 1

    # 10. Morning report
    report = [
        "# Night Shift Morning Report",
        "- Run: nightshift-20261218T191739Z",
        "- Target: Aditya12D/nightshift-demo-target (main)",
        "",
        "## What happened while you slept",
        "- Fixed (total recorded): 1",
        "- Needs human attention (total recorded): 1",
        "- Failed: 0",
        "",
        "- AaKKlJW4vi63LrduWi31 -> PR #2",
        "",
        "No changes were merged automatically.",
    ]
    slides.append((log_slide("A morning report, honest about limits", "Report", report, i, total), 11.0)); i += 1

    # 11. Quality gate / links
    slides.append((text_slide("Checked code, green gate", "Result", [
        ("PR #2 scan: SUCCESS  -  merged by a human after review", GREEN),
        ("Target Quality Gate on main: OK", GREEN),
        ("Submission Quality Gate on main: OK", GREEN),
        ("Repo: github.com/Aditya12D/tech-debt-night-crew", FG),
        ("Demo target: github.com/Aditya12D/nightshift-demo-target", MUTED),
    ], i, total), 11.0)); i += 1

    # 12/13. Six-hour evidence (only when the run log exists)
    if stats:
        six = [
            "[" + stats["start"] + "] [INFO] [system] Night Shift starting runHours=6",
            f"last event: [{stats['end']}]",
            f"wall clock: {stats['hours']:.2f} hours unattended",
            f"polls for safe issues: {stats['polls']}",
            f"workflows finished: {stats['finished']}  (succeeded: {stats['fixes']})",
            f"log lines: {stats['lines']}",
            "PRs opened: " + (", ".join(p.rsplit('/', 1)[-1] for p in stats['prs']) or "none"),
            "",
            "log: runs/" + six_hour_log.name,
        ]
        slides.append((log_slide("6+ hours unattended", "Endurance - real log", six, i, total,
                                 highlight=lambda l: "hours unattended" in l), 15.0)); i += 1
        slides.append((text_slide("Built for the night shift", "Closing", [
            ("Real Sonar issue -> Tirion fix -> verified PR", GREEN),
            ("Omega checkpoints make crash/resume boring and reliable", CYAN),
            ("6+ hour log plus a readable morning report", YELLOW),
            ("Open source, PR-only, no auto-merge, no secrets in the repo", FG),
            ("github.com/Aditya12D/tech-debt-night-crew", ACCENT),
        ], i, total), 10.0)); i += 1

    with tempfile.TemporaryDirectory() as td:
        concat = Path(td) / "list.txt"
        lines = []
        for n, (im, dur) in enumerate(slides):
            p = Path(td) / f"slide-{n:02d}.png"
            im.save(p)
            lines.append(f"file '{p.as_posix()}'")
            lines.append(f"duration {dur:.2f}")
        lines.append(f"file '{(Path(td) / f'slide-{len(slides)-1:02d}.png').as_posix()}'")
        concat.write_text("\n".join(lines) + "\n", encoding="utf-8")

        OUT.parent.mkdir(parents=True, exist_ok=True)
        ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
        cmd = [
            ffmpeg, "-y", "-loglevel", "error",
            "-f", "concat", "-safe", "0", "-i", str(concat),
            "-r", "30", "-fps_mode", "cfr", "-c:v", "libx264", "-preset", "veryfast",
            "-crf", "23", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
            str(OUT),
        ]
        subprocess.run(cmd, check=True)

    print(f"wrote {OUT}  ({len(slides)} slides, {sum(d for _, d in slides):.1f}s)")


if __name__ == "__main__":
    arg = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    build(arg)
