"""Optional upper vermilion calibration under diffuse frontal light."""

import numpy as np

from .texture import _LINEAR, _encode, _raster, _smooth


def bands(contours, shape, *, scale=(1, 1)):
    """Sample both halves of the closed upper lip, in oriented pixel centres."""
    seam = np.asarray(contours["seam"], float)
    bounds = np.asarray(contours["lips"], float)
    span = np.linalg.norm(np.diff(contours["iris"], axis=0))
    if span < 72 or (np.diff(seam[:, 0]) <= 0).any():
        return None
    # Accept either winding, starting at any vertex. Skip ambiguous silhouettes.
    a = np.roll(bounds, -bounds[:, 0].argmin(), axis=0)
    a = np.vstack((a, a[0]))
    i = a[:, 0].argmax()
    sides = (a[: i + 1], a[i:][::-1])
    if any((np.diff(side[:, 0]) <= 0).any() for side in sides):
        return None
    left, right = seam[[0, -1], 0]
    if not 0.42 * span < right - left < 1.18 * span:
        return None
    mid = (left + right) / 2
    x0, y0 = np.maximum(0, np.floor(bounds.min(0) * scale - 0.12 * span)).astype(int)
    x1, y1 = np.minimum(shape[::-1], np.ceil(bounds.max(0) * scale + 1)).astype(int)
    rows, cols = np.ogrid[y0:y1, x0:x1]
    x = (cols + 0.5) / scale[0] - 0.5
    y = (rows + 0.5) / scale[1] - 0.5
    centre = np.abs(x - mid) < 0.25 * (right - left)
    if left < a[0, 0] - 0.04 * span or right > a[i, 0] + 0.04 * span:
        return None
    top, bottom = np.sort([np.interp(x, *side.T) for side in sides], axis=0)
    contact = np.interp(x, *seam.T)
    height = contact - top
    if (not centre.any() or (height[centre] < 0.065 * span).any()
            or ((bottom - contact)[centre] < 0.04 * span).any()):
        return None
    t = (y - top) / np.maximum(height, 1)
    dry = centre & (t > 0.24) & (t < 0.70) & (contact - y > 0.027 * span)
    rim = centre & (t > -0.06) & (t < 0.16)
    skin = centre & (top - y > 0.042 * span) & (top - y < 0.085 * span)
    return (slice(y0, y1), slice(x0, x1)), x < mid, dict(dry=dry, rim=rim, skin=skin)


def _swatch(rgb, annotation):
    mark = annotation["points"]["seam"]
    if not mark["visible"] or mark["set"] != "fit" or mark["confidence"] < 0.6:
        return None
    region = bands(annotation["contours"], rgb.shape[:2])
    if region is None:
        return None
    box, left, masks = region
    patch = rgb[box]
    halves = []
    peak = patch.max(-1)
    for side in (left, ~left):
        half = masks["dry"] & side
        valid = patch[half & (peak > 23) & (peak < 245)]
        if len(valid) < max(32, 0.8 * half.sum()):
            return None
        colour = np.median(valid, axis=0)
        if np.max(np.median(abs(valid - colour), axis=0)) > 18:
            return None
        halves.append(colour)
    spread = float(np.max(abs(halves[0] - halves[1])))
    if spread >= 28:
        return None
    trust = mark["confidence"] * (1 - _smooth(np.float64(spread), 10, 28))
    return np.mean(halves, axis=0), spread, float(trust)


def _support(face, ids, mouth):
    # Only triangles wholly within the dry upper strip. Zero-based loops
    # 0–2 line the opening. The pigment reaches its half-weight at 6 + 1/3.
    region = np.asarray(mouth)[3:, 15:]
    index = {v: (i + 3, j + 15) for (i, j), v in np.ndenumerate(region)}
    coords = np.array([index.get(v, (-1, -1)) for v in ids])
    tri = np.asarray(face["triangles"])
    tri = tri[(coords[tri, 0] >= 0).all(1)]
    if not len(tri):
        return
    shape = face["texture"].shape[:2]
    uv = face["uv"] * shape[::-1] - 0.5
    for x, y, i, bary in _raster(uv, tri, shape):
        ring, col = np.einsum("ni,nij->nj", bary, coords[tri[i]]).T
        # Fade clear of both commissures and the dry-to-skin boundary.
        side = np.minimum(col - 15, 37 - col)
        gain = _smooth(ring, 3.15, 4.95) * (1 - _smooth(ring, 5.68, 6.26))
        weight = gain * _smooth(side, 1.0, 6.0)
        use = weight > 0
        if use.any():
            yield y[use], x[use], weight[use]


def balance(face, ids, mouth, rgb, annotation, skin, upper):
    """Apply one bounded linear-light multiplier after the existing regional pass."""
    info = dict(method="upper-vermilion/v1", changed=0)
    if skin.get("review") or "medianSrgb" not in skin or "baseSrgb" not in upper:
        return dict(info, skipped="Need calibrated skin and dry upper lip")
    observation = _swatch(rgb, annotation)
    if observation is None:
        return dict(info, skipped="Need consistent left and right dry lip samples")
    colour, spread, trust = observation
    support = list(_support(face, ids, mouth))
    if not support:
        return dict(info, skipped="Missing upper lip chart")
    y, x, weight = (np.concatenate(batch) for batch in zip(*support))
    # Shared UV edges can be reached from both adjacent triangles.
    _, first = np.unique(y * face["texture"].shape[1] + x, return_index=True)
    x, y, weight = x[first], y[first], weight[first]
    albedo = face["texture"]
    old = albedo[y, x, :3]
    core = weight > 0.92
    if core.sum() < 16:
        return dict(info, skipped="Too few dry ridge texels")
    # Ring 5 under the fitted front key had an atlas / display sRGB
    # ratio near 0.85. Shrink this prior halfway toward unity. Do not
    # apply it to the shaded inner lip, even on a very bright portrait.
    target = np.interp(0.92 * colour, np.arange(256), _LINEAR) * (2 ** skin.get("exposureEV", 0))
    median = np.median(old[core], axis=0)
    base = np.interp(median, np.arange(256), _LINEAR)
    ratio = (target / np.maximum(base, 0.008)).clip(0.64, 1)
    gain = 1 + trust * (ratio - 1)
    new = _encode(_LINEAR[old] * (1 + weight[:, None] * (gain - 1)))
    albedo[y, x, :3] = new
    return dict(
        info, changed=int((new != old).any(1).sum()), sampleSrgb=colour.tolist(),
        halfDifferenceSrgb=spread, confidence=trust, baseSrgb=median.tolist(),
        gainLinear=gain.tolist(),
    )
