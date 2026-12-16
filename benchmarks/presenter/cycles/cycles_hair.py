"""Mira's swept hair for Cycles, sampled from the actual procedural Riffglass grids.

Import this module once and call build_hair(".../guides.npz",rig=rig) at the bind
pose. The object contains Blender-space metres at identity. Transform the
whole object with the head. HairSections forms the dark interior underneath.
Disable HairWisps in Cycles because each of those paths is a guide here.

Only the Blender entry point imports bpy. The deterministic NumPy sampler
strand_data(path) is also useful for checking a bind pose outside Blender.
"""

import numpy as np


# Families have independent packing densities and lengths. All distances in metres.
_TARGET = np.array([11600, 5320, 306, 4660, 3620, 748, 1180], dtype=float)
_POINTS = (18, 15, 18, 18, 17, 18, 17)
_STRANDS_PER_CLUMP = (15, 11, 12, 11, 10, 11, 17)
_ROOT_RADIUS = (39.0, 37.0, 30.0, 40.0, 38.0, 37.0, 36.0)
_LIFT = (0.00119, 0.00093, 0.00024, 0.00125, 0.00119, 0.00095, 0.00074)
_TAU = np.pi * 2


def _unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def _ramp(t):
    x = np.clip(t, 0, 1)
    return x * x * (3 - 2 * x)


def _cubic(t, count):
    """Cardinal spline with clamped endpoints, at fractional control indices."""
    t = np.clip(t, 0, count - 1)
    idx = np.minimum(t.astype("i"), count - 2)
    a = t - idx
    b = a * a
    c = b * a
    weights = 0.5 * np.stack([-a + 2 * b - c, 2 - 5 * b + 3 * c, a + 4 * b - 3 * c, c - b], axis=-1)
    return np.clip(idx[..., None] + np.arange(-1, 3), 0, count - 1), weights.astype("f")


def _sample_grid(grid, across, along):
    """Interpolate full curved lanes, preserving the comb orientation of every grid."""
    i, wx = _cubic(across, len(grid))
    lanes = np.einsum("bijk,bi->bjk", grid[i], wx)
    j, wy = _cubic(along, grid.shape[1])
    return np.einsum("btjk,btj->btk", lanes[np.arange(len(across))[:, None, None], j], wy)


def _widths(grid, kind):
    # Estimate the available arc length across the hair. The bun's polar ends
    # and the tucked ends of swept locks should not determine the packing.
    if kind == 0:
        stations = [0.12, 0.24, 0.37]
    elif kind == 2:
        stations = [0.08, 0.23, 0.42]
    else:
        stations = [0.31, 0.5, 0.68]
    p = grid[:, np.rint(np.array(stations) * (grid.shape[1] - 1)).astype("i"), :3]
    return np.mean(np.linalg.norm(np.diff(p, axis=0), axis=-1), axis=1)


def _bundle(grid, kind, width, n, rng, parted=False):
    steps = _POINTS[kind]
    t = np.linspace(0, 1, steps)[None, :]
    # Stratify roots in arclength. Groups vary in density and follow shared
    # low-frequency bends. Finer uncorrelated offsets keep fibres separable.
    m = max(2, int(round(n / _STRANDS_PER_CLUMP[kind])))
    x = (np.arange(n) + rng.random(n)) / n
    family = np.minimum((x * m).astype("i"), m - 1)
    cumulative = np.r_[0, np.cumsum(width)]
    col = np.interp(x * cumulative[-1], cumulative, np.arange(len(cumulative)))

    if parted:
        # Keep a fine opening at the scalp. The two nearest lanes are
        # compressed by the original parting and would overlap the skin gap.
        col += (2.54 + rng.uniform(-0.32, 0.22, n)) * (1 - _ramp(col / 5.7))

    def clump(lo, hi):
        return rng.uniform(lo, hi, (m, 1))[family]

    def strand(lo, hi):
        return rng.uniform(lo, hi, (n, 1))

    start = strand(0.0, 0.055)
    end = strand(0.93, 0.999)
    if kind == 0:
        start *= 0.13
        end = strand(0.87, 0.995)
    if kind == 2:
        start *= 0.57
        end = strand(0.48, 1.0) ** 0.55
    along = (start + (end - start) * t) * (grid.shape[1] - 1)
    guide = _sample_grid(grid, col, along)
    p = guide[:, :, :3]
    tangent = _unit(np.gradient(p, axis=1))
    across = _unit(np.cross(tangent, guide[:, :, 3:]))
    outward = _unit(np.cross(across, tangent))

    mid = grid.shape[1] // 2
    if np.median(across[:, steps // 2] @ (grid[-1, mid, :3] - grid[0, mid, :3])) < 0:
        across = -across

    # Physical widths of interpolated sections are not uniform. Keep the
    # strands on narrow locks tighter, particularly around the ears.
    local_spacing = min(1.0, float(cumulative[-1]) / m / 0.0024)
    phase = clump(-np.pi, np.pi)
    bend = clump(0.56, 1.46) * _TAU * t + phase
    lift_envelope = np.sin(np.pi * t) ** 0.71
    sweep = clump(0.00022, 0.00117) * np.sin(bend)
    sweep += clump(0.00013, 0.00050) * np.sin(2.21 * bend + 0.6 * phase)
    # Local clustering becomes stronger along the lock, never at the roots.
    half_span = (x - (family + 0.5) / m)[:, None] * cumulative[-1]
    sweep -= half_span * clump(0.17, 0.52) * np.sin(np.pi * t)
    phi = strand(-np.pi, np.pi)
    curl = strand(1.52, 3.82) * _TAU * t + phi
    frizz = strand(0.000046, 0.00044) * (1 + 1.9 * (rng.random((n, 1)) > 0.962))
    if kind in (1, 3, 4, 5):
        sweep *= 1.36
    drift = local_spacing * lift_envelope * (sweep + frizz * np.sin(curl))
    if kind != 2:
        # Fill the spaces between the lifted families with unbroken rows.
        # The two layers share the comb tangent, without sharing every bend.
        spread = strand(0.0, 1.0) < (0.25 if kind in (0, 3) else 0.44)
        drift *= np.where(spread, strand(0.58, 0.88), strand(0.078, 0.285))
        drift += (0.00016 * np.sin(curl) + strand(-0.00025, 0.00025)) * lift_envelope
    thickness = _LIFT[kind]
    coat = thickness * (clump(0.53, 1.40) + strand(-0.22, 0.45))
    coat = coat * (0.83 + 0.26 * np.sin(bend + 1.31))
    loose = (rng.random((n, 1)) < 0.018) * strand(0.0006, 0.0021)
    if kind in (1, 3, 4, 5):
        loose += (rng.random((n, 1)) < 0.061) * strand(0.00047, 0.00177)
    height = (coat + loose) * (0.21 + 0.89 * lift_envelope) + frizz * 0.59 * np.cos(curl)
    # Tuck cut ends into the underlying locks at either end. Only naturally
    # free tips from the temple curls and individually laid wisps remain out.
    height -= thickness * 1.19 * (1 - _ramp(t / 0.11))
    if kind != 2:
        height -= thickness * 1.65 * _ramp((t - 0.83) / 0.17)
    strand_p = p + across * drift[..., None] + outward * height[..., None]

    # Stagger the front edge tangentially along the forehead. This also
    # ensures that roots meet the scalp instead of starting in empty air.
    if kind == 0:
        origin = np.array([0, -0.050, 0.746])
        radii = np.array([0.070, 0.092, 0.090])
        normal = _unit((p[:, 0] - origin) / (radii * radii))
        forward = tangent[:, 0]
        flat = _unit(forward - normal * (normal * forward).sum(1, keepdims=True))
        spread = strand(-0.00042, 0.00086) + clump(-0.00027, 0.00034)
        wobble = flat * spread + normal * strand(-0.00084, 0.00006)
        strand_p -= wobble[:, None, :] * (1 - _ramp(t / 0.144))[..., None]
    r0 = _ROOT_RADIUS[kind] * 1.0e-6
    taper = (0.57 + 0.43 * _ramp(t / 0.074)) * (1 - 0.91 * _ramp((t - 0.714) / 0.286))
    if kind == 2:
        taper *= 1 - 0.55 * t
    r = r0 * strand(0.74, 1.24) * clump(0.86, 1.14) * taper
    return strand_p.astype("f"), r.astype("f")


def _wisps(points, counts, rng, density, planted=False, skin=None):
    """Recover exact lengths and curves of the visible, separately groomed ends."""
    starts = np.cumsum(counts) - counts
    for k in np.unique(counts):
        selected = starts[counts == k]
        # Fine loops, parting, brow-length baby curls, and longer temple ends.
        copies = {
            7: 2.10,
            8: 1.75,
            11: 2.75,
            14: 1.30,
            16: 2.40,
            17: 1.50,
            27: 3.2,
            29: 1.80,
            31: 1.75,
        }.get(int(k), 1.5)
        repeats = np.floor(copies * density + rng.random(len(selected))).astype("i")
        sources = np.repeat(selected, repeats)
        if not len(sources):
            continue
        n = len(sources)
        steps = int(np.clip(k, 8, 18))
        t = np.linspace(0, 1, steps)[None, :]
        src = points[sources[:, None] + np.arange(k)]
        index, weights = _cubic(t[0] * (k - 1), k)
        line = np.einsum("ntjc,tj->ntc", src[:, index], weights)
        tangent = _unit(np.gradient(line, axis=1))
        d = rng.normal(size=(n, 1, 3))
        d = _unit(d - tangent * (d * tangent).sum(-1, keepdims=True))
        wave = np.sin(_TAU * t * rng.uniform(0.8, 2.2, (n, 1)) + rng.uniform(-np.pi, np.pi, (n, 1)))
        amp = 0.000115 if k < 12 else 0.00021
        offset = rng.uniform(-amp, amp, (n, 1)) * (0.75 + 0.56 * wave)
        line += (offset[..., None] * d).astype("f")
        base = 23.0e-6 if k <= 8 else 29.0e-6
        r = (
            base
            * rng.uniform(0.72, 1.2, (n, 1))
            * (0.33 + 0.67 * _ramp(t / 0.25))
            * (1 - 0.92 * _ramp((t - 0.62) / 0.38))
        )
        if planted and k == 7:
            continue
        if k == 27 and skin is not None:
            line = _clear_temple(line, skin)
        yield line, r.astype("f")


def _in_skin(root, normal, skin):
    """Intersect the local skin along a radial line. Reject missed or distant roots.

    Nearest centroid is just a bounded candidate search. Test the actual triangles,
    including the optional subdivided face, with no dependency on SciPy in Blender.
    """
    # The contact search is local. Exclude the opposite temple and neck.
    near = (skin.max(1) >= root.min(0) - 0.012) & (skin.min(1) <= root.max(0) + 0.012)
    skin = skin[near.all(1)]
    if not len(skin):
        return np.full(len(root), np.inf)
    centers = skin.mean(1)
    length = (centers * centers).sum(1)
    shifts = np.full(len(root), np.inf)

    def dot(a, b):
        return (a * b).sum(-1)

    for i in range(0, len(root), 64):
        p, d = root[i : i + 64, None], normal[i : i + 64, None]
        score = length - 2 * (p[:, 0] @ centers.T)
        k = min(24, len(centers))
        near = np.argpartition(score, k - 1, axis=1)[:, :k]
        a, b, c = np.moveaxis(skin[near], 2, 0)
        n = _unit(np.cross(b - a, c - a))
        facing = dot(n, d)
        t = dot(a - p, n) / np.maximum(facing, 1.0e-8)
        hit = p + d * t[..., None]
        inside = (facing > 0.38) & (np.abs(t) < 0.005)
        for v, w in ((a, b), (b, c), (c, a)):
            inside &= dot(np.cross(w - v, hit - v), n) >= -1.0e-12
        t[~inside] = np.inf
        shifts[i : i + len(p)] = t[np.arange(len(p)), np.abs(t).argmin(1)]
    return shifts


def _clear_temple(path, skin):
    """Lay loose temple strands over the cheek in the actual bind pose."""
    knots = np.arange(path.shape[1])
    blend = np.exp(-0.5 * ((knots[:, None] - knots) / 1.34) ** 2)
    for sign in (-1, 1):
        ids = np.flatnonzero(sign * path[:, 0, 0] > 0.0)
        if not len(ids):
            continue
        p = path[ids].astype(float)
        normal = _unit((p - [0.0, -0.050, 0.746]) / np.square([0.070, 0.092, 0.090]))
        depth = _in_skin(p.reshape(-1, 3), normal.reshape(-1, 3), skin).reshape(p.shape[:2])
        amount = np.maximum(0.0, np.where(np.isfinite(depth), depth + 0.00088, 0.0))
        # Spread contact correction across neighbouring knots. The slightly
        # larger clearance also protects the interpolated curve between them.
        envelope = np.max(amount[:, :, None] * blend, axis=1)
        path[ids] = p + normal * envelope[:, :, None]
    return path


def _rootlets(batches, skin, rng, density, *, closed=False):
    """Place separate follicles along the six scalp sections in physical arclength.

    The original paired seven-point guides are useful as low-count ribbons.
    Cloning each pair at portrait density creates visible fans at the hairline.
    """
    t = np.linspace(0.0, 1.0, 11)[None, :, None]
    for index, (grid, kind, _) in enumerate(batches):
        if kind != 0:
            continue
        edge = grid[:, 0, :3]
        arc = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(edge, axis=0), axis=1))]
        # More fine hairs above the temples than on the back of the neck.
        front = _ramp((-edge[:, 1] - 0.047) / 0.048)
        n = max(2, round(arc[-1] * density * (2550 + 15800 * front.mean())))
        u = (np.arange(n) + rng.random(n)) * arc[-1] / n
        lane = np.interp(u, arc, np.arange(len(arc)))
        row = _sample_grid(grid, lane, np.zeros((n, 1)))[:, 0, :3].astype(float)
        normal = _unit((row - [0, -0.050, 0.746]) / np.square([0.070, 0.092, 0.090]))
        # Use the scalp margin, independent of the upswept lock direction.
        across = (
            _sample_grid(grid, lane + 0.56, np.zeros((n, 1)))[:, 0, :3]
            - _sample_grid(grid, lane - 0.56, np.zeros((n, 1)))[:, 0, :3]
        )
        inward = _unit(np.cross(normal, across))
        end = _sample_grid(grid, lane, rng.uniform(2.4, 5.1, (n, 1)))[:, 0, :3]
        inward *= np.where(np.sum((end - row) * inward, axis=1, keepdims=True) < 0, -1.0, 1.0)
        side = np.cross(normal, inward)

        def noise(a, b):
            return rng.uniform(a, b, (n, 1))

        # Millimetre-scale variation is continuous. Only thinner, shorter hairs
        # reach beyond the main roots, with longer sweeps towards the temples.
        light = _ramp((-row[:, 1:2] - 0.047) / 0.054)
        temple = _ramp((abs(row[:, 0:1]) - 0.029) / 0.026)
        # Uneven waves of short growth. Each follicle still has its own offset
        # and heading, so adjacent roots never diverge from a shared centre.
        x = u[:, None]
        edge = (
            0.00054 * np.sin(264 * x + 1.37) + 0.00044 * np.sin(531 * x + 0.6) + 0.00017 * np.sin(1304 * x)
        )
        vellus = noise(0.0, 1.0) < 0.24 + 0.11 * temple
        curl = (noise(0.0, 1.0) < 0.044 + 0.094 * temple) & (light > 0.35)
        edge += light * (0.00061 * np.cos(211 * x + index) + 0.00039 * np.sin(595 * x + 1.7))
        reach = noise(-0.00082, 0.00213) + edge + 0.00049 * temple
        reach += light * (noise(0.00029, 0.00157) + vellus * noise(0.00125, 0.00333))
        reach = np.where(curl, edge + noise(0.0016, 0.0037), reach)
        root = row + 0.00165 * normal - reach * inward
        depth = _in_skin(root, normal, skin)
        valid = np.isfinite(depth)
        if not closed and index in (0, 3):
            valid &= lane > 2.4
        start = root + normal * (np.where(valid, depth, 0.0)[:, None] - noise(0.00028, 0.00047))

        # A few longer hairs turn across the temple before joining the sweep.
        # The direction is shared only over a few millimetres, not a whole lane.
        tangent = end - start
        tangent = _unit(tangent - normal * (normal * tangent).sum(1, keepdims=True))
        heading = _unit(0.72 * tangent + 0.28 * inward + side * noise(-0.46, 0.46))
        arcside = np.where(np.sin(237 * x) + noise(-0.65, 0.65) > 0, 1.0, -1.0) * side
        lean = _unit(0.25 * heading + arcside * noise(0.64, 1.0) - inward * noise(0.15, 0.54))
        heading = np.where(curl, lean, np.where(vellus, _unit(heading + side * noise(-1.1, 1.1)), heading))
        soft = start + noise(0.0041, 0.0084) * heading + normal * noise(0.0007, 0.00145)
        tip = np.where(
            curl,
            start
            + arcside * noise(0.0035, 0.0068)
            + inward * noise(0.0045, 0.008)
            + normal * noise(0.0015, 0.0035),
            np.where(vellus, soft, end),
        )
        length = np.linalg.norm(tip - start, axis=1, keepdims=True)
        a = start + length * np.where(curl, 0.52, 0.204) * heading + normal * noise(0.00115, 0.00191)
        b = 0.32 * start + 0.68 * tip + side * noise(-0.00132, 0.00132) + normal * noise(0.00044, 0.00147)
        b += curl * (arcside * noise(0.0014, 0.0029) - inward * 0.0026)
        path = (
            start[:, None] * (1 - t) ** 3
            + 3 * a[:, None] * t * (1 - t) ** 2
            + 3 * b[:, None] * t**2 * (1 - t)
            + tip[:, None] * t**3
        )
        diameter = np.where(curl, noise(41.0, 63.0), np.where(vellus, noise(26.0, 45.0), noise(42.0, 73.0)))
        taper = (0.26 + 0.74 * _ramp(t[0, :, 0] / 0.25)) * (1 - 0.965 * _ramp((t[0, :, 0] - 0.54) / 0.46))
        radius = 0.5e-6 * diameter * taper
        tangent = _unit(np.diff(path, axis=1))
        valid &= ((tangent[:, 1:] * tangent[:, :-1]).sum(-1) > 0.55).all(1)
        yield path[valid].astype("f"), radius[valid].astype("f")


