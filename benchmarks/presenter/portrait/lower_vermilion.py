"""A bounded change to dry lower-lip chroma in the neutral UV atlas."""

import numpy as np
from scipy.ndimage import gaussian_filter1d, map_coordinates

from .fit import project
from .texture import _LINEAR, _encode, _luma, _raster, _smooth


def _observe(rgb, edge, scale):
    """Measure the transition on both sides. Never seek the darkest row."""
    # Millimetres at lip depth, following the projected neutral boundary.
    x = edge[7, 0] + scale * np.arange(-9, 9.1, 0.5)
    if (
        np.any(np.diff(edge[:, 0]) <= 0)
        or x[0] <= edge[2, 0]
        or x[-1] >= edge[-3, 0]
    ):
        return None
    y = np.interp(x, *edge.T)
    rows = np.arange(-48, 65) / 8
    points = np.stack(np.broadcast_arrays(x, y + rows[:, None] * scale))
    if (points < 1).any() or (points > np.subtract(rgb.shape[1::-1], 2)[:, None, None]).any():
        return None
    # Sample only this small strip. A narrow blur reduces sensitivity to pores.
    samples = np.stack([
        map_coordinates(channel, points[::-1], order=1, output=float) for channel in rgb.transpose(2, 0, 1)
    ], axis=-1)
    samples = gaussian_filter1d(samples, 2, axis=0, mode="nearest")
    inner = np.median(samples[rows < -3], axis=0)
    outer = np.median(samples[rows > 5], axis=0)
    # Use log G/B, which is invariant to a common multiplicative change.
    # A deep sublabial shadow can also change hue. Exclude a column if
    # its darkest band is near black or far darker than both endpoints.
    darkest = samples[:, :, 1].min(axis=0)
    valid = (darkest > 28) & (darkest > 0.50 * np.minimum(inner[:, 1], outer[:, 1]))
    valid &= samples.max(axis=(0, 2)) < 248
    valid &= samples.min(axis=(0, 2)) > 8
    _, green, blue = np.maximum(samples, 1).transpose(2, 0, 1)
    hue = np.log(green / blue)
    lip = np.median(hue[rows < -3], axis=0)
    skin = np.median(hue[rows > 5], axis=0)
    valid &= skin - lip > 0.075
    # Require a persistent transition with consistent direction. A dark
    # crease flanked by two similar patches cannot qualify on its own.
    change = hue[16:] - hue[:-16]
    offsets = rows[8:-8]
    strength = change - 0.5 * np.abs(hue[8:-8] - (skin + lip) / 2)
    best = strength.argmax(0)
    raw = offsets[best]
    valid &= (abs(raw) <= 4) & (strength.max(0) > 0.055)
    sides = [valid & (x < edge[7, 0]), valid & (x > edge[7, 0])]
    if min(side.sum() for side in sides) < 10:
        return None
    shift = float(np.median(raw[valid]))
    spread = float(np.median(abs(raw[valid] - shift)))
    if spread > 0.8 or abs(np.diff([np.median(raw[s]) for s in sides])[0]) > 1:
        return None
    # Use two robust bounds. The core-to-skin chroma step caps the tint.
    # The median profile (one target per row) prevents overshooting a rim
    # which is already pink. No per-column texture or lightness transfers.
    core, base = (np.median(v[valid], axis=0) for v in (inner, outer))
    a, b = (np.interp(v, np.arange(256), _LINEAR) for v in (core, base))
    colour = np.log(a / b)
    colour = np.clip(colour - colour[1], 0, 0.6)
    median = np.median(samples[:, valid], axis=1)
    curve = np.log(np.interp(median, np.arange(256), _LINEAR))
    return shift, spread, int(valid.sum()), colour, rows, curve - curve[:, 1:2]


def _support(face, ids, lower):
    """Use only the dry lower strip. The outer ring and corners stay fixed."""
    lookup = {v: (i, j) for (i, j), v in np.ndenumerate(lower)}
    rc = np.array([lookup.get(v, (-1, -1)) for v in ids])
    tri = np.asarray(face["triangles"])
    tri = tri[(rc[tri, 0] >= 4).all(1)]
    if len(tri):
        shape = face["texture"].shape[:2]
        uv = face["uv"] * shape[::-1] - 0.5
        for x, y, i, w in _raster(uv, tri, shape):
            ring, col = np.einsum("ni,nij->nj", w, rc[tri[i]]).T
            yield y, x, ring, col


