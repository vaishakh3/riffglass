"""Local video-only audit. Requires Python 3.10+, NumPy, ffmpeg and ffprobe."""
import argparse
import csv
import hashlib
import json
from contextlib import ExitStack
from fractions import Fraction
from pathlib import Path
import subprocess as sp

import numpy as np

FILMS = Path(__file__).resolve().parents[1] / "docs/examples/sable-pass"
# name, path, reference interval, first included candidate frame
SHOTS = [
    ("pursuit", FILMS / "blackwater-pursuit.mp4", 0, 270, 0),
    ("tail", FILMS / "sable-pass.mp4", 0, 270, 60),
    ("optics", FILMS / "blackwater-optics.mp4", 300, 540, 0),
    ("storm", FILMS / "sable-storm.mp4", 745, 1002, 0),
]
CUTS = {745, 807, 869, 931}
W, H = 1920, 1080


def probe(path):
    data = json.loads(sp.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
        "stream=nb_frames,width,height,avg_frame_rate,color_space,color_range",
        "-of", "json", str(path)]))["streams"][0]
    data["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    return data


def decode(path, count):
    with sp.Popen(["ffmpeg", "-v", "error", "-xerror", "-i", str(path),
                   "-map", "0:v:0", "-vf",
                   "scale=1920:1080:flags=bicubic+accurate_rnd,format=rgb24",
                   "-fps_mode", "passthrough", "-f", "rawvideo", "-"],
                  stdout=sp.PIPE) as process:
        for index in range(count):
            raw = process.stdout.read(W * H * 3)
            if len(raw) != W * H * 3:
                raise ValueError(f"Short decode at {path.name} frame {index}")
            yield np.frombuffer(raw, np.uint8).reshape(H, W, 3)
        if process.stdout.read(1) or process.wait():
            raise ValueError(f"Unexpected decode length or failure for {path.name}")


def variation(y):
    return (np.abs(np.diff(y, axis=0)).mean() + np.abs(np.diff(y, axis=1)).mean()) / 2


def profile(rgb, prev):
    y = rgb @ np.array([.2126, .7152, .0722], dtype=np.float32)
    half = (y[::2, ::2] + y[1::2, ::2] + y[::2, 1::2] + y[1::2, 1::2]) * .25
    delta = None if prev is None else half - prev
    return y, half, delta, dict(
        mean=y.mean(), contrast=y.std(), dark_pct=100 * (y < 16).mean(),
        hot_pct=100 * (y >= 235).mean(), edge=variation(half),
        road_box=variation(half[360:500, 585:820]),
        road_inner=variation(half[400:475, 670:820]),
        opening_ratio=np.median(half[:100, 500:650]) / max(1, np.median(half[:105, :200])),
        motion=None if delta is None else np.abs(delta).mean())


def write(writer, row):
    writer.writerow(["" if v is None else f"{v:.5f}" if isinstance(v, (float, np.floating))
                     else v for v in row])


def audit(ref, out, shots):
    out.mkdir(exist_ok=True, parents=True)
    files = {"reference": probe(ref), **{k: probe(p) for k, p, *_ in shots}}
    source = files["reference"]
    if (source["width"], source["height"], int(source["nb_frames"]),
        Fraction(source["avg_frame_rate"])) != (W, H, 1096, 60):
        raise ValueError("Expected 1096 frames of 1080p60 reference")
    summary = dict(files=files, numpy=np.__version__,
                   ffmpeg=sp.check_output(["ffmpeg", "-version"], text=True).splitlines()[0])
    with ExitStack() as stack:
        def table(name):
            return csv.writer(stack.enter_context((out / (name + ".csv")).open("w", newline="")))

        src = table("reference")
        streams = {}
        tables = {}
        states = {}
        rows = {k: [] for k, *_ in shots}
        for k, path, *_ in shots:
            streams[k] = decode(path, int(files[k]["nb_frames"]))
            tables[k] = table(k)
        prev = None
        for i, rgb in enumerate(decode(ref, 1096)):
            y, prev, delta, stats = profile(rgb, prev)
            if i == 0:
                write(src, ["frame", "seconds", "mapped", "storm_cut", *stats])
            active = [s for s in shots if s[2] <= i < s[3]]
            write(src, [i, i / 60, int(bool(active)), int(i in CUTS), *stats.values()])
            for k, path, a, b, start in active:
                n = int(files[k]["nb_frames"]) - start
                if not 0 < n <= b - a:
                    raise ValueError(f"Unsupported candidate length {n}")
                j = start + ((i - a) * (n - 1) * 2 + b - a - 1) // (2 * (b - a - 1))
                last, old = states.get(k, (-1, None))[:2]
                held = j == last
                if not held:
                    for _ in range(last + 1, j + 1):
                        frame = next(streams[k])
                    cy, small, change, metrics = profile(frame, old)
                    states[k] = j, small, frame, cy, change, metrics
                _, small, frame, cy, change, metrics = states[k]
                error = np.abs(y - cy)
                temporal = None if i == a or i in CUTS else np.abs(delta if held else delta - change).mean()
                row = dict(rgb_mae=np.abs(rgb.astype(np.int16) - frame).mean(),
                           y_mae=error.mean(), y_rmse=np.sqrt(np.mean(error * error)),
                           delta_mae=temporal, **metrics,
                           display_motion=None if temporal is None else 0 if held else metrics["motion"],
                           ref_motion=None if temporal is None else stats["motion"])
                if i == a:
                    write(tables[k], ["reference", "candidate", "seconds", "held", *row])
                write(tables[k], [i, j, j / float(Fraction(files[k]["avg_frame_rate"])), int(held), *row.values()])
                rows[k].append(row)
                if i == b - 1:
                    if next(streams[k], None) is not None:
                        raise ValueError(f"Unused frames for {k}")
                    del states[k]
                    summary[k] = dict(reference_start=a, reference_stop=b, candidate_start=start,
                                      held_frames=b-a-n)
                    for key in row:
                        if key == "motion":
                            continue  # This native-frame metric repeats on held rows.
                        values = [r[key] for r in rows[k] if r[key] is not None]
                        summary[k][key] = round(float(np.mean(values)), 4) if values else None
                    print(k, summary[k], flush=True)
    (out / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--extra-pursuit", type=Path)
    args = parser.parse_args()
    extra = [("extra", args.extra_pursuit, 0, 270, 0)] if args.extra_pursuit else []
    audit(args.reference.resolve(), args.output, SHOTS + extra)