def _comb_short_side(grid, lanes, t):
    """Route the short leading lock along the rising right temple.

    Use the exact same angular coordinates as the authored scalp patch.
    The long-side sweep on the opposite side of the part stays in place.
    """
    d = np.r_[0, 0.006, 0.014, 0.027, 0.044, 0.065, 0.09, 0.119, np.linspace(0.15, 0.92, 20)]
    v = np.r_[0, 0.013, 0.027, 0.045, 0.069, 0.098, 0.136, np.linspace(0.174, 1, 23)]
    radius = 0.003 + 0.028 * np.sin(np.pi * t) ** 0.85
    x = 0.032 + 0.17 * np.sin(0.83 * np.pi * t) ** 1.06 - 1.65 * lanes * radius * np.sin(0.5 * np.pi * t)
    y = 0.021 + 0.75 * t**1.1 + radius * lanes * np.cos(0.5 * np.pi * t)
    across = np.interp(x, d, np.arange(len(d)))
    along = np.interp(y, v, np.arange(len(v)))
    guide = _sample_grid(grid, across.ravel(), along.reshape(-1, 1)).reshape(*x.shape, 6)
    guide[:, :, 3:] = _unit(guide[:, :, 3:])
    lift = -0.0008 + np.sin(np.pi * t) ** 0.71 * (0.00117 + 0.00045 * (1 - lanes * lanes))
    guide[:, :, :3] += lift[..., None] * guide[:, :, 3:]
    return guide


def _sweep(batches, fibres, counts):
    """Tuck the two leading groups into the fitted cap. Retain the seed order."""
    cap = [grid for grid, kind, w in batches if kind == 0]
    folds = [grid for grid, kind, w in batches if kind == 6]
    if len(cap) != 6 or len(folds) != 2 or folds[-1].shape != (7, 29, 6):
        raise ValueError("Expected the Mira guide layout")
    if np.max(folds[-1][:, :, 0]) < 0.071:
        return
    t = np.linspace(0.0, 1.0, 29)[None, :]
    folds[0][:] = _comb_long_side(cap[0], np.linspace(-1.0, 1.0, 7)[:, None], t)
    folds[-1][:] = _comb_short_side(cap[3], np.linspace(-1.0, 1.0, 7)[:, None], t)
    ends = np.cumsum(counts)[counts == 29]
    if len(ends) != 18:
        raise ValueError("Expected paired Mira leading wisps")
    u = np.linspace(-0.91, 0.91, 9)[:, None]
    guide = _comb_long_side(cap[0], u, t)
    lift = 0.00146 * np.sin(np.pi * t) ** 0.81 * (0.85 + 0.34 * np.cos(10 * t + 3.7 * u))
    fibres[ends[:9, None] + np.arange(-29, 0)] = guide[:, :, :3] + lift[..., None] * guide[:, :, 3:]
    guide = _comb_short_side(cap[3], u, t)
    lift = 0.00108 * np.sin(np.pi * t) ** 1.2 * (0.8 + 0.47 * np.cos(8 * t + 3 * u))
    fibres[ends[9:, None] + np.arange(-29, 0)] = guide[:, :, :3] + lift[..., None] * guide[:, :, 3:]


