"""Bounded brow projection for an experimental front-lit portrait fit."""

import numpy as np
from scipy.ndimage import map_coordinates

from head import SOURCE
from lid_rings import SEAMS
from .eyelid import _height, _scan
from .fit import ANCHORS, _smooth
from .texture import _LINEAR

MAX_SUPPORT_MM = 2.4


def _relative(rgb, trace, scale):
    x, upper, lower = trace
    if not 4 * scale <= np.median(lower - upper) <= 13 * scale:
        return None
    if (upper < 8 * scale).any() or (lower + 17 * scale > rgb.shape[0] - 1).any():
        return None

    def luma(start, end):
        grid = np.broadcast_arrays(np.linspace(start, end, 15), x)
        value = np.stack(
            [map_coordinates(c, grid, order=1) for c in rgb.transpose(2, 0, 1)], axis=-1
        )
        peak = value.max(axis=-1)
        use = (peak > 32) & (peak < 243)
        if use.mean() < 0.70:
            return None
        return np.median(_LINEAR[value[use]] @ [0.2126, 0.7152, 0.0722])

    plate = luma(upper - 8 * scale, upper - 5.5 * scale)
    cheek = luma(lower + 12 * scale, lower + 17 * scale)
    if plate is None or cheek is None:
        return None
    return float(plate / max(0.01, cheek))


def support(rgb, annotation, camera):
    """Only relax the donor's deep overhang for a visible pair of bright upper lids."""
    scale = camera["f"] / -camera["t"][2]
    if scale < 3:
        return 0.0
    values = []
    for side, name, polygon in zip((-1, 1), ("right", "left"), annotation["contours"]["eyes"]):
        marks = [annotation["points"][name + key] for key in ("LidTop", "LidBase")]
        if len(polygon) < 7 or any(
            p["set"] != "fit" or not p["visible"] or p["confidence"] < 0.5 for p in marks
        ):
            return 0.0
        trace = _scan(polygon, scale, side, np.linspace(0.27, 0.73, 31))
        if trace is None:
            return 0.0
        # Reject swapped, crooked or poorly registered traces. Neither
        # iris centre nor any reserved landmark is used as an input.
        x, upper, lower = trace
        for p, y in zip(marks, (upper, lower)):
            if np.hypot(x - p["xy"][0], y - p["xy"][1]).min() > 2.5 * scale:
                return 0.0
        r = _relative(rgb, trace, scale)
        if r is None or r > 1.35:
            return 0.0
        values.append(r)
    if abs(values[0] - values[1]) > 0.30:
        return 0.0
    # These empirical limits use the direct lighting of the donor.
    # A bright upper lid can also result from lighting or makeup.
    return round(MAX_SUPPORT_MM * float(_smooth((np.mean(values) - 0.66) / 0.29)), 3)


def refine(meshes, index, amount):
    """Transport every absolute pose with the same bind-space offset in mm."""
    if not 0 <= amount <= MAX_SUPPORT_MM:
        raise ValueError(f"Expected brow support from 0 through {MAX_SUPPORT_MM} mm")
    if not amount:
        return
    x, y, z = meshes[0].T.copy()
    pinned = {i for row in ANCHORS.values() for i in row}
    pinned.update(i for pair in SEAMS for row in pair for i in row)
    for tag in ("r-eye", "l-eye"):
        pinned.update(i for row in SOURCE["rings"][tag][:5] for i in row)
    for side, rows in zip((-1, 1), SEAMS):
        edge = meshes[0, [index[i] for i in rows[0]]]
        u = y - _height(edge, x)
        lateral = side * x
        weight = _smooth((lateral - 10) / 13) * _smooth((52 - lateral) / 14)
        weight *= _smooth((z - 119) / 10) * _smooth((38 - u) / 25)
        weight *= _smooth((u - 2.5) / 9.5)
        weight[[index[i] for i in pinned]] = 0
        meshes[..., 2] -= amount * weight
