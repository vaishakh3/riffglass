"""Inspect the two-shot Blackwater RS delivery. Requires NumPy, ffmpeg and ffprobe."""
import argparse
import csv
import hashlib
import json
import runpy
import subprocess
from fractions import Fraction
from pathlib import Path

import numpy as np

# Use the reference audit's exact decoder, downsampling and probe rectangles.
audit = runpy.run_path(str(Path(__file__).with_name("rally-pixels.py")))
shots = [("approach", 0, 90), ("pursuit", 90, 306)]


def sample_times(path):
    probe = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
        "stream=width,height,avg_frame_rate,time_base:frame=best_effort_timestamp",
        "-of", "json", str(path)]))
    stream = probe["streams"][0]
    if (stream["width"], stream["height"], Fraction(stream["avg_frame_rate"])) != (1920, 1080, 60):
        raise ValueError("Expected a 1920 × 1080 delivery at 60 fps")
    times = [int(row["best_effort_timestamp"]) * Fraction(stream["time_base"]) for row in probe["frames"]]
    if times != [Fraction(i, 60) for i in range(306)]:
        raise ValueError("Expected 306 pictures on the exact 60 fps grid starting at zero")
    return times


def motion(rows, start, end):
    # Never treat the intentional hard cut as a jump. Flag unusually large
    # image differences for inspection. Camera motion can trigger them too.
    differences = np.array([r["motion"] for r in rows[start+1:end]])
    median = float(np.median(differences))
    limit = median + 6 * 1.4826 * np.median(np.abs(differences - median))
    flashes = []
    for i in range(start+1, end-1):
        a = rows[i]["mean"] - rows[i-1]["mean"]
        b = rows[i]["mean"] - rows[i+1]["mean"]
        if a * b > 0 and min(abs(a), abs(b)) >= 8:
            flashes.append(i)
    interior = rows[start+1:end-1]
    peak = max(interior, key=lambda r: r["bright_transients"])
    return {
        "frames": end - start, "median_change": median, "p95_change": float(np.percentile(differences, 95)),
        "near_holds": (np.flatnonzero(differences < 0.25) + start + 1).tolist(),
        "jump_candidates": (np.flatnonzero(differences > limit) + start + 1).tolist(),
        "flash_candidates": flashes,
        "bright_transients": {
            "mean_pixels": float(np.mean([r["bright_transients"] for r in interior])),
            "peak_pixels": peak["bright_transients"], "peak_frame": peak["frame"],
            "peak_patch_xy": [peak["peak_x"], peak["peak_y"]],
        },
    }


def reflected_red(rgb):
    # During the pool crossing the real fixtures are above this strip.
    # Keep a wide margin either side of the shafts of sunlight. Chroma
    # subsampling and spray both affect the count, so inspect the crops too.
    r, g, b = np.moveaxis(rgb[840:, 400:1450].astype(np.int16), -1, 0)
    red = (r > 110) & (r - g > 50) & (r - b > 50)
    return int(red[:, :500].sum()), int(red[:, 500:].sum())


def spans(frames):
    result = []
    for frame in frames:
        if result and frame == result[-1][1] + 1:
            result[-1][1] = frame
        else:
            result.append([frame, frame])
    return result


def inspect(video, csv_path):
    times = sample_times(video)
    older = previous = None
    seen = {}
    rows = []
    for i, rgb in enumerate(audit["decode"](video, len(times))):
        _, current, _, stats = audit["profile"](rgb, previous)
        # Catch local glints which can disappear in a full-frame average.
        # Measure at fixed screen coordinates on 2x2 box-filtered luma.
        # Real motion can also trigger this. Do not sample across the edit.
        if older is not None and i not in (90, 91):
            bright = previous >= np.maximum(older, current) + 48
            y, x = np.unravel_index(bright.reshape(9, 60, 16, 60).sum(axis=(1, 3)).argmax(), (9, 16))
            rows[-1].update(bright_transients=int(bright.sum()), peak_x=int(x)*60, peak_y=int(y)*60)
        older, previous = previous, current
        left, right = reflected_red(rgb) if 120 <= i < 189 else (None, None)
        key = hashlib.sha256(rgb).digest()
        rows.append(dict(frame=i, seconds=float(times[i]), shot=shots[int(i >= 90)][0],
                         matches=seen.get(key), bright_transients=None, peak_x=None, peak_y=None,
                         pool_left=left, pool_right=right, **stats))
        seen.setdefault(key, i)
    if csv_path:
        with csv_path.open("w", newline="") as file:
            writer = csv.DictWriter(file, fieldnames=rows[0].keys())
            writer.writeheader()
            writer.writerows(rows)
    pool = rows[120:189]
    return {
        "source": audit["probe"](video), "unique_rgb_frames": len(seen),
        "cut_change": float(rows[90]["motion"]),
        "shots": {name: motion(rows, start, end) for name, start, end in shots},
        "pool_red_spans_inclusive": {
            "either": spans(r["frame"] for r in pool if max(r["pool_left"], r["pool_right"]) >= 100),
            "both": spans(r["frame"] for r in pool if min(r["pool_left"], r["pool_right"]) >= 100),
        },
        "probes": [{k: float(rows[i][k]) for k in ("frame", "road_box", "road_inner", "opening_ratio", "hot_pct")}
                   for i in (114, 119, 155, 251, 305)],
    }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("video", type=Path)
    cli.add_argument("--csv", type=Path)
    args = cli.parse_args()
    print(json.dumps(inspect(args.video, args.csv), indent=2, allow_nan=False))