def _loops(batches, rng, density):
    """Short raised arcs over the knot, folds and leading locks, buried at both ends."""
    t = np.linspace(0.0, 1.0, 13)[None, :]
    arch = np.sin(np.pi * t) ** 1.35
    for grid, kind, _ in batches:
        target = (11, 3, 0, 24, 12, 32, 22)[kind]
        n = round(target * density)
        if not n:
            continue
        col = rng.uniform(0.04, 0.96, n) * (len(grid) - 1)
        span = rng.uniform(0.17, 0.42, (n, 1))
        along = rng.uniform(0.08, 0.51, (n, 1)) + t * span
        sample = _sample_grid(grid, col, along * (grid.shape[1] - 1))
        point, up = sample[:, :, :3], _unit(sample[:, :, 3:])
        side = _unit(np.cross(np.gradient(point, axis=1), up))
        height = -0.00062 + arch * (0.0021 + 0.0035 * rng.random((n, 1)) ** 2)
        bow = arch * rng.uniform(-0.0027, 0.0027, (n, 1))
        bow += 0.00054 * arch * np.sin(_TAU * t + rng.uniform(-np.pi, np.pi, (n, 1)))
        path = point + up * height[..., None] + side * bow[..., None]
        width = rng.uniform(19.0e-6, 33.0e-6, (n, 1)) * (0.27 + 0.73 * arch**0.4)
        yield path.astype("f"), width.astype("f")


def _strays(batches, rng, density):
    """Lift fine, slightly forked strands away from the knot and outer comb."""
    t = np.linspace(0.0, 1.0, 16)[None, :]
    arch = np.sin(np.pi * t) ** 1.05
    for grid, kind, _ in batches:
        target = (18, 4, 0, 19, 12, 21, 3)[kind]
        # One strand or a loose handful shares a lock for part of its length.
        n = round(target * density)
        if not n:
            continue
        family = np.repeat(np.arange(n), rng.choice([1, 2, 3, 4], n, p=[0.36, 0.29, 0.23, 0.12]))
        m = len(family)

        def lock(low, high):
            return rng.uniform(low, high, (n, 1))[family]

        def strand(low, high):
            return rng.uniform(low, high, (m, 1))

        lane = lock(0.05, 0.95) * (len(grid) - 1) + strand(-0.077, 0.077)
        start = lock(0.059, 0.39) + strand(-0.031, 0.031)
        span = lock(0.26, 0.56) + strand(-0.044, 0.044)
        sample = _sample_grid(grid, lane[:, 0], (start + span * t) * (grid.shape[1] - 1))
        p, normal = sample[:, :, :3], _unit(sample[:, :, 3:])
        side = _unit(np.cross(np.gradient(p, axis=1), normal))
        # Leave two tucked ends unless the strand is a loose, tapered flyaway.
        free = strand(0.0, 1.0) < 0.19
        phase = lock(-np.pi, np.pi) + strand(-0.23, 0.23)
        bend = lock(0.57, 1.37) * _TAU * t + phase
        sway = lock(-0.0042, 0.0042) + lock(0.00054, 0.00154) * np.sin(bend)
        sway += strand(-0.00061, 0.00061) + strand(0.00012, 0.00045) * np.sin(2.35 * bend)
        sway = sway * arch + free * strand(-0.0037, 0.0037) * _ramp((t - 0.54) / 0.46)
        maximum = lock(0.003, 0.0063) + strand(-0.00043, 0.00051)
        lift = -0.00075 + arch * (maximum + 0.00064 * np.cos(bend))
        lift += free * strand(0.0021, 0.0048) * _ramp((t - 0.68) / 0.32)
        lines = p + side * sway[..., None] + normal * lift[..., None]
        radius = (
            strand(23.0e-6, 38.0e-6)
            * (0.54 + 0.46 * _ramp(t / 0.17))
            * (1 - 0.93 * _ramp((t - 0.68) / 0.32))
        )
        tangent = _unit(np.diff(lines, axis=1))
        keep = ((tangent[:, 1:] * tangent[:, :-1]).sum(-1) > 0.48).all(1)
        yield lines[keep].astype("f"), radius[keep].astype("f")


def _spline(knots, t):
    """Centrally parameterized sweep sampled at normalized arclength."""
    path = np.r_[0, np.cumsum(np.linalg.norm(np.diff(knots, axis=0), axis=1))]
    index, weight = _cubic(np.interp(t * path[-1], path, np.arange(len(path))), len(path))
    return np.einsum("ntic,nti->ntc", knots[index], weight)


def _forelock(batches, skin, rng, density):
    """Separate short sweeps attached to the curved forehead and temple margin."""
    cap = batches[0][0]
    temple = batches[1][0]
    edge = np.concatenate((cap[:, 0, :3], temple[1:17, 0, :3])).astype(float)
    distances = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(edge, axis=0), axis=1))]
    # Start different groups all along the actual off-centre arch. Avoid
    # converging on a common launch, silhouette or tuck point.
    groups = max(9, round(34 * density**0.55))
    family = np.repeat(np.arange(groups), rng.integers(3, 9, groups))
    m = len(family)

    def tuft(a, b):
        return rng.uniform(a, b, (groups, 1))[family]

    def hair(a, b):
        return rng.uniform(a, b, (m, 1))

    start = (np.arange(groups) + rng.uniform(0.05, 0.95, groups)) / groups
    station = 0.009 + 0.070 * start[family, None] + hair(-0.00145, 0.00145)
    reach = np.minimum(distances[-1] - 0.001 - station, tuft(0.032, 0.082) + hair(-0.005, 0.007))
    t = np.linspace(0.0, 1.0, 25)[None, :]
    phase = tuft(-np.pi, np.pi)
    loose = hair(0, 1) < 0.32
    along = station + reach * t
    # Continuous tangent frame around the fitted margin. The sink depth is
    # derived from skin even on the sloping temple rather than from a plane.
    center = _spline(edge, along / distances[-1])
    normal = _unit((center - [0.0, -0.050, 0.746]) / np.square([0.070, 0.092, 0.090]))
    inward = _unit(np.cross(normal, np.gradient(center, axis=1)))
    inward *= np.where(inward[:, 0, 2:3] < 0, -1.0, 1.0)[:, None]
    root = center[:, 0] + normal[:, 0] * 0.0017 + inward[:, 0] * hair(-0.00075, 0.00113)
    depth = _in_skin(root, normal[:, 0], skin)
    valid = np.isfinite(depth)
    root += normal[:, 0] * (np.where(valid, depth, 0.0)[:, None] - hair(0.00032, 0.00049))
    # Vary the amount and position of the sag in small irregular families.
    # A few finer tips separate, most turn back up into different lanes.
    arch = np.sin(np.pi * t) ** 1.18
    bend = tuft(0.77, 1.29) * _TAU * t + phase + hair(-0.31, 0.31)
    drift = tuft(-0.00371, 0.00246) + hair(-0.00103, 0.00103) + tuft(0.00072, 0.00189) * np.sin(bend)
    drift += hair(-0.00053, 0.00053) * np.sin(1.63 * bend)
    drift -= loose * hair(0.00155, 0.0042) * _ramp(t / 0.32)
    drift *= arch
    drift += np.where(loose, hair(-0.0026, 0.00125), tuft(0.0039, 0.0091) + hair(-0.001, 0.001)) * _ramp(
        (t - 0.61) / 0.39
    )
    loft = 0.00172 + arch * (
        tuft(0.00142, 0.0032) + hair(-0.00047, 0.00054) + 0.00036 * np.sin(1.37 * bend)
    )
    loft += np.where(loose, hair(0.00146, 0.0028), hair(0.0014, 0.0036)) * _ramp((t - 0.76) / 0.24)
    loft += 0.00089 * np.exp(-(((t - 0.087) / 0.096) ** 2))
    path = center + normal * loft[:, :, None] + inward * drift[:, :, None]
    path += (root - path[:, 0])[:, None] * (1 - _ramp(t / 0.158))[..., None]
    width = (
        hair(24.0e-6, 39.0e-6) * (0.43 + 0.57 * _ramp(t / 0.15)) * (1 - 0.963 * _ramp((t - 0.61) / 0.39))
    )
    pigment = (tuft(0.598, 0.78) + hair(-0.029, 0.029))[:, 0]
    tangent = _unit(np.diff(path, axis=1))
    valid &= ((tangent[:, 1:] * tangent[:, :-1]).sum(-1) > 0.38).all(1)
    return path[valid].astype("f"), width[valid].astype("f"), pigment[valid]


def _comb_long_side(grid, lanes, t):
    """Turn the long front lock back into the comb above the temple.

    The original crossing sheet turns nearly horizontal in the portrait.
    Resample this lock from the adjacent, already fitted cap. Split the
    high points along the gathering line and bury both ends of the lock.
    """
    d = np.r_[0, 0.006, 0.014, 0.027, 0.044, 0.065, 0.09, 0.119, np.linspace(0.15, 0.92, 20)]
    v = np.r_[0, 0.013, 0.027, 0.045, 0.069, 0.098, 0.136, np.linspace(0.174, 1, 23)]
    arch = np.sin(np.pi * t) ** 0.83
    x = 0.043 + 0.745 * np.sin(0.79 * np.pi * t) ** 1.14 + 0.012 * np.cos(11 * t) * arch
    x = x + (0.016 + 0.073 * arch) * lanes
    y = 0.024 + 0.743 * t**1.12 - (0.007 + 0.035 * arch) * lanes
    y += 0.015 * arch * np.sin(7 * t + lanes)
    across = np.interp(x, d, np.arange(len(d)))
    along = np.interp(y, v, np.arange(len(v)))
    guide = _sample_grid(grid, across.ravel(), along.reshape(-1, 1)).reshape(*x.shape, 6)
    guide[:, :, 3:] = _unit(guide[:, :, 3:])
    ridge = 1.0 + 0.42 * np.cos(5.1 * lanes + 10.0 * t) + 0.27 * np.sin(13.0 * t - 3.7 * lanes)
    lift = -0.00112 + arch * (0.00133 + 0.00148 * ridge * (1.0 - 0.6 * lanes**2))
    guide[:, :, :3] += lift[..., None] * guide[:, :, 3:]
    return guide


