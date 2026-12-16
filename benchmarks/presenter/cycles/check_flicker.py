"""Inspect isolated and broad one-frame reversals in verified presenter PNG triplets."""

import argparse
from hashlib import sha256
import io
import json
import math
import re
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter


def _limit(a, radius, op):
    """Square min/max filter with clipped support at the frame edge."""
    for axis in (0, 1):
        out = a.copy()
        view, target = (a, out) if axis == 0 else (a.T, out.T)
        for k in range(1, radius + 1):
            op(target[k:], view[:-k], out=target[k:])
            op(target[:-k], view[k:], out=target[:-k])
        a = out
    return a


def _smooth(a, radius):
    return np.asarray(Image.fromarray(a).filter(ImageFilter.BoxBlur(radius)))


def reversal(left, middle, right, radius, *, point=False):
    """Signed excursion beyond both neighbouring ranges, with a spatial check on points."""
    lo = _limit(np.minimum(left, right), radius, np.minimum)
    hi = _limit(np.maximum(left, right), radius, np.maximum)
    if point:
        # A new flat surface visible during a blink is not a spark. Require
        # the same signed contrast against this frame's own local mean.
        local = _smooth(middle, 1)
        np.minimum(lo, local, out=lo)
        np.maximum(hi, local, out=hi)
    return middle.astype(np.int16) - np.clip(middle, lo, hi)


def regions(track, width, height):
    """Sampling windows for the two front-facing phone takes, not semantic masks."""
    yield "full", (0, 0, width, height)
    left, right, mouth = (track["regions"][k] for k in ("leftEye", "rightEye", "mouth"))
    center_l, center_r = ((box[0] + box[2]) / 2 for box in (left, right))
    dx = center_r - center_l
    dy = dx * width / height
    x, y = (center_l + center_r) / 2, (left[1] + right[1] + left[3] + right[3]) / 4
    if not 0 < dx < 1:
        raise ValueError("Expected separated eyes")
    windows = (
        ("crown", (x - dx, y - 1.9 * dy, x + dx, y - 1.4 * dy)),
        ("sides", (x - 1.6 * dx, y - 1.1 * dy, x - 0.88 * dx, y + 1.53 * dy)),
        ("sides", (x + 0.88 * dx, y - 1.1 * dy, x + 1.6 * dx, y + 1.53 * dy)),
        ("forehead", (x - 0.4 * dx, y - 0.85 * dy, x + 0.4 * dx, y - 0.53 * dy)),
        ("cheeks", (x - 0.8 * dx, y + 0.25 * dy, x - 0.4 * dx, y + 0.65 * dy)),
        ("cheeks", (x + 0.4 * dx, y + 0.25 * dy, x + 0.8 * dx, y + 0.65 * dy)),
        ("eyes", left),
        ("eyes", right),
        ("mouth", mouth),
        ("wardrobe", (0.14, 0.81, 0.86, 0.96)),
    )
    for name, box in windows:
        a, b, c, d = (round(k * size) for k, size in zip(box, (width, height) * 2))
        if not (0 <= a < c <= width and 0 <= b < d <= height):
            raise ValueError("Expected phone framing and in-frame timing boxes")
        yield name, (a, b, c, d)


def update(total, image, box, index, threshold, full):
    a, b, c, d = box
    window = image[b:d, a:c]
    total["examined"] += window.size
    # Keep a maximum and exact pixel counts for each sign. For the whole
    # picture, also retain one location per affected frame and sign.
    for sign, op, select in (
        ("bright", window.argmax, np.greater_equal),
        ("dark", window.argmin, np.less_equal),
    ):
        limit = threshold if sign == "bright" else -threshold
        count = int(np.count_nonzero(select(window, limit)))
        total[sign] += count
        y, x = map(int, np.unravel_index(op(), window.shape))
        value = int(window[y, x])
        if value == 0 or (value > 0) != (sign == "bright"):
            continue
        sample = dict(frame=index, x=a + x, y=b + y, delta=value)
        peak = sign + "Peak"
        if peak not in total or abs(value) > abs(total[peak]["delta"]):
            total[peak] = sample
        if full and count:
            total.setdefault(sign + "Frames", []).append(dict(sample, pixels=count))


