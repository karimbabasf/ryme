"""Cuts a film from tools/motion.sh into its movements. Needs ffmpeg, numpy and Pillow.
    motion.py <folder> <test>                                     one sheet for each beat, and the verdicts
    motion.py <folder> <test> <beat> [x,y,w,h] [from,to] [file]   a closer look: points on the phone, ms after the movement began
"""
import json, re, subprocess, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

FPS, SMALL, WIDE = 60, 134, 402  # the film is a phone 402 points wide
QUIET, REST = 6, 30  # frames without change that end a movement, and the rest before and after it
out, test = Path(sys.argv[1]), sys.argv[2]
film = out / f"{test}.mp4"
size = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "json", film]))["streams"][0]


def decode(shape, wide, tall):
    """Every frame the film holds, as it is. It leaves out the time in which nothing moved."""
    pipe = subprocess.Popen(["ffmpeg", "-v", "fatal", "-i", film, "-fps_mode", "passthrough", "-vf", shape, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
    while len(raw := pipe.stdout.read(wide * tall * 3)) == wide * tall * 3: yield np.frombuffer(raw, np.uint8).reshape(tall, wide, 3)


def tall(wide): return round(size["height"] * wide / size["width"] / 2) * 2


def timeline():
    """For every sixtieth of a second the film's frame that was on the screen then, by the clock the app draws (FilmClock.swift)."""
    rows = np.stack([shot[1:4].mean(axis=(0, 2)).reshape(18, 4)[:, 1:3].mean(axis=1) for shot in decode(f"scale={WIDE}:{tall(WIDE)},crop=72:6:20:0", 72, 6)])
    bits = rows > 128
    good = bits[:, 0] & ~bits[:, 1] & (np.abs(rows - 128) > 60).all(axis=1)
    clock = (bits[:, 2:] * (1 << np.arange(15, -1, -1))).sum(axis=1)
    # 16 bits go around every 18 minutes. Any beat says which time around it is.
    around = int(float(beats[0][1]) * FPS) & ~0xFFFF
    clock = np.array([min((around + c + turn * 0x10000 for turn in (-1, 0, 1)), key=lambda t: abs(t - float(beats[0][1]) * FPS)) for c in clock])
    first, last, shown, found, held = clock[good][0], clock[good][-1], 0, [], []
    when = {int(c): i for i, (c, ok) in enumerate(zip(clock, good)) if ok}
    for now in range(first, last + 1):
        held.append(0 if now in when else held[-1] + 1)
        shown = when.get(now, shown or when[first])
        found.append(shown)
    return first, found, held


def spread(mask, by=3):
    for axis in (0, 1):
        mask = np.any([np.roll(mask, shift, axis) for shift in range(-by, by + 1)], axis=0)
    return mask


def runs(change, quiet=QUIET):
    """Where it moved, as first and last frame. Less than `quiet` still frames in between are one movement."""
    live, found = np.flatnonzero(change > max(0.004, change.max() * 0.004)), []
    for frame in live:
        if found and frame - found[-1][1] <= quiet: found[-1][1] = frame
        else: found.append([frame, frame])
    return found


def humps(run):
    soft = np.convolve(run, np.ones(5) / 5, "same")
    count, peak, low, falling = 1, soft[0], soft[0], False
    for value in soft:
        if not falling:
            peak = max(peak, value)
            if value < peak * 0.4: falling, low = True, value
        else:
            low = min(low, value)
            if value > low + soft.max() * 0.2: count, falling, peak = count + 1, False, value
    return count


def look(films, index):
    """The movement of one beat: when it began, how much changed in each frame, where, and what is odd about it."""
    name, at, cut, rest = beats[index]
    begin, end = max(0, at), min(rest, len(films) - 1)
    steps = np.abs(np.diff(films[begin:end + 1].astype(np.int16), axis=0)).max(axis=3)
    steps[:, :22] = 0  # the clock and the battery
    steps[steps < 7] = 0  # the film's own noise, twice a second
    # What moves before the tap and after the rest moves on its own: working cubes, a clock, floating cubes.
    alone = steps[:6].max(axis=0) > 8
    if (steps[-REST:].max(axis=(1, 2)) > 8).mean() > 0.3: alone |= (steps[-REST:] > 8).mean(axis=0) > 0.1
    steps = np.where(spread(alone), 0, steps)
    change = steps.mean(axis=(1, 2))
    if change.sum() < 0.05: return begin, change, None, "nothing moved", []
    found = [r for r in runs(change) if change[r[0]:r[1] + 1].sum() > change.sum() * 0.004]
    first, last = found[0][0], found[-1][1]
    said = []
    judged = change.copy()
    if cut: judged[int(change.argmax())] = 0
    for a, b in found:
        part, when = judged[a:b + 1], f"{(a - first) * 1000 // FPS} to {(b + 1 - first) * 1000 // FPS} ms"
        note = []
        if (count := humps(part)) > 1: note.append(f"{count} humps")
        if part.max() > part.sum() * 0.3 and part.sum() > change.sum() * 0.08 and b - a > 1: note.append(f"pop at {(a + int(part.argmax()) - first) * 1000 // FPS} ms, {part.max() / part.sum():.0%} in one frame")
        if b - a <= 1 and part.sum() > change.sum() * 0.03: note.append("all in one frame")
        said.append(f"{when} ({part.sum() / max(judged.sum(), 1e-6):.0%})" + (": " + ", ".join(note) if note else ""))
    where = (steps[first:last + 1] > 10).any(axis=0)
    # A busy Mac loses pictures, and then a jump is the film's and not the app's.
    if (lost := max(held[begin + first:begin + last + 2])) > 3: said.append(f"THE FILM STOOD STILL for {lost * 1000 // FPS} ms")
    return begin, change, (first, last), " | ".join(said), np.argwhere(where)


def sheet(path, shots, labels, box, change, span):
    x, y, w, h = box
    columns = 8 if w / h < 0.8 else 6 if w / h < 1.3 else 4 if w / h < 3 else 3
    across = 1600 // columns - 6
    down = round(across * h / w)
    rows = (len(shots) + columns - 1) // columns
    page = Image.new("RGB", (1600, rows * (down + 20) + 90), "#111")
    pen = ImageDraw.Draw(page)
    for i, (shot, label) in enumerate(zip(shots, labels)):
        left, top = i % columns * (across + 6), i // columns * (down + 20)
        pen.text((left + 4, top + 3), label, fill="#eee")
        page.paste(Image.fromarray(shot).crop((x, y, x + w, y + h)).resize((across, down), Image.LANCZOS), (left, top + 16))
    bottom, high = page.height - 6, max(change.max(), 1e-6)
    step = min(10, 1580 / max(1, len(change)))
    for i, value in enumerate(change):
        pen.rectangle([i * step, bottom - value / high * 76, i * step + step * 0.7, bottom], fill="#FFD93D" if span[0] <= i <= span[1] else "#444")
    page.save(path)


# "cut" after the name: a change of page that is meant to happen in one frame. The rest of the movement is judged.
beats = re.findall(r"BEAT (\S+) ([\d.]+)( cut)?.*?REST ([\d.]+)", (out / f"{test}.log").read_text(), re.S)
zero, shown, held = timeline()
beats = [(name, int(float(at) * FPS) - zero, bool(cut), int(float(rest) * FPS) - zero) for name, at, cut, rest in beats]
small = np.stack(list(decode(f"scale={SMALL}:{tall(SMALL)}:flags=area", SMALL, tall(SMALL))))
films = small[shown]


def shots_at(wide, moments):
    """The pictures at these sixtieths, as large as asked."""
    wanted = [shown[min(max(0, m), len(shown) - 1)] for m in moments]
    asked = set(wanted)
    kept = {i: shot for i, shot in enumerate(decode(f"scale={wide}:{tall(wide)}:flags=area", wide, tall(wide))) if i in asked}
    return [kept[i] for i in wanted]


if len(sys.argv) > 3:
    index = [n for n, *_ in beats].index(sys.argv[3])
    begin, change, span, said, _ = look(films, index)
    box = [int(float(v)) for v in sys.argv[4].split(",")] if len(sys.argv) > 4 else [0, 0, WIDE, 874]
    low, high = [int(float(v) * FPS / 1000) for v in sys.argv[5].split(",")] if len(sys.argv) > 5 else (0, 24)
    first = begin + span[0] + low
    shots = shots_at(WIDE * 3, range(first, first + high - low + 1))
    target = Path(sys.argv[6]) if len(sys.argv) > 6 else out / f"closer-{sys.argv[3]}.png"
    sheet(target, shots, [f"{(low + i) * 1000 // FPS} ms" for i in range(len(shots))], [v * 3 for v in box], change[span[0]:span[1] + 1], (low, high))
    sys.exit(print(target))

def strips(path, rows):
    """All beats of a walk on one page, a row of twelve frames for each."""
    across, pages = 1600 // 12 - 5, []
    for name, said, shots, labels, (x, y, w, h) in rows:
        down = min(290, round(across * h / w))
        row = Image.new("RGB", (1600, down + 34), "#111")
        pen = ImageDraw.Draw(row)
        pen.text((4, 3), f"{name}   {said}", fill="#FFD93D")
        for i, (shot, label) in enumerate(zip(shots, labels)):
            pen.text((i * (across + 5) + 2, 16), label, fill="#aaa")
            row.paste(Image.fromarray(shot).crop((x, y, x + w, y + h)).resize((across, down), Image.LANCZOS), (i * (across + 5), 29))
        pages.append(row)
    page, top = Image.new("RGB", (1600, sum(r.height for r in pages)), "#111"), 0
    for row in pages: page.paste(row, (0, top)); top += row.height
    page.save(path)


lines, plan = [], []
for index, (name, *_) in enumerate(beats):
    begin, change, span, said, where = look(films, index)
    lines.append(f"{name:24} {said}")
    if span is None: continue
    first, last = span
    # Every frame of the first 130 ms, where a pop would be, and then fewer.
    picked = [f for f in range(-1, last - first + 3) if f < 8 or (f < 32 and f % 2 == 0) or f % 4 == 0][:32]
    (top, left), (bottom, right) = where.min(axis=0), where.max(axis=0)
    scale = WIDE / SMALL
    x, y = max(0, int(left * scale) - 10), max(0, int(top * scale) - 10)
    w, h = min(WIDE, int((right + 1) * scale) + 10) - x, min(films.shape[1] * 3, int((bottom + 1) * scale) + 10) - y
    if w < 160: x, w = max(0, min(x, WIDE - 160)), 160
    if h < 120: y, h = max(0, min(y, 874 - 120)), 120
    few = [-1, 1, 2, 3, 5, 7, 10, 13, 17, 23, 30] if last - first < 45 else [-1, 1, 2, 4, 7, 12] + [int(v) for v in np.linspace(18, last - first, 5)]
    few = [min(f, last - first + 6) for f in few] + [last - first + 12]
    plan.append((index, name, said, begin + first, picked, few, (x, y, w, h), change[first:last + 1]))

# The film is played once for all of them.
pictures = shots_at(WIDE, [at + f for _, _, _, at, picked, few, *_ in plan for f in picked + few])
rows = []
for index, name, said, _, picked, few, box, change in plan:
    shots, pictures = pictures[:len(picked) + len(few)], pictures[len(picked) + len(few):]
    sheet(out / f"{test}-{index:02d}-{name}.png", shots[:len(picked)], [f"{f * 1000 // FPS} ms" for f in picked], box, change, (0, len(change)))
    rows.append((name, said, shots[len(picked):], [f"{f * 1000 // FPS} ms" for f in few], box))
strips(out / f"{test}-strips.png", rows)
(out / f"{test}.txt").write_text("\n".join(lines) + "\n")
print(test); print("\n".join(lines))
