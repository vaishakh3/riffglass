"""Measure the trough below a fitted neutral lid once, in camera millimetres."""

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

from cast import LOWER_CREASE
from .eyelid import _scan


def _profile(image, polygon, side, scale, mark):
    if len(polygon) < 7 or mark["set"] != "fit" or not mark["visible"] or mark["confidence"] < 0.5:
        return None
    columns = np.linspace(0.15, 0.85, 75)
    curve = _scan(polygon, scale, side, columns)
    if curve is None:
        return None
    x, top, low = curve
    if not 4 * scale <= np.median(low - top) <= 13 * scale:
        return None
    if np.hypot(x - mark["xy"][0], low - mark["xy"][1]).min() > 2.5 * scale:
        return None
    mm = np.arange(17, 81) / 8
    grid = np.broadcast_arrays(low + scale * mm[:, None], x)
    if grid[0].max() > image.shape[0] - 1:
        return None
    color = np.stack(
        [map_coordinates(c, grid, order=1, output=float) for c in image.transpose(2, 0, 1)], axis=-1
    )
    log_y = np.log(np.maximum(color @ [0.24, 0.68, 0.08], 11))
    return gaussian_filter(log_y, (1.75, 2.15)), mm


def _line(profile, mm):
    # Require lighter skin on both banks 1.25 mm from a trough. A smooth
    # fall in illumination or a single lash edge is insufficient.
    low = np.minimum(profile[:-20], profile[20:]) - profile[10:-10]
    position = mm[low.argmax(0) + 10]
    contrast = low.max(0)
    anchors, strength = [], []
    for d, c in zip(np.split(position, 5), np.split(contrast, 5)):
        use = c > 0.034
        if use.sum() < 9:
            return None
        use &= abs(d - np.median(d[use])) <= 0.75
        if use.sum() < 9:
            return None
        anchors.append(np.median(d[use]))
        strength.append(np.median(c[use]) * np.sqrt(use.mean()))
    if max(abs(np.diff(anchors))) > 1.75:
        return None
    return np.asarray(anchors), float(np.median(strength))


def fit_creases(image, ann, camera):
    """Treat the two sides independently, accept a consistent pair or abstain."""
    scale = camera["f"] / -camera["t"][2]
    if scale < 3:
        return None
    positions, contrast = [], []
    for side, name, ring in zip((-1, 1), ("right", "left"), ann["contours"]["eyes"]):
        trace = _profile(image, ring, side, scale, ann["points"][name + "LidBase"])
        estimate = None if trace is None else _line(*trace)
        if estimate is None:
            return None
        values, level = estimate
        positions.append(values.tolist())
        contrast.append(round(min(0.35, level), 4))
    if min(contrast) < 0.0625 or abs(positions[0][2] - positions[1][2]) > 1.5:
        return None
    return dict(method=LOWER_CREASE, belowMm=positions, contrast=contrast)
