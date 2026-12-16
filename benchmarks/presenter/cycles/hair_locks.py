"""An optional bind-space finish for the presenter's fitted hair curves.

The original roots, first segments, free tips and flexible ends stay pinned.
Use once after combing and before constructing the bob's WaveMotion.
"""

import numpy as np

from cycles_hair import _ramp, _skin_triangles, _unit
from groom import _families, _limit
from parting import _growth, _radial, _seam


def _part(p, chart, rng, bob):
    """Lean rising shafts across different short stretches of the fitted part."""
    station, x, rise = _growth(p, chart)
    n = _radial(p)
    tangent = _unit(np.array([1.0, 0.0, 0.0]) - n * n[:, :, :1])
    t = np.arange(p.shape[1])[None]
    u = _ramp((t - 1) / 1.6) * _ramp((p.shape[1] - 1 - t) / 2.4)
    reach = _ramp((7.9 - abs(x)) / 5.8) * _ramp((rise - 0.55) / 1.8)
    reach *= _ramp((15.2 - rise) / 5.7) * _ramp((station + 4) / 4.2)
    reach *= _ramp((39 - station) / 7.0)
    # Unequal, overlapping shoulders. A few longer curves cross the seam.
    jitter = rng.uniform(-0.82, 0.82, (len(p), 1))
    s = 0.61 * station[:, :1] + 0.39 * station + jitter
    left = 3.5 * np.exp(-np.square((s - 2.9) / 3.2)) + 3.5 * np.exp(-np.square((s - 16.2) / 2.6))
    right = 4.4 * np.exp(-np.square((s - 10.6) / 3.5)) + 4.15 * np.exp(-np.square((s - 25.2) / 3.7))
    factor = rng.uniform(0.52, 1.18, (len(p), 1))
    factor += (rng.random((len(p), 1)) < 0.091) * 0.89
    side = _ramp((x + 0.79) / 1.64)
    shift = factor * ((1.0 - 0.94 * side) * left - (0.06 + 0.94 * side) * right)
    amplitude = 1.0 if bob else 0.39
    move = (0.001 * amplitude * shift * reach * u)[..., None] * tangent
    q = _limit(p, move)
    # Let a few tufts sweep across the gap with a full shaft radius.
    overlap = np.clip(np.abs(shift) * (0.78 if bob else 0.31), 0, 1) * reach * u
    return q, overlap


def loosen(xyz, counts, chart, *, bob, radius, seed=554031):
    if chart is None:
        return
    offsets = np.r_[0, counts.cumsum()[:-1]]
    x, y, z = xyz.T
    front = (x > -0.004) & (x < 0.042) & (y < -0.088) & (z > 0.783) & (z < 0.846)
    nearby = np.logical_or.reduceat(front, offsets)
    rng = np.random.default_rng(seed)
    for size in np.unique(counts[nearby]):
        rows = np.flatnonzero(nearby & (counts == size))
        for start in range(0, len(rows), 512):
            ids = offsets[rows[start : start + 512], None] + np.arange(size)
            xyz[ids], overlap = _part(xyz[ids].astype(float), chart, rng, bob)
            width = radius[ids]
            gain = np.clip(45e-6 / width.max(1, keepdims=True) - 1, 0, 0.94)
            radius[ids] = width * (1 + gain * overlap)


