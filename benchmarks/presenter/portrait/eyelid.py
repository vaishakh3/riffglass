"""Fit the native apertures and sample visible supratarsal folds once at bake time."""

import numpy as np
from scipy.ndimage import gaussian_filter, gaussian_filter1d, map_coordinates

from cast import FOLD_METHOD, MIN_FOLD_MM, MAX_FOLD_MM
from lid_rings import SEAMS
from .fit import _smooth, project


def _scan(polygon, scale, side, fractions):
    # Columns run from the inner corner to the temple on either eye.
    p = np.asarray(polygon, float)
    a, b = p, np.roll(p, -1, axis=0)
    x = p[:, 0] * side
    width = np.ptp(x)
    if not 18 * scale <= width <= 38 * scale:
        return None
    xs = side * (x.min() + width * fractions)
    lo = np.minimum(a[:, 0], b[:, 0])
    hi = np.maximum(a[:, 0], b[:, 0])
    crosses = (xs[:, None] >= lo) & (xs[:, None] < hi)
    if not (crosses.sum(1) == 2).all():
        return None
    # Intersect only crossing segments. Vertical edges have zero width.
    t = np.divide(
        xs[:, None] - a[:, 0], b[:, 0] - a[:, 0], where=crosses, out=np.zeros(crosses.shape)
    )
    ys = a[:, 1] + t * (b[:, 1] - a[:, 1])
    top = np.where(crosses, ys, np.inf).min(1)
    base = np.where(crosses, ys, -np.inf).max(1)
    return xs, top, base


def _height(edge, x):
    # The recessed inner corner doubles back in x on the donor.
    order = np.argsort(edge[:, 0])
    return np.interp(x, edge[order, 0], edge[order, 1])


def _central(t):
    return _smooth((t - 0.11) / 0.29) * _smooth((0.98 - t) / 0.35)


def _offsets(lids, polygon, marks, side, camera):
    """Bounded displacement in mm. Abstain on ambiguous or untrusted traces."""
    if len(polygon) < 7 or any(
        p["set"] != "fit" or not p["visible"] or p["confidence"] < 0.5 for p in marks
    ):
        return None
    scale = camera["f"] / -camera["t"][2]
    uv, _ = project(lids, camera)
    p = np.asarray(polygon)
    x = side * p[:, 0]
    corners = p[[x.argmin(), x.argmax()]]
    if np.max(abs(uv[0, [0, -1]] - corners)) > 3.5 * scale or np.ptp(x) < 18 * scale:
        return None

    # Translate the central pair toward their marked x coordinates. Neither
    # the held pupil nor the optical axis enters this fit.
    anchors = uv[[0, 1], [7, 6], 0]
    error = (np.array([m["xy"][0] for m in marks]) - anchors) / scale
    confidence = [m["confidence"] for m in marks]
    dx = 0.60 * np.clip(np.average(error, weights=confidence), -1.15, 1.15)
    t = np.linspace(0.05, 0.95, 19)
    trace = _scan(polygon, scale, side, t + side * dx * scale * _central(t) / np.ptp(x))
    if trace is None:
        return None
    _, top, base = trace
    if not 4 * scale <= np.median(base - top) <= 13 * scale:
        return None
    # Compare equal fractions of each span, keeping the canthi locked.
    a, b = uv[0, [0, -1], 0]
    arc = np.array([_height(row, a + t * (b - a)) for row in uv])
    error = (arc - [top, base]) / scale
    smooth = gaussian_filter1d(error, 1.2, axis=-1, mode="nearest")
    if np.max(np.abs(smooth)) > 3.0:
        return None
    dy = 0.76 * np.clip(smooth, -1.2, 1.2)

    # On narrow apertures avoid fitting both margins inward at once.
    # Reserve a small arch on the nasal side for convergent, upward gaze
    # during a cheek lift. The reserve is an empirical rig constraint.
    gap = lids[0, 7, 1] - _height(lids[1], lids[0, 7, 0])
    narrow = _smooth((8.4 - gap) / 1.1)
    centre = np.exp(-((t - 0.46) / 0.21) ** 6)
    reserve = 0.30 + 0.30 * np.exp(-((t - 0.37) / 0.10) ** 2)
    floor = dy[1, 7:12].mean() + reserve * _smooth((dy[1] - dy[0]) / 0.2)
    dy[0] += np.maximum(floor - dy[0], 0) * narrow * centre
    # Soften the transition back toward the measured temporal margin.
    dy = gaussian_filter1d(dy, 1.35, axis=-1, mode="nearest")
    trust = min(1.0, min(confidence) / 0.85)
    return t, dx * trust, np.clip(dy, -1.04, 1.04) * trust