def _frame(folder, i, seal, size):
    # Render publishes the receipt first and links the finished PNG atomically.
    # Decode only the exact bytes hashed here, even if a file changes afterwards.
    path = folder / f"{i:04}.png"
    receipt = json.loads((folder / ".frames" / f"{i:04}.json").read_bytes())
    raw = path.read_bytes()
    digest = sha256(raw).hexdigest()
    if receipt["render"] != seal or receipt["files"][path.name] != digest:
        raise ValueError(f"Changed image or recipe for frame {i}")
    with Image.open(io.BytesIO(raw), formats=["PNG"]) as picture:
        if (
            picture.size != size
            or picture.mode not in ("RGB", "RGBA")
            or getattr(picture, "n_frames", 1) != 1
        ):
            raise ValueError(f"Unexpected PNG format or dimensions at frame {i}")
        if picture.mode == "RGBA":
            if picture.getchannel("A").getextrema() != (255, 255):
                raise ValueError(f"Nonopaque frame {i}")
            picture = picture.convert("RGB")
        luma = np.asarray(picture.convert("L", (0.2126, 0.7152, 0.0722, 0.0)))
    return digest, luma


def check(folder, timing, first=0, last=119):
    meta, labels = (folder / "render.json").read_bytes(), timing.read_bytes()
    manifest, tracks = json.loads(meta), json.loads(labels)
    shot, options = manifest["shot"], manifest["settings"]
    w, h = shot["width"], shot["height"]
    if not (
        manifest["version"] == 1
        and tracks["schema"] == "presenter.timing/1"
        and re.fullmatch("[0-9a-f]{64}", shot["take"])
        and shot["take"] == tracks["take"]
        and shot["frames"] == len(tracks["frames"]) == 120
        and shot["fps"] == tracks["fps"] == 24
        and options["yaw"] == options["pitch"] == 0
        and type(w) is type(h) is int
        and 72 <= w <= 1080
        and w * 16 == h * 9
        and type(first) is type(last) is int
        and 0 <= first
        and first + 2 <= last < 120
    ):
        raise ValueError("Expected matching front-view shot, timing and at least three frames")
    for i in range(first, last + 1):
        row = tracks["frames"][i]
        if (
            row["frame"] != i
            or len(row["lidGapMm"]) != 2
            or not all(math.isfinite(v) for v in (*row["lidGapMm"], row["mouthGapMm"]))
        ):
            raise ValueError(f"Invalid motion at frame {i}")
    # ±3 pixels at width 540. Both paths inspect signed luma code values.
    radius = max(1, round(3 * w / 540))
    seal = sha256(meta).hexdigest()
    report = dict(
        schema="presenter.flicker/1",
        first=first,
        last=last,
        width=w,
        height=h,
        radius=radius,
        sensor=bool(options.get("phone_sensor", False)),
        render=seal,
        timing=sha256(labels).hexdigest(),
        take=shot["take"],
        png={},
        point=dict(threshold=28),
        patch=dict(threshold=9),
    )
    prev, mid = None, None
    for i in range(first, last + 1):
        digest, luma = _frame(folder, i, seal, (w, h))
        report["png"][i] = digest
        nxt = (luma, _smooth(luma, 3))
        if prev is not None:
            j = i - 1
            row = tracks["frames"][j]
            adjacent = tracks["frames"][j - 1 : j + 2]
            changing = {
                "eyes": any(np.ptp([r["lidGapMm"][k] for r in adjacent]) >= 1 for k in (0, 1)),
                "mouth": np.ptp([r["mouthGapMm"] for r in adjacent]) >= 1,
            }
            for k, kind in enumerate(("point", "patch")):
                delta = reversal(prev[k], mid[k], nxt[k], radius, point=k == 0)
                for key, bounds in regions(row, w, h):
                    name = key + ("Moving" if changing.get(key) else "")
                    bucket = report[kind].setdefault(name, dict(examined=0, bright=0, dark=0))
                    update(bucket, delta, bounds, j, report[kind]["threshold"], key == "full")
        prev, mid = mid, nxt
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("timing", type=Path)
    parser.add_argument("--first", type=int, default=0, help="first PNG, inclusive")
    parser.add_argument("--last", type=int, default=119, help="last PNG, inclusive")
    cfg = parser.parse_args()
    result = check(cfg.folder, cfg.timing, cfg.first, cfg.last)
    print(json.dumps(result, indent=2, allow_nan=False))