def _parting(batches, skin, rng, density):
    """Independent, scalp-planted roots along the irregular sides of the part.

    Use arclength on the common cap seam. Shoot each follicle into the real
    skin in the head's bind pose, then pick up a curving lane on its own bank.
    """
    t = np.linspace(0.0, 1.0, 16)[None, :]
    for side, index in ((-1, 0), (1, 3)):
        grid = batches[index][0]
        seam = grid[0, :14, :3].astype(float)
        arc = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(seam, axis=0), axis=1))]
        groups = max(7, round(54 * density**0.76))
        family = np.repeat(np.arange(groups), rng.integers(4, 9, groups))
        n = len(family)

        def bundle(a, b):
            return rng.uniform(a, b, (groups, 1))[family]

        def strand(a, b):
            return rng.uniform(a, b, (n, 1))

        dist = 0.0009 + (np.arange(groups) + rng.uniform(0.11, 0.89, groups)) * (arc[-1] - 0.0013) / groups
        s = np.clip(dist[family, None] + strand(-0.00074, 0.00074), 0.00055, arc[-1] - 0.00026)
        start = np.interp(s, arc, np.arange(len(arc)))
        p = _sample_grid(grid, np.zeros(n), start)[:, 0, :3].astype(float)
        normal = _unit((p - [0.0, -0.050, 0.746]) / np.square([0.070, 0.092, 0.090]))
        tangent = np.gradient(seam, axis=0)[start[:, 0].astype("i")]
        across = _unit(np.cross(normal, tangent))
        across *= np.where(across[:, 0:1] > 0, 1.0, -1.0)
        # A wandering centre, two unequal lips, and a handful of hairs
        # crossing the part. Local heading follows the skull, not screen X.
        wave = 0.00041 * np.sin(288 * s) + 0.00019 * np.cos(729 * s + 0.81)
        width = bundle(0.00074, 0.00173) + strand(-0.00028, 0.00045)
        width += (0.00053 if side < 0 else 0.00008) * np.exp(-(((s - 0.012) / 0.009) ** 2))
        crossover = strand(0.0, 1.0) < 0.053
        root = p + normal * 0.0016 + across * (wave + side * np.where(crossover, -0.36 * width, width))
        shift = _in_skin(root, normal, skin)
        good = np.isfinite(shift)
        root += normal * (np.where(good, shift, 0.0)[:, None] - strand(0.00022, 0.00039))

        # Sample on curved guide coordinates, so the shafts can unroll up
        # both sides without cutting through the diagonal ridge at its base.
        span = bundle(5.5, 11.0) + strand(-0.87, 0.87)
        lane = bundle(3.6, 7.9) + strand(-0.42, 0.42)
        phase = bundle(-np.pi, np.pi) + strand(-0.39, 0.39)
        arch = np.sin(np.pi * t)
        bank = 1.88 if side < 0 else 1.34
        x = bank + (lane - bank) * (1.0 - (1.0 - t) ** 2.26) + 0.37 * arch * np.sin(6.0 * t + phase)
        y = start + span * t + 0.18 * arch * np.sin(8.0 * t + phase)
        guide = _sample_grid(grid, x.ravel(), y.reshape(-1, 1)).reshape(n, len(t[0]), 6)
        path = guide[:, :, :3].astype(float)
        up = _unit(guide[:, :, 3:])
        # Near the part the fitted sheet normal points into the seam.
        # Use the local scalp normal as the strand leaves its follicle.
        turn = _ramp((t - 0.12) / 0.33)[..., None]
        up = _unit(up * turn + normal[:, None] * (1.0 - turn))
        lift = 0.00113 + arch * (bundle(0.00013, 0.00127) + strand(-0.00039, 0.00042))
        lift += 0.00028 * arch * np.sin(11 * t + phase) - 0.00268 * _ramp((t - 0.65) / 0.35)
        path += up * lift[..., None]
        path += (root - path[:, 0])[:, None] * (1.0 - _ramp(t / 0.211))[..., None]
        tangent = _unit(np.diff(path, axis=1))
        good &= ((tangent[:, 1:] * tangent[:, :-1]).sum(-1) > 0.41).all(1)
        radius = (
            strand(23.0e-6, 39.0e-6)
            * (0.34 + 0.66 * _ramp(t / 0.21))
            * (1.0 - 0.952 * _ramp((t - 0.67) / 0.33))
        )
        pigment = (bundle(0.594, 0.747) + strand(-0.037, 0.051))[:, 0]
        yield path[good].astype("f"), radius[good].astype("f"), pigment[good]


def _closing_hairs(batches, rng, density):
    """A few arched strands tuck into the opposite bank high on the crown."""
    t = np.linspace(0.0, 1.0, 21)[None, :]
    groups = max(3, round(21 * density**0.58))
    family = np.repeat(np.arange(groups), rng.integers(4, 10, groups))
    n = len(family)

    def lock(a, b):
        return rng.uniform(a, b, (groups, 1))[family]

    def hair(a, b):
        return rng.uniform(a, b, (n, 1))

    # Follow the uneven part uphill. Cross at slightly different places.
    start = lock(4.9, 9.4) + hair(-0.33, 0.31)
    span = lock(7.3, 11.0) + hair(-0.19, 0.24)
    y = start + t * span

    def bank(i, a, b):
        lane = lock(a, b) + hair(-0.31, 0.31)
        return _sample_grid(batches[i][0], lane[:, 0], y)[:, :, :3].astype(float)

    a, b = bank(0, 2.43, 4.16), bank(3, 2.75, 4.59)
    phase = lock(-3.14, 3.14) + hair(-0.36, 0.36)
    cross = _ramp((t - lock(0.03, 0.27)) / lock(0.52, 0.84)) + 0.046 * np.sin(9.0 * t + phase)
    cross = np.where(lock(0.0, 1.0) < 0.27, 1.0 - cross, cross)
    p = a + (b - a) * cross[..., None]
    up = _unit((p - [0.0, -0.05, 0.746]) / np.square([0.07, 0.092, 0.09]))
    arch = np.sin(np.pi * t)
    rise = -0.00111 + (lock(0.00245, 0.00514) + hair(-0.00044, 0.00047)) * arch
    p += up * (rise + 0.00046 * np.sin(11.0 * t + phase) * arch)[:, :, None]
    p[:, :, 0] += arch * (0.00087 * np.sin(6.0 * t + phase) + hair(-0.00055, 0.00062))
    radius = (
        hair(23.0e-6, 37.0e-6) * (0.51 + 0.49 * _ramp(t / 0.12)) * (1.0 - 0.953 * _ramp((t - 0.67) / 0.33))
    )
    pigment = (lock(0.585, 0.769) + hair(-0.047, 0.041))[:, 0]
    tangent = _unit(np.diff(p, axis=1))
    good = ((tangent[:, 1:] * tangent[:, :-1]).sum(-1) > 0.5).all(1)
    return p[good].astype("f"), radius[good].astype("f"), pigment[good]


def _grain(x, rng, width):
    """A nonperiodic, smoothly varying field across one layered section."""
    stops = max(5, round(width) + 1)
    knots = np.cumsum(rng.uniform(0.48, 1.57, stops))
    knots = (knots - knots[0]) / (knots[-1] - knots[0])
    at, weight = _cubic(np.interp(x, knots, np.arange(stops)), stops)
    return (rng.uniform(-1.0, 1.0, stops)[at] * weight).sum(-1)


def _layer(grid, kind, width, n, state, parted, shaded):
    """Dense, uninterrupted coverage underneath less regular raised families."""
    rng = np.random.default_rng(state)
    path, radius = _bundle(grid, kind, width, n, rng, parted)
    if not shaded:
        return path, radius, None
    t = np.linspace(0.0, 1.0, path.shape[1])[None]
    x = (np.arange(n) + rng.random(n))[:, None] / n
    span = float(np.sum(width))

    def field(pitch):
        return _grain(x, rng, span / pitch)

    def strand(a, b):
        return rng.uniform(a, b, (n, 1))

    # Different growth phases break up the ends of the two temple curls.
    # Keep the thinner bundle forward of the upper ear and in its original
    # envelope at the cheek, where clearance is much smaller.
    if kind == 2:
        direction = np.sign(grid[2, 5, 0])
        a = strand(-0.00034, 0.00038)
        b = strand(-0.00023, 0.00043)
        wave = np.sin(t * 8.3 + field(0.00086) * 3.8 + strand(-0.75, 0.72))
        taper = _ramp((t - 0.39) / 0.43)
        path[:, :, 0] += direction * (a + 0.00049 * wave) * taper
        path[:, :, 1] -= (0.00041 + 0.00025 * np.sin(t * 11.0 + x * 5.0)) * _ramp(t / 0.16)
        path[:, :, 1] -= (b + 0.00057 * wave) * taper
        return path, radius, (0.705 + 0.066 * field(0.00074) + strand(-0.054, 0.048))[:, 0]

    bun = kind in (3, 4, 5)
    envelope = _ramp(t / 0.19) * (1.0 - _ramp((t - 0.74) / 0.26))
    if kind == 0:
        envelope *= _ramp((t - 0.063) / 0.127)
    tangent = _unit(np.gradient(path, axis=1))
    origin = [-0.0051, -0.0105, 0.854] if bun else [0.0, -0.050, 0.746]
    side = _unit(np.cross(tangent, path - origin))
    up = _unit(np.cross(side, tangent))

    # The coherent motion of neighbouring locks has a physical spacing.
    # Keep a denser layer close to the source surface so the outer fibres
    # can drift by more than a bundle width without opening comb grooves.
    raised = strand(0.0, 1.0) < (0.37 if kind in (0, 3) else 0.63)
    scale = np.where(raised, strand(0.72, 1.25), strand(0.08, 0.34))
    phase = 3.35 * field(0.0083) + 1.55 * field(0.0021)
    wave = 6.7 * t + phase + 1.7 * field(0.0057) * t
    broad, mid, fine = field(0.0101), field(0.0043), field(0.00149)
    twist = (0.84 * broad + 0.34 * mid) * np.cos(wave) + (0.41 * mid + 0.25 * fine) * np.sin(1.9 * wave)
    size = min(1.0, span / 0.009)
    across = (0.00231 if bun else 0.00136) * size * scale * twist
    across += 0.00029 * strand(-1.0, 1.0) + 0.00019 * np.sin(16 * t + strand(-3.0, 3.0))
    lift = (0.00146 if bun else 0.00088) * scale * (0.60 + 0.61 * np.sin(wave) + 0.28 * mid)
    if bun:
        # Extra turns over one shoulder of the knot. Uneven slack across
        # neighbouring layers survives foreshortening at the top of the bun.
        p = path * 1000.0
        lobe = np.exp(-(((p[:, :, 0] + 24.0) / 18.0) ** 2) - ((p[:, :, 2] - 879.0) / 25.0) ** 2)
        lobe += 0.66 * np.exp(-(((p[:, :, 0] - 20.0) / 12.0) ** 2) - ((p[:, :, 2] - 878.0) / 18.0) ** 2)
        lift += scale * (0.00385 * lobe + 0.00177 * broad)
        if kind == 5:
            lift -= 0.00162 + 0.00079 * mid
            across += 0.0024 * mid * np.sin(4.7 * t + phase)
    if parted or kind == 5 or (kind == 1 and grid[2, 0, 2] > 0.762):
        # Split the directional sheen on the outer comb. The compact
        # foundation layer keeps the gaps narrower than the raised waves.
        phase2 = 13.7 * t + 1.83 * phase + 2.4 * fine + strand(-0.57, 0.57)
        across += scale * (0.00133 * np.sin(phase2) + 0.00072 * mid * np.cos(wave))
        lift += scale * (0.00116 * np.cos(phase2) + 0.00084 * broad)
    if kind == 6:
        lift -= 0.00057
        across += 0.00242 * broad * np.sin(3.9 * t + phase)
    # Occasional finer crossings interrupt the broad specular rolls.
    # Both fitted ends and the loose temple curls remain untouched.
    if parted or bun or kind == 1:
        phase3 = 19.3 * t + 1.71 * phase + 2.92 * fine + strand(-2.4, 2.4)
        loose = raised * (strand(0.0, 1.0) < 0.18)
        across += scale * (0.00064 + 0.00137 * loose) * np.sin(phase3)
        lift += scale * (0.00046 * np.cos(phase3) + loose * strand(0.00042, 0.00214))
        radius *= np.where(loose, 0.74, 1.0)
    moved = path + envelope[:, :, None] * (side * across[:, :, None] + up * lift[:, :, None])
    steps = np.diff(moved, axis=1)
    good = ((steps[:, 1:] * steps[:, :-1]).sum(-1) > 0.0).all(1)
    path[good] = moved[good]
    shade = (0.697 if bun else 0.722) + 0.043 * field(0.0091) + 0.036 * field(0.0022)
    shade += strand(-0.046, 0.052) - 0.042 * raised
    if parted:
        shade -= 0.047 * (1.0 - _ramp((x - 0.017) / 0.103))
    return path, radius, np.clip(shade[:, 0], 0.54, 0.851)