def _lock(p, radius, pigment, *, rng, bob, main):
    """Lean fine tufts into and out of the existing waves, at physical arclength."""
    m = p.shape[1]
    families = _families(p, _unit(np.gradient(p, axis=1)))
    count = np.bincount(families)
    starts = np.cumsum(count) - count
    centers = np.add.reduceat(p, starts, axis=0) / count[:, None, None]
    for _ in range(2):
        centers[:, 1:-1] += 0.21 * (centers[:, :-2] + centers[:, 2:] - 2 * centers[:, 1:-1])

    def tuft(a, b):
        return rng.uniform(a, b, (len(starts), 1))[families]

    def strand(a, b):
        return rng.uniform(a, b, (len(p), 1))

    fraction = 0.48 if main else (0.22 if bob else 0.17)
    which = (count[families] >= 4) & (tuft(0, 1)[:, 0] < fraction)
    guide = centers[families]
    tangent = _unit(np.gradient(guide, axis=1))
    head = guide - [0, -50, 746]
    radial = head / np.square([70, 92, 90])
    h = 86 * (np.linalg.norm(head / [70, 92, 90], axis=2) - 1)
    x, y, z = guide.transpose(2, 0, 1)
    if bob:
        radial[:, :, 2] *= _ramp((z - 744) / 48)
        radial[:, :, 1] -= 0.008 * _ramp((-y - 39) / 57)
    else:
        knot = (guide[:, :1, 2] > 830) & (guide[:, :1, 1] > -75)
        bun = (guide - [-5, -10, 854]) / np.square([43, 43, 34])
        radial = np.where(knot[..., None], bun, radial)
    cross = np.cross(tangent, _unit(radial))
    side = _unit(cross)
    outward = np.cross(side, tangent)
    # Gather only the component across a lock. Adjacent shafts have different lengths.
    projected = ((p - guide) * tangent).sum(2)
    shift = guide + projected[..., None] * tangent - p
    span = np.linalg.norm(np.diff(p, axis=1), axis=2)
    arc = np.column_stack((np.zeros(len(p)), span.cumsum(1)))
    ends = arc[:, -1:] - arc
    t = np.arange(m)[None]
    smooth = _ramp((t - 1) / 2.0) * _ramp((m - 1 - t) / 2.0)
    support = smooth * _ramp((arc - 5) / 17) * _ramp((ends - 3) / 15)
    support *= _ramp((np.linalg.norm(cross, axis=2) - 0.18) / 0.39)
    support *= _ramp((12 - np.linalg.norm(shift, axis=2)) / 6)
    support *= _ramp((h - 6.0) / 7.0)
    if bob:
        support *= _ramp((p[:, :, 2] - 669) / 19) * _ramp((-y - 10) / 37)
    else:
        support *= _ramp((z - 730) / 35) * _ramp((-y + 17) / 35)
    support *= which[:, None]

    # Strength and direction of the bend vary over a lock's exposed span.
    phase = tuft(-np.pi, np.pi) + arc * tuft(0.042, 0.092)
    wave = 0.55 + 0.45 * np.sin(phase)
    height = tuft(3.4, 8.6) * (0.32 + 0.68 * wave)
    width = tuft(-2.3, 2.3) + tuft(1.2, 3.7) * np.cos(phase + 0.38)

    # A changing oval cross section. Let one or two neighbours peel away.
    lane = (np.arange(len(p)) - starts[families] + strand(0.18, 0.82)[:, 0]) / count[families]
    curl = strand(-np.pi, np.pi) + arc * strand(0.12, 0.28)
    swing = (lane[:, None] - 0.5) * tuft(0.55, 1.56)
    swing = swing + strand(-0.12, 0.12) + 0.089 * np.sin(curl)
    turn = phase * 0.73 + tuft(-np.pi, np.pi)
    width += swing * np.cos(turn)
    height += swing * np.sin(turn) + 0.096 * np.cos(curl)
    height += (lane[:, None] < 0.13) * strand(0.33, 1.6) * np.sin(curl * 0.42)
    gain = 1.0 if bob else 0.74
    delta = 0.94 * shift + gain * (outward * height[..., None] + side * width[..., None])
    delta /= np.maximum(1, np.linalg.norm(delta, axis=2, keepdims=True) / 9.0)
    q = _limit(p, delta * support[..., None])

    # Keep the full shaft diameter until the staggered final taper.
    level = support.max(1)
    if bob and not main:
        low = _ramp((737 - z) / 54) * _ramp((abs(x) - 56) / 23) * _ramp((-y + 13) / 40)
        # Only pigment and radius can change in the region animated by WaveMotion.
        low *= which[:, None] * (t > 1) * (ends > 0)
        level = np.maximum(level, low.max(1))
        support = np.maximum(support, low)
    tone = tuft(0, 1)
    pigment_target = np.where(tone < 0.31, tuft(0.364, 0.484), tuft(0.782, 0.878))[:, 0]
    pigment_target += strand(-0.022, 0.022)[:, 0]
    pigment += (pigment_target - pigment) * level
    shaft = radius.max(1, keepdims=True)
    growth = np.clip(strand(40e-6, 49e-6) / shaft - 1, 0, 0.62)
    radius *= 1 + growth * support
    if bob and not main:
        taper = _ramp(ends / tuft(14.0, 21.5))
        radius += low * np.maximum(0, shaft * taper - radius)
    return (q * 0.001).astype("f"), radius, pigment


