"""Audit Inversion's native 1080p60 delivery. Requires NumPy, ffmpeg and ffprobe.

Optional reference comparisons follow the broad action intervals in rally-pixels.md.
Pixel errors include composition, timing and subject differences. Mapping repeats
are confined to pairs.csv and never affect the native cadence diagnostics.
Black and white percentages are near-rail luma (Y < 3 or Y >= 252), not proof
of lost detail. Motion is 2×2-averaged luma MAE. Near holds fall below 0.25,
jumps exceed median + 6 scaled MAD and flashes reverse mean luma by 8 or more.
All are review cues. Frame intervals are zero-based and half-open.
"""
import argparse
import csv
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import runpy
import subprocess

import numpy as np

audit = runpy.run_path(str(Path(__file__).with_name("rally-pixels.py")))
SHOTS = ("approach", "pursuit", "contact", "bead", "inversion", "storm-approach", "storm-exit")
CUTS = (0, 90, 306, 426, 606, 756, 975, 1116)
FADE = 1086
# Half-open intervals. Group both opening views and both storm views.
WINDOWS = ((0, 306, 0, 270), (306, 426, 270, 300), (426, 606, 300, 540),
           (606, 756, 540, 745), (756, 1116, 745, 1096))


def validate(path, count):
    data = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
        "stream=width,height,avg_frame_rate,time_base:frame=best_effort_timestamp",
        "-of", "json", str(path)]))
    stream = data["streams"][0]
    tick = Fraction(stream["time_base"])
    if ((stream["width"], stream["height"], Fraction(stream["avg_frame_rate"])) != (1920, 1080, 60)
            or len(data["frames"]) != count
            or any(int(f["best_effort_timestamp"]) * tick != Fraction(i, 60)
                   for i, f in enumerate(data["frames"]))):
        raise ValueError(f"Expected {count} pictures at 1920×1080 on the 60 fps grid starting at zero")
    return audit["probe"](path)


