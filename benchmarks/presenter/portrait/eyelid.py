"""Sample a visible supratarsal fold above both traced apertures, once at bake time."""

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

from cast import FOLD_METHOD, MIN_FOLD_MM, MAX_FOLD_MM


def _ribbon(rgb, polygon, scale, side):
    # Columns run from the inner corner to the temple on either eye.
    p = np.asarray(polygon, float)
    a, b = p, np.roll(p, -1, axis=0)
    x = p[:, 0] * side
    width = np.ptp(x)
    if not 18 * scale <= width <= 38 * scale:
        return None
    xs = side * (x.min() + width * np.linspace(0.205, 0.795, 60))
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