def balance(face, ids, mouth, rgb, camera, seam):
    """Transfer only a colour difference, preserving luminance before quantization."""
    info = dict(method="lower-vermilion/v1", changed=0)
    if seam["set"] != "fit" or not seam["visible"] or seam["confidence"] < 0.6:
        return dict(info, skipped="Need a reliable fit mark at the closed seam")
    lower = np.asarray(mouth)[:, :15]
    index = {v: i for i, v in enumerate(ids)}
    positions = 100 * face["positions"]
    a, b = [positions[[index[i] for i in row]] for row in lower[-2:]]
    edge, depth = project((2 * a + b) / 3, camera)
    scale = camera["f"] / (1000 * depth[7])
    step = (project(b, camera)[0][:, 1] - project(a, camera)[0][:, 1]) / scale
    if not 2 < scale < 24 or np.min(step[4:11]) < 1.0:
        return dict(info, skipped="Check lower lip scale and frontal view")
    dx, dy = (edge[7] - seam["xy"]) / scale
    if abs(dx) > 3 or not 7 < dy < 15:
        return dict(info, skipped="Check seam registration and lower lip height")
    sensed = _observe(rgb, edge, scale)
    if sensed is None:
        return dict(info, skipped="Check shadow, colour contrast and bilateral edge agreement")
    estimate, spread, columns, colour, rows, curve = sensed
    info.update(edgeOffsetMm=estimate, madMm=spread, columns=columns)
    if estimate < 0.35:
        return dict(info, skipped="No evidence for extending the dry lower pigment")
    # Shrink toward the original roll and leave at least a quarter ring
    # between the shifted centre and the outer boundary of the chart.
    shift = min(estimate * seam["confidence"] / (1 + spread), 1.2, 0.4 * step[4:11].min())
    samples = list(_support(face, ids, lower))
    if not samples:
        return dict(info, skipped="No lower lip chart")
    y, x, r, col = [np.concatenate(group) for group in zip(*samples)]
    tex = face["texture"]
    _, unique = np.unique(y * tex.shape[1] + x, return_index=True)
    y, x, r, col = [a[unique] for a in (y, x, r, col)]
    mm = (r - (6 + 1 / 3)) * np.interp(col, np.arange(15), step)
    weight = _smooth(mm, -1.6, 1.6) - _smooth(mm - shift, -1.6, 1.6)
    weight *= _smooth(r, 4.25, 5.5) * (1 - _smooth(r, 6.60, 7.0))
    weight *= 1 - _smooth(abs(col - 7), 1, 3)
    span = (np.interp(col, np.arange(15), edge[:, 0]) - edge[7, 0]) / scale
    weight *= 1 - _smooth(abs(span), 6, 9)
    active = weight > 0
    if not active.any():
        return dict(info, skipped="No lower lip texels inside observed strip")
    y, x, mm, weight = [a[active] for a in (y, x, mm, weight)]
    old = tex[y, x, :3]
    rgb0 = _LINEAR[old]
    current = np.log(np.maximum(rgb0, 1e-6))
    desired = np.stack([np.interp(mm, rows, c) for c in curve.T], axis=1)
    residual = desired - (current - current[:, 1:2])
    delta = np.minimum(weight[:, None] * colour, 0.5 * np.maximum(residual, 0))
    target = rgb0 * np.exp(delta)
    target *= (_luma(rgb0) / np.maximum(_luma(target), 1e-8))[:, None]
    # Skip a saturated texel instead of clipping any channel.
    updated = _encode(np.where(target.max(1, keepdims=True) <= 1, target, rgb0))
    tex[y, x, :3] = updated
    return dict(
        info, changed=int((old != updated).any(1).sum()), pigmentShiftMm=float(shift),
        relativeLogColour=colour.tolist(), peakWeight=float(weight.max()),
    )