def refine_lids(meshes, index, annotation, camera):
    """Transport neutral and all absolute poses through the same local field, in mm."""
    rest = meshes[0].copy()
    x, y, z = rest.T
    for side, name, rows, polygon in zip(
        (-1, 1), ("right", "left"), SEAMS, annotation["contours"]["eyes"], strict=True
    ):
        lids = rest[[[index[i] for i in row] for row in rows[:2]]]
        marks = [annotation["points"][name + key] for key in ("LidTop", "LidBase")]
        offsets = _offsets(lids, polygon, marks, side, camera)
        if offsets is None:
            continue
        knots, dx, dy = offsets
        mask = (x * side > 9) & (x * side < 52) & (z > 103) & (y > 705) & (y < 751)
        px, py = meshes[:, mask, :2].transpose(2, 0, 1)
        inner, outer = lids[0, [0, -1], 0]
        t = (px - inner) / (outer - inner)
        high, low = [_height(edge, px) for edge in lids]
        upper, lower = [np.interp(t, knots, row) for row in dy]
        ends = _smooth((t - 0.095) / 0.185) * _smooth((0.985 - t) / 0.255)
        # Equal positions in a closed blink take the same displacement
        # regardless of which margin they belonged to in the open eye.
        w = np.clip((py - low) / np.maximum(high - low, 2.9), 0, 1)
        taper = _smooth((high + 10 - py) / 9) * _smooth((py - low + 8) / 7)
        taper *= _smooth((z[mask] - 103) / 14)
        meshes[:, mask, 0] += taper * _central(t) * dx
        meshes[:, mask, 1] += taper * ends * (w * upper + (1 - w) * lower)


def _ribbon(rgb, polygon, scale, side):
    result = _scan(polygon, scale, side, np.linspace(0.205, 0.795, 60))
    if result is None:
        return None
    xs, top, base = result
    if (top < 7 * scale).any() or np.median(base - top) < 4 * scale:
        return None

    # Linear interpolation only needs these narrow samples, even on large images.
    grid = np.broadcast_arrays(top - scale * np.arange(57)[:, None] / 8, xs)
    sample = np.stack(
        [map_coordinates(c, grid, order=1, output=float) for c in rgb.transpose(2, 0, 1)], axis=-1
    )
    log_y = np.log(np.maximum(11, sample @ [0.24, 0.68, 0.08]))
    return gaussian_filter(log_y, (1.1, 1.6))


def _ridge(profile):
    # Require lighter strips 0.75 mm to either side of a narrow trough.
    # Reject simple lash edges and smooth shadows.
    low = profile[:-12] - profile[6:-6]
    high = profile[12:] - profile[6:-6]
    weaker = np.minimum(low, high)
    contrast = 0.5 * weaker + 0.25 * (low + high)
    mm = (np.arange(len(contrast)) + 6) / 8
    allowed = (mm >= MIN_FOLD_MM) & (mm <= MAX_FOLD_MM)
    scores = np.where(allowed[:, None] & (weaker >= 0.055), contrast, 0)
    distance = mm[scores.argmax(0)]
    peak = scores.max(0)
    heights = []
    support = []
    # Robust medians at 30%, 50%, 70% of the aperture width. Each band
    # needs comparable heights across at least 12 of its 20 columns.
    for d, strength in zip(np.split(distance, 3), np.split(peak, 3)):
        reliable = strength >= 0.11
        if reliable.sum() < 12:
            return None
        reliable &= abs(d - np.median(d[reliable])) <= 0.60
        if reliable.sum() < 12:
            return None
        heights.append(float(np.median(d[reliable])))
        support.append(reliable.mean() * min(1.0, np.median(strength[reliable]) / 0.32))
    if max(abs(np.diff(heights))) > 1:
        return None
    return heights, np.mean(support)


def fit_folds(rgb, annotation, camera):
    """Measure a paired feature using oriented sRGB and validated v1 contours."""
    scale = camera["f"] / -camera["t"][2]  # fitted px/mm at the eye plane
    if scale < 3:
        return None
    heights, confidence = [], []
    for side, name, polygon in zip((-1, 1), ("right", "left"), annotation["contours"]["eyes"]):
        lid = annotation["points"][name + "LidTop"]
        if not lid["visible"] or lid["set"] != "fit" or lid["confidence"] < 0.5:
            return None
        profile = _ribbon(rgb, polygon, scale, side)
        estimate = _ridge(profile) if profile is not None else None
        if estimate is None:
            return None
        samples, support = estimate
        heights.append(samples)
        confidence.append(round(float(lid["confidence"] * support), 3))
    # Avoid assuming an isolated feature on one eye describes both sides.
    if min(confidence) < 0.45 or abs(heights[0][1] - heights[1][1]) > 1.75:
        return None
    return dict(method=FOLD_METHOD, heightMm=heights, confidence=confidence)