def pairing():
    # Sample the longer window once per frame, rounding the other to nearest,
    # ties up. Both endpoints and every intervening native image are visited.
    for a, b, c, d in WINDOWS:
        steps = max(b-a, d-c) - 1
        for k in range(steps + 1):
            yield (a + (2*k*(b-a-1) + steps) // (2*steps),
                   c + (2*k*(d-c-1) + steps) // (2*steps))


def pictures(path, count, cuts, rows):
    older = prev = None
    seen = {}
    for i, rgb in enumerate(audit["decode"](path, count)):
        if i in cuts:
            older = prev = None
        y, half, _, stats = audit["profile"](rgb, prev)
        key = hashlib.sha256(rgb).digest()
        row = dict(frame=i, seconds=i/60, matches=seen.get(key),
                   **{k: stats[k] for k in ("mean", "contrast", "edge", "motion", "dark_pct", "hot_pct")},
                   black_pct=100*(y < 3).mean(), white_pct=100*(y >= 252).mean(),
                   transient_pixels=None, patch_x=None, patch_y=None)
        seen.setdefault(key, i)
        if older is not None:
            # Middle picture overshoots both neighbors in either direction.
            # Locate its busiest 120×120 full-resolution patch for review.
            mask = ((prev >= np.maximum(older, half) + 48) |
                    (prev <= np.minimum(older, half) - 48))
            tiles = mask.reshape(9, 60, 16, 60).sum(axis=(1, 3))
            ty, tx = divmod(int(tiles.argmax()), 16)
            rows[-1].update(transient_pixels=int(tiles.sum()),
                            patch_x=tx*120 if tiles.max() else None,
                            patch_y=ty*120 if tiles.max() else None)
        older, prev = prev, half
        rows.append(row)
        yield rgb, y


def describe(rows):
    changes = np.array([r["motion"] for r in rows if r["motion"] is not None])
    median = np.median(changes)
    limit = median + 6 * 1.4826 * np.median(np.abs(changes - median))
    flashes = []
    for a, b, c in zip(rows, rows[1:], rows[2:]):
        x, y = b["mean"] - a["mean"], b["mean"] - c["mean"]
        if x*y > 0 and min(abs(x), abs(y)) >= 8:
            flashes.append(b["frame"])
    peaks = {}
    for key in ("black_pct", "white_pct", "motion", "transient_pixels"):
        peak = max((r for r in rows if r[key] is not None), key=lambda r: r[key])
        peaks[key] = dict(frame=peak["frame"], value=peak[key])
    return dict(frames=len(rows), start=rows[0]["frame"], stop=rows[-1]["frame"]+1,
                means={k: np.mean([r[k] for r in rows]) for k in
                       ("mean", "contrast", "edge", "dark_pct", "hot_pct", "black_pct", "white_pct")},
                motion_mean=changes.mean(), motion_median=median, motion_p95=np.percentile(changes, 95),
                near_holds=[r["frame"] for r in rows if r["motion"] is not None and r["motion"] < .25],
                jump_threshold=limit, jumps=[r["frame"] for r in rows if (r["motion"] or 0) > limit],
                flashes=flashes, peaks=peaks)


def table(path, rows):
    with path.open("w", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(rows[0])
        for row in rows:
            audit["write"](writer, row.values())


def inspect(video, output, reference=None):
    output.mkdir(parents=True, exist_ok=True)
    report = dict(source=validate(video, CUTS[-1]), numpy=np.__version__,
                  ffmpeg=subprocess.check_output(["ffmpeg", "-version"], text=True).splitlines()[0])
    rows, refs, pairs = [], [], []
    film = pictures(video, CUTS[-1], CUTS, rows)
    if reference:
        count = WINDOWS[-1][-1]
        report.update(reference=validate(reference, count), windows=WINDOWS)
        source = pictures(reference, count, audit["CUTS"] | {c for _, _, c, _ in WINDOWS}, refs)
        for i, j in pairing():
            if i == len(rows):
                rgb, y = next(film)
            if j == len(refs):
                other, ref_y = next(source)
            diff = y - ref_y
            pairs.append(dict(frame=i, reference=j, rgb_mae=np.abs(rgb.astype(np.int16)-other).mean(),
                              y_mae=np.abs(diff).mean(), y_rmse=np.sqrt(np.mean(diff*diff))))
        if next(source, None) is not None or next(film, None) is not None:
            raise ValueError("Unpaired trailing pictures")
        report["pair_count"] = len(pairs)
        table(output / "reference.csv", refs)
        table(output / "pairs.csv", pairs)
    else:
        for _ in film:
            pass
    report["unique_rgb_frames"] = sum(r["matches"] is None for r in rows)
    report["duplicates"] = [[r["frame"], r["matches"]] for r in rows if r["matches"] is not None]
    report["shots"] = {}
    for name, start, stop in zip(SHOTS, CUTS, CUTS[1:]):
        for row in rows[start:stop]:
            row.update(shot=name, fade=int(row["frame"] >= FADE))
        section = describe(rows[start:min(stop, FADE)])
        report["shots"][name] = section
        if reference:
            selected = [p for p in pairs if start <= p["frame"] < min(stop, FADE)]
            section["pairs"] = dict(count=len(selected), **{
                k: np.mean([p[k] for p in selected]) for k in ("rgb_mae", "y_mae", "y_rmse")})
            # Average each native reference frame once, even for short windows.
            first, last = selected[0]["reference"], selected[-1]["reference"]
            native = refs[first:last+1]
            section["reference"] = dict(start=first, stop=last+1, means={
                k: np.mean([r[k] for r in native if r[k] is not None])
                for k in (*section["means"], "motion")})
    report["fade"] = describe(rows[FADE:])
    table(output / "frames.csv", rows)
    (output / "summary.json").write_text(json.dumps(report, indent=2, allow_nan=False, default=float) + "\n")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("video", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--reference", type=Path)
    args = cli.parse_args()
    inspect(args.video, args.output, args.reference)