def _loose_turns(batches, rng, density):
    """Tuck both ends of a few irregular, spreading turns back into the knot."""
    t = np.linspace(0.0, 1.0, 23)[None, :]
    for index, a, b, c, spread, lift, twist in (
        (48, 0.14, 0.76, 0.46, 0.094, 0.0098, -0.32),
        (49, 0.21, 0.81, 0.31, 0.061, 0.0115, 0.26),
        (49, 0.25, 0.78, 0.72, 0.073, 0.0076, -0.24),
        (55, 0.18, 0.86, 0.27, 0.104, 0.0084, 0.16),
        (57, 0.18, 0.93, 0.57, 0.085, 0.0087, -0.13),
        (59, 0.046, 0.84, 0.315, 0.194, 0.0037, 0.24),
        (59, 0.176, 0.94, 0.565, 0.206, 0.0034, -0.37),
    ):
        grid = batches[index][0]
        groups = max(3, round(13 * density**0.62))
        family = np.repeat(np.arange(groups), rng.integers(4, 9, groups))
        n = len(family)

        def bundle(lo, hi):
            return rng.uniform(lo, hi, (groups, 1))[family]

        def strand(lo, hi):
            return rng.uniform(lo, hi, (n, 1))

        angle = rng.uniform(-np.pi, np.pi) + bundle(-0.36, 0.36)
        arch = np.sin(np.pi * t)
        u = (family[:, None] + strand(0.1, 0.9)) / groups * 2.0 - 1.0
        width = spread * u * (0.56 + 0.44 * arch)
        x = c + width + twist * (t - 0.44) + 0.031 * np.sin(8.3 * t + angle)
        start = a + bundle(-0.024, 0.022)
        stop = b + bundle(-0.039, 0.017)
        y = start + (stop - start) * t + strand(-0.007, 0.007)
        guide = _sample_grid(
            grid, x.ravel() * (len(grid) - 1), y.reshape(-1, 1) * (grid.shape[1] - 1)
        ).reshape(n, len(t[0]), 6)
        normal = _unit(guide[:, :, 3:])
        path = guide[:, :, :3].astype(float)
        side = _unit(np.cross(np.gradient(path, axis=1), normal))
        rise = lift * (0.73 + 0.21 * np.sin(5.4 * t + angle) + bundle(-0.14, 0.19))
        height = -0.0014 + rise * arch**0.99 + strand(-0.00051, 0.00059)
        if index == 59:
            height -= 0.00142 * arch
            height += 0.00084 * np.sin(8.1 * t + 2.2 * angle) * arch
        height += 0.00024 * np.sin(13 * t + strand(-3.0, 3.0)) * arch
        drift = 0.00297 * np.sin(6.0 * t + angle + 0.63 * u) + bundle(-0.0011, 0.0013)
        drift += strand(-0.00081, 0.00078) + 0.00052 * np.sin(12.0 * t + strand(-3.0, 3.0))
        path += normal * height[:, :, None] + side * (drift * arch)[:, :, None]
        tangent = _unit(np.diff(path, axis=1))
        good = ((tangent[:, 1:] * tangent[:, :-1]).sum(-1) > 0.59).all(1)
        radius = (
            strand(26.0e-6, 43.0e-6)
            * (0.53 + 0.47 * _ramp(t / 0.16))
            * (1.0 - 0.956 * _ramp((t - 0.69) / 0.31))
        )
        if index == 59:
            radius *= 0.74
        pigment = (bundle(0.605, 0.779) + strand(-0.052, 0.041))[:, 0]
        yield path[good].astype("f"), radius[good].astype("f"), pigment[good]


def _wispy_edges(batches, rng, density):
    """Small, partially separated locks on the swept crown and the coiled bun.

    Most fibres return to the body. A minority end in a full, tapered curl
    outside the silhouette. Shared paths preserve a sub-millimetre highlight
    through the depth of field of the studio camera.
    """
    t = np.linspace(0.0, 1.0, 19)[None, :]
    arch = np.sin(np.pi * t) ** 1.15
    for grid, kind, _ in batches:
        target = (6, 1.8, 0, 6, 4, 7, 3)[kind]
        groups = round(target * density**0.63)
        if groups == 0:
            continue
        family = np.repeat(np.arange(groups), rng.integers(5, 15, groups))
        n = len(family)

        def tuft(low, high):
            return rng.uniform(low, high, (groups, 1))[family]

        def hair(low, high):
            return rng.uniform(low, high, (n, 1))

        lane = (tuft(0.07, 0.93) + hair(-0.016, 0.016)) * (len(grid) - 1)
        start = tuft(0.064, 0.32) + hair(-0.019, 0.019)
        span = tuft(0.35, 0.593) + hair(-0.046, 0.046)
        guide = _sample_grid(grid, lane[:, 0], (start + span * t) * (grid.shape[1] - 1))
        path = guide[:, :, :3].astype(float)
        normal = _unit(guide[:, :, 3:])
        side = _unit(np.cross(np.gradient(path, axis=1), normal))
        phase = tuft(-np.pi, np.pi) + hair(-0.13, 0.13)
        curve = _TAU * t * tuft(0.54, 1.38) + phase
        loose = hair(0, 1) < 0.21
        drift = tuft(-0.0041, 0.0041) + tuft(0.001, 0.0025) * np.sin(curve)
        drift += hair(-0.00054, 0.00054) + hair(0.00011, 0.00044) * np.sin(curve * 2.17)
        loft = tuft(0.0027, 0.0065) + hair(-0.00047, 0.00062)
        if kind == 5:
            loft *= 0.61
        lift = -0.0007 + arch * (loft + 0.00057 * np.cos(curve))
        # These fine outward sweeps are shaped like an S. A few draw away
        # from the gathering point at an angle before tapering to a tip.
        escape = loose * _ramp((t - 0.42) / 0.58)
        drift = drift * arch + escape * hair(-0.0046, 0.0046)
        lift += escape * hair(0.0028, 0.0057)
        path += side * drift[:, :, None] + normal * lift[:, :, None]
        width = (
            hair(31.0e-6, 47.0e-6) * (0.4 + 0.6 * _ramp(t / 0.15)) * (1 - 0.95 * _ramp((t - 0.69) / 0.31))
        )
        pigment = (tuft(0.54, 0.826) + hair(-0.023, 0.023))[:, 0]
        tangent = _unit(np.diff(path, axis=1))
        keep = ((tangent[:, 1:] * tangent[:, :-1]).sum(-1) > 0.43).all(1)
        yield path[keep].astype("f"), width[keep].astype("f"), pigment[keep]


# Each triple gives (lane, longitudinal guide station, lift in mm). The first
# knot on either frontal bank touches the scalp. The other paths describe
# strands of the knot which emerge from and re-enter the gathered hair.
_TURNS = {
    0: (
        ((0, 1, 1.7), (4, 2, 4.7), (8, 3, 6.4), (14, 4, 5.1), (21, 8, -1.7)),
        ((0, 3, 1.1), (5, 4, 5.8), (9, 6, 7.2), (16, 7, 3.8), (23, 13, -1.7)),
        ((0, 7, 0.7), (4, 8, 6.5), (10, 8, 5.7), (14, 11, 6.7), (17, 16, -1.9)),
        ((0, 9, 0.6), (3, 10, 5.2), (6, 13, 7.4), (12, 14, 3.6), (15, 19, -2.1)),
        ((0, 12, 0.5), (4, 13, 7.2), (8, 16, 6.6), (15, 17, 3.6), (19, 21, -2.2)),
        ((5, 0, 1.6), (7, 2, 3.7), (13, 3, 6.2), (19, 5, 4.9), (25, 11, -2.2)),
        ((9, 0, 1.6), (10, 3, 5.3), (11, 7, 6.9), (15, 11, 5.6), (17, 17, -2.3)),
        ((14, 0, 1.6), (16, 2, 5.9), (16, 5, 5.0), (19, 9, 6.1), (25, 15, -2.0)),
        ((20, 0, 1.6), (23, 3, 4.6), (25, 8, 6.2), (24, 12, 4.8), (21, 17, -1.8)),
        ((25, 0, 1.6), (26, 3, 5.3), (23, 7, 6.8), (20, 13, 3.9), (22, 18, -1.7)),
    ),
    3: (
        ((0, 2, 1.4), (3, 3, 4.6), (6, 6, 6.8), (9, 10, 4.6), (8, 15, -2.0)),
        ((0, 5, 1.1), (3, 6, 5.6), (7, 8, 5.9), (11, 13, 6.7), (12, 18, -1.9)),
        ((0, 8, 0.7), (4, 10, 6.3), (6, 14, 6.5), (9, 17, 4.3), (11, 21, -1.7)),
        ((0, 11, 0.6), (3, 13, 5.6), (6, 16, 7.3), (10, 19, 3.3), (14, 22, -1.6)),
        ((6, 0, 1.6), (8, 3, 5.5), (8, 8, 7.4), (7, 12, 4.0), (9, 18, -2.1)),
        ((10, 0, 1.6), (12, 3, 5.0), (11, 7, 6.5), (13, 11, 5.5), (12, 16, -1.7)),
        ((15, 0, 1.6), (16, 3, 5.6), (15, 8, 7.4), (16, 12, 4.3), (17, 17, -1.9)),
    ),
    49: (
        ((9, 3, -2), (7, 6, 4.8), (8, 9, 7.6), (10, 11, 5.4), (13, 14, -2)),
        ((3, 3, -2), (4, 7, 6.2), (4, 10, 7.9), (6, 13, 5.9), (7, 15, -2)),
    ),
    57: (
        ((2, 6, -2), (2, 10, 5.8), (1, 13, 7.7), (3, 17, 6.6), (4, 21, -2)),
        ((3, 5, -2), (4, 9, 6.1), (4, 12, 8.2), (2, 15, 5.6), (2, 19, -2)),
        ((2, 9, -2), (3, 12, 7.7), (4, 16, 8.2), (4, 18, 4.1), (6, 21, -2)),
    ),
    58: (
        ((2, 4, -2), (3, 8, 7.3), (4, 11, 8.4), (2, 15, 5.8), (2, 18, -2)),
        ((5, 5, -2), (5, 8, 6.9), (4, 12, 9.1), (5, 15, 5.7), (6, 18, -2)),
    ),
    59: (
        ((3, 7, -2), (2, 11, 2.5), (1, 14, 4.4), (3, 18, 3.3), (4, 24, -2)),
        ((5, 9, -2), (5, 13, 3.4), (4, 16, 4.7), (2, 21, 3.5), (3, 26, -2)),
        ((3, 11, -2), (3, 15, 3.1), (4, 19, 5.3), (5, 22, 2.8), (4, 26, -2)),
    ),
}


