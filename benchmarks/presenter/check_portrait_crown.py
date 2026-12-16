"""Compare the outer crown in a source portrait and a matched frontal still.

python3 -B benchmarks/presenter/check_portrait_crown.py ORIGINAL.png FRONT.png

Use an uncropped, level head against a plain light background, with dark hair
visible across the top and sides. Verify these conditions by eye. No fitted
landmarks, camera, hairline trace or render metadata enter the measurement.
See CROWN.md for the protocol and its limitations.
"""

import argparse
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

from portrait import source


ANGLES = np.arange(-80, 81)
THRESHOLDS = (0.65, 0.55, 0.75)
RADII = np.arange(820, 179, -1) / 1120  # fractions of image width, outside in


def _sample(rgb):
    h, w = rgb.shape[:2]
    if w < 320 or abs(5 * w - 4 * h) > 4:
        raise ValueError("Use the original 4:5 framing at least 320 pixels wide")
    # Smooth at a fixed image scale to suppress sparse flyaways and grain.
    grey = rgb[: round(0.41 * h)] @ np.array([0.2126, 0.7152, 0.0722])
    grey = gaussian_filter(grey, 1.4 * w / 560)
    pad = round(0.04 * w)
    sides = np.concatenate([grey[:, :pad], grey[:, -pad:]], axis=1)
    light = np.median(sides)
    if light < 105 or np.percentile(abs(sides - light), 99) > 0.15 * light:
        raise ValueError("Use a plain light background at both sides of the head")
    a = np.deg2rad(ANGLES[:, None])
    x = (0.5 + np.sin(a) * RADII) * w - 0.5
    y = 0.4 * h - np.cos(a) * RADII * w - 0.5
    return map_coordinates(grey / light, [y, x], order=1, cval=np.inf)


def _radii(samples, threshold):
    # Require eight further dark samples over the next 1/140 of the width.
    window = np.lib.stride_tricks.sliding_window_view(samples, 9, axis=1)
    hit = (window < threshold).all(axis=-1)
    row = np.arange(len(hit))
    i = hit.argmax(axis=1)
    outside, inside = samples[row, i - 1], samples[row, i]
    bad = (i == 0) | ~np.isfinite(outside)
    if bad.any():
        degrees = ANGLES[bad].tolist()
        raise ValueError(f"Clipped or missing dark outline at {degrees} degrees")
    fraction = (outside - threshold) / (outside - inside)
    return RADII[i - 1] + fraction * (RADII[i] - RADII[i - 1])


def _metrics(reference, candidate, width):
    error = (candidate - reference) * width
    return dict(
        meanAbsolutePx=float(abs(error).mean()),
        p95AbsolutePx=float(np.percentile(abs(error), 95)),
        biasPx=float(error.mean()),
        imageLeftBiasPx=float(error[ANGLES < -30].mean()),
        topBiasPx=float(error[abs(ANGLES) <= 30].mean()),
        imageRightBiasPx=float(error[ANGLES > 30].mean()),
    )


def compare(original, still):
    images = {}
    measurements = {}
    for name, path in (("original", original), ("still", still)):
        rgb, info = source.image(source.read_bytes(path, 32 * 1024 * 1024))
        images[name] = info
        measurements[name] = _sample(rgb)
    if images["original"]["sha256"] == images["still"]["sha256"]:
        raise ValueError("Expected a separate rendered still")
    rows = []
    for threshold in THRESHOLDS:
        row = dict(backgroundFraction=threshold)
        profiles = []
        for name, samples in measurements.items():
            try:
                profiles.append(_radii(samples, threshold))
            except ValueError as exc:
                row.setdefault("unresolved", {})[name] = str(exc)
        if len(profiles) == 2:
            row.update(_metrics(*profiles, images["original"]["width"]))
        rows.append(row)
    return dict(
        format="riffglass.portrait-crown/v1",
        images=images,
        rayCount=len(ANGLES),
        primary=rows[0],
        sensitivity=rows[1:],
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original", type=Path)
    parser.add_argument("still", type=Path)
    args = parser.parse_args()
    try:
        report = compare(args.original, args.still)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    print(json.dumps(report, indent=2, allow_nan=False))
    if "unresolved" in report["primary"]:
        raise SystemExit(1)
