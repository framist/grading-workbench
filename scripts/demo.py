"""Regenerate the five fictional A4 scans and their offline review from the repo root.

Run python -B scripts/demo.py with Pillow, ReportLab, Node.js and the Windows
fonts listed below. Set DEMO_FONTS to use another directory with those fonts.
Only the generated pages are distributed. No student photos are read here.
"""
import hashlib
import io
import json
import math
import os
import random
import re
import subprocess
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from reportlab import rl_config
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from practice import SHEETS

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "demo"
FONTS = Path(os.getenv("DEMO_FONTS", "C:/Windows/Fonts"))
W, H = 1240, 1754
LEFT, RIGHT = 95, 1145
S = 3  # Oversample the pen and the fine ruling before encoding.
# Size, extra forward slant, pen width, spacing, phrases underlined while reading.
STYLES = [
    (39, .19, 1, 1.10, ("six leaves", "look closely", "shallow holes")),
    (34, .02, 0, 1.04, ("clear instructions", "new seeds", "what you already have")),
    (36, -.07, 0, 1.05, ("a little star", "under a leaf")),
    (43, .13, 1, 1.12, ("the same", "start again", "dry patch")),
    (37, .02, 1, 1.23, ("a crooked sign", "the number", "a wooden label")),
]


@lru_cache(None)
def font(name, size):
    return ImageFont.truetype(str(FONTS / name), round(size * S))


def print_page(draw, title, passage, index, rng):
    def text(x, y, string, face):
        draw.text((x*S, y*S), string, font=face, fill=43, anchor="ls")

    chinese = font("simsun.ttc", 22)
    body = font("times.ttf", 23)
    text(LEFT, 81, "第二节  读后续写", font("simsun.ttc", 27))
    text(LEFT + 238, 81, title, font("timesi.ttf", 25))
    text(LEFT, 129, "阅读下面短文，根据所给情节进行续写，使之构成一个完整的故事。", chinese)
    text(910, 105, "得分 / 25", font("simsun.ttc", 19))
    draw.rectangle((1017*S, 66*S, RIGHT*S, 129*S), outline=89, width=S)

    y = 168
    for paragraph in passage:
        words = paragraph.split()
        x = LEFT + 42
        while words:
            line = words.pop(0)
            while words and body.getlength(line + " " + words[0]) <= (RIGHT-x)*S:
                line += " " + words.pop(0)
            text(x, y, line, body)
            for phrase in STYLES[index][-1]:
                if phrase in line:
                    a = x + body.getlength(line[:line.index(phrase)]) / S
                    b = a + body.getlength(phrase) / S
                    draw.line([((a + (b-a)*i/7)*S, (y + 5 + rng.uniform(-1.5, 1.5))*S)
                               for i in range(8)], fill=49, width=5, joint="curve")
            y += 27
            x = LEFT
    if y > 621:
        raise ValueError("Passage runs into the instructions")
    text(LEFT, 623, "注意", chinese)
    text(LEFT, 654, "1. 所续写短文的词数应为 150 左右。", chinese)
    text(LEFT, 685, "2. 请按所给段落首句作答。", chinese)
    small = font("simsun.ttc", 16)
    text(LEFT, 1707, "合成样卷 · 非真实学生材料", small)
    text(1037, 1707, f"样卷 {index+1:02} / {len(SHEETS):02}", small)


def write_line(page, line, x, y, index, rng, last):
    """Measure and paint the very same glyphs, retaining boundary positions for review."""
    size, slant, stroke, spacing, _ = STYLES[index]
    letters = []
    pen = SHEETS[index]["font"]
    for token in line.split():
        lean = slant + rng.uniform(-.08, .08)
        scale = rng.uniform(.95, 1.04)
        shade = rng.randint(22, 55)
        for char in token:
            face = font(pen, round(size * scale * rng.uniform(.93, 1.07)))
            advance = face.getlength(char) * spacing * rng.uniform(.93, 1.07)
            letters.append((char, face, advance, lean + rng.uniform(-.05, .05), shade))
        letters.append((" ", None, rng.uniform(15, 24)*S, 0, 0))
    letters.pop()
    width = sum(letter[2] for letter in letters)
    # A long word at the end leaves a ragged margin. The last line is never justified.
    target = (RIGHT - x - rng.uniform(0, 37))*S
    factor = min(1 if last else 1.13, target/width)
    if factor < .78:
        raise ValueError(f"Wrap the line earlier on page {index+1}: {line}")

    positions = [x]
    phase = rng.uniform(0, 6)
    for i, (char, face, advance, lean, shade) in enumerate(letters):
        if char != " ":
            # Keep authentic glyph outlines; vary tilt around the baseline and pen pressure.
            pad = 24*S
            box = (round(advance + 2*pad), 2*size*S)
            mask = Image.new("L", box)
            ImageDraw.Draw(mask).text((pad, size*S), char, font=face, fill=255,
                                      stroke_width=stroke, anchor="ls")
            mask = mask.transform(box, Image.Transform.AFFINE,
                                  (1/factor, lean, pad*(1-1/factor)-lean*size*S, 0, 1, 0),
                                  Image.Resampling.BILINEAR)
            base = y - 1 + 1.6*math.sin(i*.29 + phase) + rng.uniform(-1.3, 1.3)
            page.paste(shade, (round(x*S)-pad, round((base-size)*S)), mask)
        x += advance * factor / S
        positions.append(x)
    return positions


def region(x, y, right, bottom):
    return dict(x=round(x/W, 6), y=round(y/H, 6), x2=round(right/W, 6), y2=round(bottom/H, 6))