def _brushed_turns(batches):
    """Mara's smaller crests follow the brush up from both temples."""
    turns = {}
    for index, count in ((0, 15), (1, 7), (3, 15), (4, 7)):
        paths = []
        grid = batches[index][0]
        lip = index in (0, 3)
        # Sparse overlaid turns emerge from different rows of the central
        # lip. Keep the opening narrow as the banks pass over one another.
        if lip:
            paths.extend([
                ((0, 1, 1.7), (4, 3, 3.2), (6, 6, 3.8), (8, 11, 2.3), (7, 17, -1.4)),
                ((0, 4, 1.1), (4, 6, 3.4), (8, 9, 3.9), (6, 15, 2.5), (9, 20, -1.9)),
                ((0, 8, 1.0), (5, 9, 3.5), (7, 13, 4.1), (9, 17, 2.4), (10, 23, -1.8)),
            ])
        for i, start in enumerate(np.linspace(5 if lip else 1, len(grid) - 2, count)):
            phase = 1.47 * index + 2.39 * i
            bend = 1.55 * np.sin(phase + np.array([0, 1.1, 2.7, 4.8, 6.9]))
            lane = np.clip(start + bend, 0, len(grid) - 1)
            station = np.array([0, 3, 8, 14, 21]) * (0.94 + 0.13 * np.sin(phase))
            lift = [1.6, 2.5, 3.6 + 0.81 * np.cos(phase), 2.4, -1.9]
            paths.append(np.column_stack((lane, station, lift)))
        turns[index] = paths
    return turns


def _interlace(batches, skin, rng, density, turns=_TURNS, *, radial=False):
    """Fine split locks with independently twisting fibres and staggered crests."""
    t = np.linspace(0.0, 1.0, 25)[None, :]
    arch = np.sin(np.pi * t)
    scale = np.sqrt(min(1.8, density / 0.45))
    for index, paths in turns.items():
        grid = batches[index][0]
        front = index < 6
        center = [0, -0.050, 0.746] if front else [-0.0051, -0.0105, 0.854]
        axis = np.square([0.070, 0.092, 0.090] if front else [0.043, 0.043, 0.034])

        for controls in paths:
            groups = max(2, round(rng.uniform(4.8, 8.4) * scale))
            counts = np.maximum(3, np.rint(rng.uniform(8, 18, groups) * scale).astype("i"))
            family = np.repeat(np.arange(groups), counts)
            n = len(family)

            def lock(a, b):
                return rng.uniform(a, b, (groups, 1))[family]

            def hair(a, b):
                return rng.uniform(a, b, (n, 1))

            # Resample the fitted guide by physical distance. The volume
            # normal stays continuous across the steep banks of the part.
            lane, station, mm = np.array(controls).T
            knots = _sample_grid(grid, lane, station[:, None])[:, 0, :3].astype(float)
            knots += _unit((knots - center) / axis) * (mm[:, None] * 0.001)
            slide = lock(-0.044, 0.046) + hair(-0.009, 0.009)
            p = _spline(knots, t + arch * slide)
            tangent = _unit(np.gradient(p, axis=1))
            axis_n = _unit((p - center) / axis)
            across = _unit(np.cross(tangent, axis_n))
            normal = _unit(np.cross(across, tangent))

            # Split the hair among several neighbouring crests. Each group
            # rolls around its own centreline, exposing individual crossings.
            phase = lock(-np.pi, np.pi)
            wave = lock(6.4, 13.1) * t + phase
            curl = hair(12.0, 24.0) * t + hair(-np.pi, np.pi)
            fraction = (np.arange(n) - np.repeat(np.cumsum(counts) - counts, counts))[:, None]
            edge = fraction / (counts[family, None] - 1)
            width = lock(0.00057, 0.00165) * (edge - 0.5)
            drift = lock(-0.0031, 0.0031) + lock(0.0007, 0.0023) * np.sin(wave)
            drift += width * np.sin(0.72 * wave) + hair(-0.00025, 0.00025) + 0.00019 * np.sin(curl)
            height = lock(-0.00145, 0.00159) + lock(0.00077, 0.00223) * np.cos(wave)
            height += width * np.cos(0.72 * wave) + hair(-0.00027, 0.00027) + 0.00014 * np.cos(curl)
            height += (edge == 0) * hair(0.00084, 0.00275)
            spread = arch**0.68
            # Split a few growing locks into two or three bends sharing
            # the same anchored roots. Avoid a common tangent along the rim.
            fork = np.floor(3.0 * edge + 0.16 * np.sin(phase))
            roll = wave + 1.78 * fork + 0.72 * np.sin(curl)
            loose = (edge < 0.16) | (edge > 0.89)
            split = _ramp((t - 0.09) / 0.23) * (1.0 - _ramp((t - 0.66) / 0.28))
            drift += split * (0.00089 * np.sin(roll) + 0.00032 * np.cos(curl))
            height += split * (0.00083 * np.cos(roll) + 0.00123 * loose * np.sin(curl * 0.64))
            p += across * (drift * (0.39 + 0.61 * spread))[..., None]
            p += normal * (height * (0.11 + 0.89 * spread))[..., None]
            valid = np.ones(n, dtype=bool)
            if front:
                # Start on the real animated scalp. Offset the roots both
                # along and across the part so they never share a launch.
                up = axis_n[:, 0]
                root = knots[0] + across[:, 0] * (0.69 * drift[:, 0:1] + hair(-0.00058, 0.00058))
                root += np.cross(up, across[:, 0]) * (lock(-0.00143, 0.00171) + hair(-0.00055, 0.00055))
                if radial:
                    # Near the ear a lateral shift can cross the helix or
                    # a triangle boundary. Use each new root's own ray.
                    up = _unit((root - center) / axis)
                depth = _in_skin(root, up, skin)
                valid = np.isfinite(depth)
                root += up * (np.where(valid, depth, 0.0)[:, None] - hair(0.00021, 0.00045))
                p += (root - p[:, 0])[:, None] * (1 - _ramp(t / 0.23))[..., None]
            tangent = _unit(np.diff(p, axis=1))
            valid &= ((tangent[:, 1:] * tangent[:, :-1]).sum(-1) > 0.58).all(1)
            radius = hair(30e-6, 47e-6) * lock(0.91, 1.1) * (1.0 - 0.18 * loose)
            taper = (0.41 + 0.59 * _ramp(t / 0.13)) * (1 - 0.955 * _ramp((t - 0.69) / 0.31))
            tone = np.where(lock(0, 1) < 0.18, lock(0.452, 0.583), lock(0.624, 0.797))
            tone += hair(-0.058, 0.052)
            yield p[valid].astype("f"), (radius * taper)[valid].astype("f"), tone[valid, 0]


def _hairline_turns(batches, skin, rng, density, *, brushed=False):
    """Small groups curl across the forehead and turn back into different roots."""
    t = np.linspace(0.0, 1.0, 15)[None, :]
    arch = np.sin(np.pi * t)
    panels = ((0, 27, 23), (3, 27, 23)) if brushed else ((0, 27, 23), (3, 17, 14))
    for index, stop, count in panels:
        edge = batches[index][0][: stop + 1, 0, :3].astype(float)
        arc = np.linalg.norm(np.diff(edge, axis=0), axis=1).sum()
        groups = max(3, round(count * (density / 0.45) ** 0.68))
        family = np.repeat(np.arange(groups), rng.integers(6, 15, groups))
        n = len(family)

        def lock(a, b):
            return rng.uniform(a, b, (groups, 1))[family]

        def hair(a, b):
            return rng.uniform(a, b, (n, 1))

        # Some waves turn back against the comb. Keep the whole trajectory
        # on the curved scalp, including the shorter hair at the temples.
        at = (np.arange(groups) + rng.uniform(0.12, 0.88, groups)) / groups
        start = 0.0027 + at[family, None] * (arc - 0.0074) + hair(-0.00085, 0.00085)
        back = (start > arc - 0.020) | ((start > 0.022) & (lock(0, 1) < 0.18))
        reach = (lock(0.0105, 0.019) + hair(-0.0013, 0.0013)) * np.where(back, -1, 1)
        reach = np.clip(reach, 0.0003 - start, arc - 0.0003 - start)
        row = _spline(edge, (start + reach * t) / arc)
        up = _unit((row - [0, -0.05, 0.746]) / np.square([0.07, 0.092, 0.09]))
        inward = _unit(np.cross(np.gradient(row, axis=1), up))
        inward *= np.where(inward[:, 0, 2:3] < 0, -1.0, 1.0)[:, None]
        fringe = lock(0.00093, 0.00317) + hair(-0.00046, 0.00046)
        scallop = lock(0.00073, 0.00247) + hair(-0.0005, 0.00046)
        turn = lock(0.0046, 0.0108) * _ramp((t - lock(0.06, 0.41)) / 0.69)
        phase = lock(-1.73, 1.7) + hair(-0.43, 0.43)
        wave = (0.00039 * np.sin(8.4 * t + phase) - scallop) * arch
        point = row + inward * (turn - fringe + wave)[..., None] + up * 0.0016

        # Find the nearby surface even where a temple curves away from us.
        depth = _in_skin(point.reshape(-1, 3), up.reshape(-1, 3), skin).reshape(n, -1)
        good = np.isfinite(depth).all(1)
        lift = 0.00054 + lock(0.00068, 0.00227) * arch + hair(-0.00019, 0.00025)
        lift += hair(0.00063, 0.0026) * _ramp((t - 0.52) / 0.48)
        lift[:, 0] = -hair(0.00022, 0.00039)[:, 0]
        p = point + up * (np.where(np.isfinite(depth), depth, 0.0) + lift)[..., None]
        tangent = _unit(np.diff(p, axis=1))
        good &= ((tangent[:, :-1] * tangent[:, 1:]).sum(-1) > 0.53).all(1)
        radius = hair(22e-6, 36e-6) * (0.33 + 0.67 * _ramp(t / 0.19))
        radius = radius * (1.0 - 0.96 * _ramp((t - 0.57) / 0.43))
        tone = (lock(0.547, 0.761) + hair(-0.042, 0.034))[:, 0]
        yield p[good].astype("f"), radius[good].astype("f"), tone[good]


def _skin_triangles(rig):
    face = rig.source.actors["face"]
    detail = getattr(rig, "face_subdivision", None)
    slot = next(i for i, p in enumerate(face.parts) if p.name == "Face")
    if detail is None:
        triangles = face.vertices[face.parts[slot].faces]
    else:
        triangles = detail.evaluate(face.vertices)[detail.faces[detail.slots == slot]]
    triangles = triangles[:, :, [0, 2, 1]] * [1.0, -1.0, 1.0]
    return triangles[triangles[:, :, 2].max(1) > 0.658]