def dress(xyz, radius, counts, pigment, *, bob, seed=45832):
    """Group the outer lengths in place. Positions are Blender bind metres."""
    offsets = np.r_[0, counts.cumsum()[:-1]]
    # These control counts identify the exposed guides and secondary panels in
    # cycles_wave and cycles_hair. The first entry is the hand-laid outer bank.
    lengths = (37, 23, 25, 26, 27) if bob else (25, 15, 17, 18)
    rng = np.random.default_rng(seed)
    for size in lengths:
        rows = np.flatnonzero(counts == size)
        for start in range(0, len(rows), 512):
            sub = rows[start : start + 512]
            ids = offsets[sub, None] + np.arange(size)
            xyz[ids], radius[ids], pigment[sub] = _lock(
                xyz[ids].astype(float) * 1000,
                radius[ids],
                pigment[sub],
                rng=rng,
                bob=bob,
                main=size == lengths[0],
            )


def accents(xyz, radius, counts, *, bob, seed=86581):
    """A few curled baby hairs over the forehead and lifted ends of the updo."""
    rng = np.random.default_rng(seed)
    offsets = np.r_[0, counts.cumsum()[:-1]]
    for m in ((13,) if bob else (13, 15, 16, 19)):
        rows = np.flatnonzero(counts == m)
        if not len(rows):
            continue
        ids = offsets[rows, None] + np.arange(m)
        p = xyz[ids].astype(float) * 1000
        x, y, z = p.transpose(2, 0, 1)
        fringe = m <= 15
        if fringe:
            length = np.linalg.norm(np.diff(p, axis=1), axis=2).sum(1)
            use = (y[:, 0] < -98) & (z[:, 0] > 757) & (z[:, 0] < 798)
            use &= (length > 11) & (length < 29) & (abs(x[:, -1] - x[:, 0]) > 6.4)
            use &= abs(x[:, 0] - 25) > 5.5
        else:
            use = ((abs(x) > 72) & (y < -13) & (z > 729) & (z < 800)).any(1)
        if not use.any():
            continue
        ids = ids[use]
        p = p[use]
        n = _radial(p * 0.001)
        family = _families(p, _unit(np.gradient(p, axis=1)))

        def lock(lo, hi):
            return rng.uniform(lo, hi, (family[-1] + 1, 1))[family]

        t = np.linspace(0, 1, m)[None]
        arch = _ramp((t - 0.09) / 0.37) * _ramp((1.0 - t) / 0.47)
        strength = rng.uniform(0.91, 1.09, (len(p), 1))
        selected = lock(0, 1) < (0.44 if fringe else 0.13)
        if fringe:
            down = _unit(n * n[:, :, 2:3] - [0.0, 0.0, 1.0])
            aim = down * lock(3.1, 5.5)[..., None] + n * lock(0.71, 1.56)[..., None]
        else:
            aim = n * lock(4.75, 8.92)[..., None]
        weight = arch * selected
        q = _limit(p, aim * (strength * weight)[..., None])
        xyz[ids] = q * 0.001
        width = radius[ids]
        gain = np.clip(39e-6 / width.max(1, keepdims=True) - 1, 0, 0.71)
        radius[ids] = width * (1 + weight * gain)


def finish(fibre, rig, path, *, bob):
    """Write the existing Cycles point and curve attributes once in bind space."""
    data = fibre.data
    offsets = np.empty(len(data.curves) + 1, dtype="i")
    data.curve_offset_data.foreach_get("value", offsets)
    counts = np.diff(offsets)
    if not np.any(counts == (37 if bob else 25)):
        raise ValueError("Expected fitted presenter outer locks")
    xyz = np.empty((offsets[-1], 3), dtype="f")
    radius = np.empty(offsets[-1], dtype="f")
    pigment = np.empty(len(counts), dtype="f")
    layer = "WavePigment" if bob else "MiraPigmentVariation"
    data.attributes["position"].data.foreach_get("vector", xyz.ravel())
    data.attributes["radius"].data.foreach_get("value", radius)
    data.attributes[layer].data.foreach_get("value", pigment)
    base = np.float32(0.731)
    pigment += base
    chart = _seam(path, _skin_triangles(rig))
    dress(xyz, radius, counts, pigment, bob=bob)
    accents(xyz, radius, counts, bob=bob)
    loosen(xyz, counts, chart, bob=bob, radius=radius)
    if chart is None:
        # The closed, dark sweeps need finer tonal relief than a parted
        # fringe. Leave sparse grey fibres on coiled lengths untouched.
        rows = np.isin(counts, [15, 17, 18, 25])
        pigment[rows] += 0.717 * np.maximum(0.0, 0.639 - pigment[rows])
    data.attributes["position"].data.foreach_set("vector", xyz.ravel())
    data.attributes["radius"].data.foreach_set("value", radius)
    data.attributes[layer].data.foreach_set("value", pigment - base)
    if hasattr(data, "tag_positions_changed"):
        data.tag_positions_changed()
    data.update_tag()
