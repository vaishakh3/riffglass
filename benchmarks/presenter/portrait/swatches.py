"""Estimate the procedural skin anchor from a controlled, evenly lit portrait."""

import numpy as np
from PIL import Image, ImageDraw

from .texture import _LINEAR, _encode

# Inverse response of the stock adult swatch under --portrait-light front.
# Calibrated once on the prototype with the same eight sample locations.
# This is a camera-specific colour prior. It is not an albedo measurement.
_RESPONSE = _LINEAR[[175, 113, 84]] / _LINEAR[[205, 155, 134]]
_PATCHES = (
    (0, -0.72),
    (-0.40, -0.57),
    (0.40, -0.57),
    (-0.71, 0.39),
    (0.71, 0.39),
    (-0.67, 0.72),
    (0.67, 0.72),
    (0, 1.57),
)


def _face(shape, contours):
    mask = Image.new("L", shape[::-1])
    pen = ImageDraw.Draw(mask)

    def draw(key, points, fill=0):
        ring = np.asarray(points, dtype=float)
        if (
            ring.ndim != 2
            or ring.shape[1] != 2
            or len(ring) < 3
            or not np.all((0 <= ring) & (ring <= np.subtract(shape[::-1], 1)))
        ):
            raise ValueError("Check the portrait " + key)
        pen.polygon([tuple(p) for p in np.rint(ring).astype(int)], fill=fill)

    draw("outline", contours["outline"], 1)
    for key in ("eyes", "brows", "nostrils"):
        for region in contours[key]:
            draw(key, region)
    draw("lips", contours["lips"])
    return np.asarray(mask).astype(bool)


def diffuse_gain(rgb):
    """Approximate red shoulder of the AgX softbox response below the reference.

    Our first calibration had just one point. At a second, darker exposure
    the direct ratio overestimated red relative to green. A smooth, bounded
    correction keeps the original anchor, without keying on identity.
    """
    red = float(rgb[0])
    t = np.clip((205.0 - red) / 48.0, 0.0, 1.0)
    level = t * t * (3.0 - 2.0 * t)
    return np.array([1 - 0.315 * level, 1 + 0.069 * level, 1 + 0.31 * level])


def skin_swatch(rgb, annotation):
    """Use only visible skin on forehead, cheeks and chin, in an upright eye frame."""
    if "skin" in annotation:
        return annotation["skin"].lower(), dict(method="manual/v1", skin=annotation["skin"].lower())
    rgb = np.asarray(rgb)
    if rgb.dtype != np.uint8 or rgb.ndim != 3 or rgb.shape[2] != 3:
        raise ValueError("Expected oriented 8-bit sRGB skin samples")
    exposure = annotation.get("skinExposureEV", 0)
    contours = annotation["contours"]
    valid = _face(rgb.shape[:2], contours)
    pupils = np.asarray(contours["iris"], dtype=float)
    centre = pupils.mean(0)
    x = pupils[1] - pupils[0]
    y = np.array([-x[1], x[0]])
    r = max(3, round(0.059 * np.linalg.norm(x)))
    samples = []
    records = []
    for u, v in _PATCHES:
        point = np.rint(centre + x * u + y * v).astype(int)
        info = {"xy": point.tolist(), "radius": r}
        records.append(info)
        x0, y0 = point - r
        x1, y1 = point + r + 1
        if x0 < 0 or y0 < 0 or x1 > rgb.shape[1] or y1 > rgb.shape[0]:
            continue
        block = rgb[y0:y1, x0:x1]
        support = valid[y0:y1, x0:x1] & (block.max(-1) < 250) & (block.max(-1) > 20)
        if support.mean() < 0.70:
            continue
        value = np.median(block[support], axis=0)
        info["medianSrgb"] = value.tolist()
        samples.append(value)
    if len(samples) < 5:
        raise ValueError(
            "Too few reliable skin patches. Check the contours and exposure or set skin explicitly"
        )
    swatch = np.median(samples, axis=0)
    # Take patch medians before inversion to limit the influence of flash,
    # isolated marks and variations in the number of accepted skin pixels.
    gain = diffuse_gain(swatch)
    linear = np.interp(swatch, np.arange(256), _LINEAR) * _RESPONSE * gain * (2**exposure)
    if linear.max() > 1 or linear.max() < 0.009:
        raise ValueError(
            "Skin swatch is outside the output range. Adjust skinExposureEV or set skin explicitly"
        )
    skin = "#" + bytes(_encode(linear)).hex()
    spread = np.median(np.abs(samples - swatch), axis=0)
    return skin, dict(
        method="front-softbox/v3",
        linearGain=gain.round(5).tolist(),
        skin=skin,
        exposureEV=exposure,
        medianSrgb=swatch.tolist(),
        madSrgb=spread.tolist(),
        patches=records,
        review=bool(spread.max() > 20 or len(samples) < 7),
    )