def _root_coverage(actor, *, closed=False):
    # V starts at the roots. Keep the coil, the long temple curls and all
    # interior coverage untouched. Interpolation takes place in bind space.
    x, z, y = actor.vertices.T
    v = actor.uvs[:, 1]
    jitter = 0.0024 * np.sin(541 * x + 462 * y) + 0.0033 * np.sin(139 * x - 144 * y)
    fringe = 0.0049 * np.sin(199 * x + 253 * y + 0.72) + 0.0031 * np.cos(744 * x + 417 * y)
    edge = _ramp((v - 0.022 + 2.13 * jitter + fringe) / 0.073)
    coverage = (1 - 0.95 * (1 - edge) * (1 - _ramp((z - 0.809) / 0.012))).astype("f")
    # Preserve the interior foundation and coil. Feather the raised lock
    # sheets so they no longer create broad, solid lobes above the individual fibres.
    faces = next(p.faces for p in actor.parts if p.name == "HairSections")
    first = 4 * (27 + 24 + 16) * 29
    curls = first + 38 * 2 * 4 * 17
    folded = curls + 2 * 2 * 4 * 26 + 4 * 2 * 16 * 20
    end = folded + 9 * 2 * 6 * 26 + 2 * 7 * 30
    if end + 2 * 2 * 6 * 28 != len(faces):
        raise ValueError("Expected the Mira HairSections topology")
    # The two 28x30 rows meet along the off-centre part. Fade only the
    # inner lip for the first few centimetres, exposing the actual scalp.
    parted = () if closed else (0, first // 2)
    for offset in parted:
        row = np.unique(faces[offset : offset + 2 * 27 * 29])
        u = actor.uvs[row, 0]
        aperture = 0.089 + 0.016 * np.sin(32 * v[row] + 0.34) + 0.011 * np.cos(96 * v[row])
        seam = (1 - _ramp((u - 0.024) / (aperture - 0.024))) * (1 - _ramp((v[row] - 0.18) / 0.17))
        coverage[row] *= 1 - 0.99 * seam
    coverage[np.unique(faces[first:curls])] *= 0.092
    # Keep the thin sidelight curls in front of the ears, but fade the
    # opaque ribbons toward their loose ends. The individual fibres remain.
    tips = np.unique(faces[curls : curls + 2 * 2 * 4 * 26])
    coverage[tips] *= 0.42 - 0.39 * _ramp((v[tips] - 0.25) / 0.55)
    coverage[np.unique(faces[folded:end])] *= 0.061
    coverage[np.unique(faces[end : end + 2 * 6 * 28])] *= 0.021
    # The original right swept sheet would sit outside the re-combed strands.
    # Its 7 x 29 patch is the last one authored in HairSections.
    last = np.unique(faces[-2 * 6 * 28 :])
    if len(last) != 7 * 29 or np.intersect1d(last, faces[: -2 * 6 * 28]).size:
        raise ValueError("Expected the separate Mira right leading lock")
    if np.max(x[last]) > 0.071:
        coverage[last] = 0
    elif closed:
        # The right lock no longer crosses the seam. Feather its sheet
        # like the matching left lock so it cannot paint a solid wedge.
        coverage[last] *= 0.021
    return coverage


def _feather(rig, *, closed=False):
    """Fade the dark sheet only at emergence. Real strands still cast shadows."""
    hair = rig.source.actors["hair"]
    mesh = rig.objects["hair"].data
    if len(mesh.vertices) != len(hair.vertices):
        raise ValueError("Mira's HairSections vertex order must be retained")
    slot = next(i for i, p in enumerate(hair.parts) if p.name == "HairSections")
    tree = mesh.materials[slot].node_tree
    bs = tree.nodes.get("Principled BSDF")
    if bs is None or bs.inputs["Alpha"].is_linked:
        raise ValueError("Need the presenter's opaque HairSections material")
    # Leave glossy structure to the actual anisotropic fibres.
    bs.inputs["Roughness"].default_value = 0.76
    bs.inputs["Specular IOR Level"].default_value = 0.062
    # Pigment on the interior stays visible through the fine strands. The
    # original raster normal map carries coarse lock contrast of its own.
    normal = bs.inputs.get("Normal")
    if normal is not None and normal.is_linked:
        node = normal.links[0].from_node
        if node.type == "NORMAL_MAP":
            node.inputs["Strength"].default_value *= 0.41
    albedo = bs.inputs["Base Color"]
    if albedo.is_linked:
        source = albedo.links[0].from_socket
        tint = tree.nodes.new("ShaderNodeMixRGB")
        tint.inputs[0].default_value = 0.33
        tint.inputs[2].default_value = (0.014, 0.0069, 0.0049, 1.0)
        tree.links.new(source, tint.inputs[1])
        tree.links.new(tint.outputs[0], albedo)
    attr = mesh.attributes.new(name="MiraRootCoverage", type="FLOAT", domain="POINT")
    attr.data.foreach_set("value", _root_coverage(hair, closed=closed))
    opacity = tree.nodes.new("ShaderNodeAttribute")
    opacity.attribute_name = attr.name
    tree.links.new(opacity.outputs["Fac"], bs.inputs["Alpha"])


def _coiled_strands(batches, density, seed):
    """Small coiled families with two tucked ends on brushed surfaces.

    Follow smooth three-to-five-turn arcs in each panel's tangent space.
    Keep the dark, continuous base layers beneath. The original 15–25-point
    curves are too coarse to carry curls at this scale. All units are metres.
    """
    states = np.random.SeedSequence(seed, spawn_key=(781,)).spawn(len(batches))
    t = np.linspace(0, 1, 35)[None, :]
    envelope = np.sin(np.pi * t) ** 1.17
    for (grid, kind, width), state in zip(batches, states):
        if kind not in (0, 1, 3, 4):
            continue
        rng = np.random.default_rng(state)
        n = max(1, round(density * width.sum() * (935 if kind in (0, 3) else 355)))
        groups = np.repeat(np.arange(n), rng.integers(2, 6, n))
        m = len(groups)

        def family(lo, hi):
            return rng.uniform(lo, hi, (n, 1))[groups]

        def strand(lo, hi):
            return rng.uniform(lo, hi, (m, 1))

        # Sample a section of each guide by arclength. Clamp the turn
        # pitch to the available support near the nape and ends.
        lane = (family(0.05, 0.95) + strand(-0.012, 0.012))[:, 0] * (len(grid) - 1)
        base = _sample_grid(grid, lane, np.broadcast_to(t, (m, t.size)) * (grid.shape[1] - 1))
        length = np.linalg.norm(np.diff(base[:, :, :3], axis=1), axis=2)
        arc = np.column_stack((np.zeros(m), length.cumsum(axis=1)))
        size = np.minimum(0.55 * arc[:, -1:], family(0.024, 0.048))
        start = family(0.09, 0.92) * (arc[:, -1:] - size)
        desired = start + size * t
        along = np.stack([np.interp(s, curve, t[0]) for curve, s in zip(arc, desired)])
        guide = _sample_grid(grid, lane, along * (grid.shape[1] - 1))
        normal = _unit(guide[:, :, 3:])
        side = _unit(np.cross(np.gradient(guide[:, :, :3], axis=1), normal))
        phase = family(-np.pi, np.pi) + strand(-0.33, 0.33)
        bend = phase + t * family(2.45, 5.16) * _TAU
        bend += 0.54 * np.sin(12 * t - phase) + 0.34 * np.sin(19 * t + phase)
        radius = family(0.00091, 0.0029) + strand(-0.00025, 0.00025)
        height = family(0.0014, 0.0049) + strand(-0.00029, 0.00042)
        hand = np.where(family(0, 1) > 0.5, 1.0, -1.0)
        side_step = envelope * (radius * np.sin(bend) * hand + family(-0.003, 0.003))
        lift = -0.00124 + envelope * (height + radius * np.cos(bend))
        path = guide[:, :, :3] + normal * lift[..., None] + side * side_step[..., None]
        tangent = _unit(np.diff(path, axis=1))
        keep = ((tangent[:, 1:] * tangent[:, :-1]).sum(-1) > 0.18).all(1)
        if not keep.any():
            continue
        r = strand(27e-6, 46e-6) * (0.29 + 0.71 * _ramp(t / 0.16)) * (1 - 0.93 * _ramp((t - 0.76) / 0.24))
        pigment = family(0.77, 0.921) + strand(-0.025, 0.025)
        # Intermittent greys in small numbers. Keep a fraction of the
        # melanin to avoid flat white glints in the real studio lights.
        pigment = np.where(strand(0, 1) < 0.035, strand(0.20, 0.34), pigment)[:, 0]
        yield path[keep].astype("f"), r[keep].astype("f"), pigment[keep]


def _brush_edge(batches):
    """Distribute narrow turns by physical root spacing around a continuous edge."""
    turns = {}
    for index, count in ((0, 37), (1, 19), (3, 37), (4, 19)):
        edge = batches[index][0][:, 0, :3].astype(float)
        arc = np.r_[0, np.linalg.norm(np.diff(edge, axis=0), axis=1).cumsum()]
        paths = []
        for j in range(count):
            phase = 1.57 * index + 2.39 * j
            start = (j + 0.5 + 0.23 * np.sin(2.1 * phase)) * arc[-1] / count
            drift = np.sin(phase + np.array([0, 0.72, 1.85, 4.4, 7.5]))
            drift *= [0, 0.0036, 0.0077, 0.0061, 0.0038]
            lanes = np.interp(start + drift, arc, np.arange(len(arc)))
            stations = np.array([0, 3.3, 7.1, 14, 21]) * (0.94 + 0.15 * np.cos(phase))
            lift = [1.45, 1.84, 3.45 + 1.26 * np.cos(phase), 2.53, -1.9]
            paths.append(np.column_stack((lanes, stations, lift)))
        turns[index] = paths
    return turns


def _crimp(paths, width, tone, rng):
    """Put short, rolling kinks into the tuft, retaining both anchored ends."""
    n, m, _ = paths.shape
    t = np.linspace(0, 1, 73)[None, :]
    idx, wt = _cubic(t[0] * (m - 1), m)
    p = np.einsum("ntij,ti->ntj", paths[:, idx], wt)
    r = np.einsum("nti,ti->nt", width[:, idx], wt)
    # Build a frame that follows the fitted scalp. Bring the high, straight
    # crests into the interlocking mass, leaving a few exposed tips.
    tangent = _unit(np.gradient(p, axis=1))
    radial = _unit((p - [0, -0.05, 0.746]) / np.square([0.07, 0.092, 0.09]))
    across = _unit(np.cross(tangent, radial))
    normal = _unit(np.cross(across, tangent))
    arc = np.column_stack((np.zeros(n), np.linalg.norm(np.diff(p, axis=1), axis=2).cumsum(1)))
    disturb = np.sin(np.pi * t) ** 0.7
    envelope = _ramp(arc / 0.012) * (1 - _ramp((t - 0.73) / 0.27))
    phase = rng.uniform(-np.pi, np.pi, (n, 1))
    freq = np.minimum(10.8, arc[:, -1:] / rng.uniform(0.009, 0.017, (n, 1)))
    bend = freq * _TAU * t + phase + 0.43 * np.sin(17.5 * t + phase)
    radius = rng.uniform(0.00091, 0.00193, (n, 1)) * (0.85 + 0.32 * np.cos(13 * t + phase))
    outward = envelope * (radius * np.cos(bend) - rng.uniform(0.00013, 0.0014, (n, 1)))
    outward -= 0.00114 * disturb * _ramp((p[:, :, 2] - 0.811) / 0.019)
    side = envelope * radius * np.sin(bend) * rng.choice([-1, 1], (n, 1))
    q = p + normal * outward[..., None] + across * side[..., None]
    q[:, (0, -1)] = paths[:, (0, -1)]
    tangent = _unit(np.diff(q, axis=1))
    keep = ((tangent[:, 1:] * tangent[:, :-1]).sum(-1) > 0.12).all(1)
    grey = rng.random(n) < 0.017
    shade = np.where(grey, rng.uniform(0.21, 0.39, n), 0.83 + (tone - 0.65) * 0.36)
    return q[keep].astype("f"), 0.92 * r[keep].clip(1.2e-6, 60e-6).astype("f"), shade[keep]


def _soft_roots(p, radius):
    """Fade overlapping layers near the measured forehead in bind millimetres."""
    x, y, z = 1000.0 * p[:, :1].transpose(2, 0, 1)
    front = _ramp((-y - 57) / 35) * _ramp((z - 720) / 31)
    if not front.any():
        return radius
    # Several banks overlap here. Thin at emergence, with a few neighbouring
    # fibres reaching full width earlier. Keep the short curls in front.
    group = 0.56 * np.sin(1.47 * x + 0.46 * y) + 0.44 * np.cos(2.71 * x - 0.73 * z)
    tuft = _ramp((group - 0.26) / 0.68)
    mm = 1000 * np.linalg.norm(np.diff(p, axis=1), axis=2)
    arc = np.column_stack((np.zeros(len(p)), mm.cumsum(1)))
    short = 1 - _ramp((arc[:, -1:] - 23) / 12)
    weight = front * (0.957 - 0.186 * tuft - 0.205 * short)
    scale = 1.0 - weight * _ramp((27 - 5 * tuft - arc) / 23)
    # Only reduce optical width. Never enlarge a fine tip or drive a
    # control below a micrometre if it was wider to begin with.
    return np.minimum(radius, np.maximum(1.0e-6, radius * scale))


def strand_data(path, *, density=1.0, seed=461017, skin=None, pigment=None):
    """Flat XYZ points, radius per point and point count per spline, in metres."""
    if not np.isfinite(density) or density <= 0:
        raise ValueError("Positive hair density required")
    with np.load(path, allow_pickle=False) as data:
        guides = np.concatenate((data["xyz"], data["normals"]), axis=1)
        layout = data["grids"]
        fibres, counts = data["fibres"], data["counts"]
        style = str(data.get("groom", ""))
        closed = bool(data.get("closedBrush", False))
        brushed = style in ("mara", "textured", "ponytail", "loose-knot")
    batches, weights = [], np.zeros(len(_TARGET))
    start = 0
    for kind, m, k in layout:
        grid = guides[start : start + m * k].reshape((m, k, 6))
        width = _widths(grid, kind)
        weights[kind] += width.sum()
        batches.append((grid, kind, width))
        start += m * k
    if skin is not None and not brushed:
        _sweep(batches, fibres, counts)
    segments = np.random.SeedSequence(seed).spawn(len(batches) + 1)
    positions, radii, lengths = [], [], []

    def pack(p, r, shade=None, *, finished=False):
        if pigment is not None:
            tones = np.full(len(p), 0.731, dtype="f") if shade is None else shade.astype("f")
            if style in ("textured", "ponytail") and not finished:
                tones = 0.842 + (tones - 0.704) * 0.67
            pigment.append(tones)
        if closed:
            r = _soft_roots(p, r).astype("f")
        positions.append(p.reshape((-1, 3)))
        radii.append(r.ravel())
        lengths.append(np.full(len(r), r.shape[1], dtype="i"))

    for i, ((grid, kind, width), state) in enumerate(zip(batches, segments)):
        allocation = 1.0
        if skin is not None and kind == 0:
            allocation = (1.27, 1.13, 0.75)[i % 3]
        n = max(2, int(round(density * allocation * _TARGET[kind] * width.sum() / weights[kind])))
        parted = skin is not None and not brushed and i in (0, 3)
        pack(*_layer(grid, kind, width, n, state, parted, skin is not None))
    for p, r in _wisps(
        fibres, counts, np.random.default_rng(segments[-1]), density, skin is not None, skin
    ):
        pack(p, r)
    if skin is not None:
        rng = np.random.default_rng(np.random.SeedSequence(seed, spawn_key=(713,)))
        for p, r in _rootlets(batches, skin, rng, density, closed=closed):
            pack(p, r)
        for p, r in _loops(batches, rng, density):
            pack(p, r)
        for p, r in _strays(batches, rng, density):
            pack(p, r)
        if not brushed:
            rng = np.random.default_rng(np.random.SeedSequence(seed, spawn_key=(719,)))
            pack(*_forelock(batches, skin, rng, density))
        rng = np.random.default_rng(np.random.SeedSequence(seed, spawn_key=(727,)))
        for p, r, shade in _wispy_edges(batches, rng, density):
            pack(p, r, shade)
        if not brushed:
            rng = np.random.default_rng(np.random.SeedSequence(seed, spawn_key=(733,)))
            for p, r, shade in _parting(batches, skin, rng, density):
                pack(p, r, shade)
            rng = np.random.default_rng(np.random.SeedSequence(seed, spawn_key=(739,)))
            for p, r, shade in _loose_turns(batches, rng, density):
                pack(p, r, shade)
            rng = np.random.default_rng(np.random.SeedSequence(seed, spawn_key=(743,)))
            pack(*_closing_hairs(batches, rng, density))
        rng = np.random.default_rng(np.random.SeedSequence(seed, spawn_key=(751,)))
        if closed:
            turns = _brush_edge(batches)
            # More, narrower turns share the coverage budget of the original banks.
            amount = 0.41 * density
            crimp = np.random.default_rng(np.random.SeedSequence(seed, spawn_key=(787,)))
        else:
            turns = _brushed_turns(batches) if brushed else _TURNS
            amount = density
        for p, r, shade in _interlace(batches, skin, rng, amount, turns, radial=closed):
            if closed and style == "textured":
                # Keep a thin, taut core under each twist and a separately
                # sampled set of finer shafts that wrap back around it.
                selected = np.arange(len(p)) % 4 != 0
                if selected.any():
                    pack(*_crimp(p[selected], r[selected], shade[selected], crimp), finished=True)
                p, r, shade = p[~selected], r[~selected] * 0.66, shade[~selected]
            pack(p, r, shade)
        rng = np.random.default_rng(np.random.SeedSequence(seed, spawn_key=(757,)))
        for p, r, shade in _hairline_turns(batches, skin, rng, density, brushed=brushed):
            pack(p, r, shade)
    if style == "textured":
        for p,r,shade in _coiled_strands(batches, density, seed):
            pack(p,r,shade,finished=True)
    return np.concatenate(positions), np.concatenate(radii), np.concatenate(lengths)


def _espresso(bpy, pigment):
    """Cycles' fibre scattering with slight pigmentation and cuticle variation."""
    mat = bpy.data.materials.new("Mira • Espresso strands")
    mat.diffuse_color = (0.024, 0.012, 0.009, 1.0)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    out.location = (320, 0)
    hair = tree.nodes.new("ShaderNodeBsdfHairPrincipled")
    hair.parametrization = "MELANIN"
    if hasattr(hair, "model"):
        hair.model = "CHIANG"
    for name, value in (
        ("Melanin", 0.731),
        ("Melanin Redness", 0.415),
        ("Roughness", 0.342),
        ("Radial Roughness", 0.394),
        ("Coat", 0.012),
        ("IOR", 1.51),
        ("Random Color", 0.095),
        ("Random Roughness", 0.197),
    ):
        slot = hair.inputs.get(name)
        if slot is not None:
            slot.default_value = value
    # The implicit value of an unavailable attribute is zero. Author only
    # the pigment variation, so a fallback keeps the espresso base tone.
    if hair.inputs.get("Melanin") is not None:
        source = tree.nodes.new("ShaderNodeAttribute")
        source.attribute_name = pigment
        # Neighbouring groups have subtly different cuticle angles.
        # Keep the dispersion and colour variation tied to each strand.
        for name, slope in (
            ("Melanin", 1.0),
            ("Melanin Redness", -0.31),
            ("Roughness", 0.164),
            ("Radial Roughness", 0.133),
            ("Offset", 0.079),
        ):
            slot = hair.inputs.get(name)
            if slot is None:
                continue
            value = tree.nodes.new("ShaderNodeMath")
            value.operation = "MULTIPLY_ADD"
            value.inputs[1].default_value = slope
            if name == "Melanin":
                # The same shaft is darkest at the root.
                growth = tree.nodes.new("ShaderNodeHairInfo")
                colour = tree.nodes.new("ShaderNodeMapRange")
                colour.interpolation_type = "SMOOTHSTEP"
                colour.inputs["From Max"].default_value = 0.59
                colour.inputs["To Min"].default_value = 0.773
                colour.inputs["To Max"].default_value = 0.709
                tree.links.new(growth.outputs["Intercept"], colour.inputs["Value"])
                tree.links.new(colour.outputs["Result"], value.inputs[2])
            else:
                value.inputs[2].default_value = np.deg2rad(2.82) if name == "Offset" else slot.default_value
            tree.links.new(source.outputs["Fac"], value.inputs[0])
            tree.links.new(value.outputs[0], slot)
    tree.links.new(hair.outputs[0], out.inputs["Surface"])
    return mat


def build_hair(
    path, *, density=1.0, seed=461017, material=None, name="Mira • Combed fibres", collection=None, rig=None
):
    """Build one unparented Blender 4.3 Curves object, already in bind coordinates.

    Hide the source HairWisps sheet and retain the darker HairSections interior.
    Pass rig=rig for guide-derived baby hairs, loose loops and a feathered edge.
    Use density=0.3 for a quick low-count pose test, 1.0 for the portrait.
    """
    import bpy

    skin = _skin_triangles(rig) if rig is not None else None
    tones = []
    xyz, radius, sizes = strand_data(path, density=density, seed=seed, skin=skin, pigment=tones)
    if rig is not None:
        with np.load(path, allow_pickle=False) as guides:
            _feather(rig, closed=bool(guides.get("closedBrush", False)))
    data = bpy.data.hair_curves.new(name)
    data.add_curves(sizes.tolist())
    if hasattr(data, "set_types"):
        data.set_types(type="CATMULL_ROM")
    data.attributes["position"].data.foreach_set("vector", np.ascontiguousarray(xyz, dtype="f").ravel())
    attr = data.attributes.get("radius")
    if attr is None:
        attr = data.attributes.new(name="radius", type="FLOAT", domain="POINT")
    attr.data.foreach_set("value", np.ascontiguousarray(radius, dtype="f"))
    # Two evaluated spans per segment are enough at these guide densities.
    res = data.attributes.get("resolution")
    if res is None:
        res = data.attributes.new(name="resolution", type="INT", domain="CURVE")
    res.data.foreach_set("value", np.full(len(sizes), 2, dtype="i"))
    if hasattr(data, "tag_positions_changed"):
        data.tag_positions_changed()
    pigment = data.attributes.new(name="MiraPigmentVariation", type="FLOAT", domain="CURVE")
    pigment.data.foreach_set("value", np.concatenate(tones) - np.float32(0.731))
    data.materials.append(_espresso(bpy, pigment.name) if material is None else material)
    obj = bpy.data.objects.new(name, data)
    target = collection if collection is not None else bpy.context.scene.collection
    target.objects.link(obj)
    data.update_tag()
    return obj