def mark_at(spec, lines, chosen, identifier):
    phrase, kind, correction, note = spec
    matches = []
    for row, (line, positions, y) in enumerate(lines):
        for hit in re.finditer(r"(?<!\w)" + re.escape(phrase) + r"(?!\w)", line):
            if phrase in chosen and (row, hit.start()) != chosen[phrase]:
                continue
            if hit.start() and line[hit.start()-1] == "~":
                continue
            matches.append((positions[hit.start()], positions[hit.end()], y))
    if len(matches) != 1:
        raise ValueError(f"{identifier}: expected one anchor for {phrase}, found {len(matches)}")
    left, right, y = matches[0]
    source = region(left, y-26, right, y+2)
    if kind == "note":
        box = region(LEFT, 1642, 1090, 1684)
    elif kind == "circle":
        box = region(left-3, y-28, right+3, y+5)
    elif kind == "strike":
        box = region(left, y-22, right, y+1)
    elif kind == "caret":
        box = region(right+6, y, right+6, y)
    else:
        box = region(left, y+5, right, y+5)
    mark = dict(id=identifier, kind=kind, **box, label=correction,
                note=note, excerpt=phrase, sourceBox=source)
    # The ruling is printed at y+2, so automatic whitespace detection can move
    # a label to another word. Centre it in the known gap above this exact edit.
    if correction and kind in ("underline", "refine", "caret"):
        center = right+6 if kind == "caret" else (left+right)/2
        half = max(8, len(correction)*4.5)
        mark["labelLocation"] = dict(side="above", fontSize=8,
                                     **region(center-half, y-39, center+half, y-23))
    return mark


def render(index, task):
    sheet = SHEETS[index]
    instruction, *passage = task["prompt"].split("\n\n")
    starters = re.findall("“(.*?)”", instruction)
    page = Image.new("L", (W*S, H*S), 255)
    draw = ImageDraw.Draw(page)
    rng = random.Random(7286 + index)
    print_page(draw, task["title"], passage, index, rng)
    italic = font("timesi.ttf", 22)
    transcript, lines, chosen = [], [], {}
    blocks = sheet["answer"].split("\n\n")
    for starter, top, block in zip(starters, (771, 1224), blocks, strict=True):
        rows = block.splitlines()
        if len(rows) > 10:
            raise ValueError("Only ten ruled lines per paragraph")
        draw.text(((LEFT+35)*S, top*S), starter, font=italic, fill=41, anchor="ls")
        start = LEFT + 35 + italic.getlength(starter)/S + 10
        for row in range(10):
            y = top + 41*row
            x = start if not row else LEFT
            draw.line(((x-4 if not row else x)*S, (y+2)*S, RIGHT*S, (y+2)*S), fill=99, width=3)
            if row >= len(rows):
                continue
            raw = rows[row]
            line = raw.replace("[", "").replace("]", "")
            for hit in re.finditer(r"\[(.+?)\]", raw):
                chosen[hit[1]] = (len(lines), len(raw[:hit.start()].replace("[", "").replace("]", "")))
            # Replace the strike indicator with no glyph, but retain the original word on paper.
            written = line.replace("~", "")
            pos = write_line(page, written, x + rng.uniform(3, 9), y, index, rng, row == len(rows)-1)
            if "~" in line:
                false_start, = re.finditer(r"~(\S+)", line)
                a, b = pos[false_start.start()]-3, pos[false_start.end()-1]+2
                draw.line([(a*S, (y-14)*S), (b*S, (y-8)*S), ((a+1)*S, (y-9)*S),
                           (b*S, (y-15)*S)], fill=30, width=5)
                pos.insert(false_start.start(), a)
            lines.append((line, pos, y))
            transcript.append((starter + " " if not row else "") + re.sub(r"~\S+ ", "", line))
        transcript.append("")

    marks = [mark_at(spec, lines, chosen, f"demo-{index+1:02}-{i}") for i, spec in enumerate(sheet["marks"])]
    fixture = dict(sourceIndex=index, reference=f"样卷 {index+1:02}", time="",
                   score=sum(sheet["points"]), scoreSpot=dict(x=.847, y=.045, scale=.82),
                   marks=marks, transcript="\n".join(transcript).strip(),
                   points=sheet["points"], reasons=sheet["reasons"])
    return page.resize((1860, 2631), Image.Resampling.LANCZOS), fixture


def main():
    # Share the app's actual reading passage and paragraph starters with the printout.
    task = json.loads(subprocess.check_output([
        "node", "--input-type=module", "-e",
        "import { DEMO_TASK } from './src/assistance.ts'; console.log(JSON.stringify(DEMO_TASK))",
    ], cwd=ROOT))
    # Embed binary JPEGs directly, without ASCII85's size overhead.
    rl_config.useA85 = False
    output = io.BytesIO()
    pdf = canvas.Canvas(output, pagesize=A4, pageCompression=1, invariant=1)
    pdf.setTitle("A Place to Learn - Five Synthetic Practice Scans")
    pdf.setAuthor("Grading Workbench")
    pages = []
    for index in range(len(SHEETS)):
        image, fixture = render(index, task)
        jpeg = io.BytesIO()
        image.save(jpeg, format="JPEG", quality=93, optimize=True)
        pdf.drawImage(ImageReader(jpeg), 0, 0, width=A4[0], height=A4[1])
        pdf.showPage()
        pages.append(fixture)
    pdf.save()
    data = output.getvalue()
    digest = hashlib.sha256(data).hexdigest()
    results = dict(version=1, sha256=digest, pages=pages)
    (OUT / "practice.pdf").write_bytes(data)
    (OUT / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n",
                                       encoding="utf8", newline="\n")
    print(f"practice.pdf SHA-256 for src/catalog.ts: {digest}")


if __name__ == "__main__":
    main()
