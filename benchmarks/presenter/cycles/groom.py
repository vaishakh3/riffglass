"""Optional finishing pass for the V17 presenter grooms, before WaveMotion.

All operations use the groom's local bind frame in metres. Shorter hand-laid
root and temple curves remain separate from the long crossing locks. No
simulation state, camera lookup, texture sampling or frame callback.
"""

import numpy as np

from cycles_hair import _cubic, _in_skin, _ramp, _skin_triangles, _spline, _unit


def _families(p, tangent):
    """Identify close neighbours in guide order, ignoring length differences."""
    delta = np.diff(p, axis=0)
    lateral = delta - tangent[1:] * np.sum(delta * tangent[1:], axis=2, keepdims=True)
    spacing = np.linalg.norm(lateral[:, 2 : p.shape[1] // 2], axis=2)
    separate = (np.quantile(spacing, 0.75, axis=1) > 3.35) | (np.linalg.norm(delta[:, 0], axis=1) > 3.3)
    # Split wide tufts once more. A few close shafts are enough to hold a
    # sub-millimetre reflection at the phone framing.
    start = np.maximum.accumulate(np.where(np.r_[True, separate], np.arange(len(p)), 0))
    width = 6 + start % 7
    return np.cumsum((np.arange(len(p)) - start) % width == 0) - 1


def _limit(p, displacement):
    """Ease a bend back toward its guide where a shaft would fold or stretch."""
    old = np.diff(p, axis=1)
    length = np.linalg.norm(old, axis=2)
    direction = _unit(old)
    dot = (direction[:, :-1] * direction[:, 1:]).sum(2)
    result = p.copy()
    remaining = np.arange(len(p))
    for strength in (1.0, 0.62, 0.34):
        if not len(remaining):
            break
        q = p[remaining] + strength * displacement[remaining]
        segment = np.diff(q, axis=1)
        t = _unit(segment)
        step = np.linalg.norm(segment, axis=2)
        bends = (t[:, :-1] * t[:, 1:]).sum(2)
        good = (bends > np.maximum(0.06, dot[remaining] - 0.35)).all(1)
        good &= (step > 0.53 * length[remaining]).all(1)
        good &= (step < 1.58 * length[remaining]).all(1)
        good &= step.sum(1) < 1.09 * length[remaining].sum(1)
        result[remaining[good]] = q[good]
        remaining = remaining[~good]
    return result


def _dress(paths, pigment, bob, rng, amount):
    """Re-tension the outer waves, preserving the planted roots and free tips."""
    p = 1000.0 * paths.astype(float)
    m = p.shape[1]
    t = np.linspace(0, 1, m)[None]
    tangent = _unit(np.gradient(p, axis=1))
    family = _families(p, tangent)
    count = family[-1] + 1

    def tuft(lo, hi):
        return rng.uniform(lo, hi, (count, 1))[family]

    # The frame follows the moving shaft. Its normal points out from the
    # skull, or from the separate coiled bundle above the nape.
    head = p - [0, -50, 746]
    axis = _unit(head / np.square([70, 92, 90]))
    if bob:
        axis[:, :, 2] *= _ramp((p[:, :, 2] - 741) / 44)
        axis[:, :, 1] -= 0.49 * _ramp((-p[:, :, 1] - 42) / 66)
    else:
        knot = (p[:, 0:1, 2] > 833) & (p[:, :1, 1] > -74)
        bun = _unit((p - [-5, -10, 854]) / np.square([43, 43, 34]))
        axis = np.where(knot[..., None], bun, axis)
    cross = np.cross(tangent, _unit(axis))
    side = _unit(cross)
    normal = np.cross(side, tangent)
    # Pin the first and final controls, the skin envelope, the loose
    # jaw-length ends, and any ambiguous frame parallel to the shaft.
    depth = 86 * (np.linalg.norm(head / [70, 92, 90], axis=2) - 1)
    active = _ramp((depth - 10.5) / 14.0) * _ramp((p[:, :, 2] - 676) / 42)
    active *= _ramp((np.linalg.norm(cross, axis=2) - 0.19) / 0.39)
    active *= _ramp((t - 0.033) / 0.153) * _ramp((0.957 - t) / 0.21)

    # Irregular spans of slack and tension reach the light at different
    # places. Neither bank shares a periodic tangent or a common ridge.
    stops = 10 if bob else 6
    k, w = _cubic((t + tuft(-0.061, 0.061) * np.sin(np.pi * t)) * (stops - 1), stops)

    def slack():
        return (rng.uniform(-1, 1, (count, stops))[family[:, None, None], k] * w).sum(2)

    surface = tuft(0, 1) < 0.33
    broad = 1.0 if bob else 0.75
    spread = broad * (4.8 * slack() + tuft(-2.5, 2.5))
    rise = broad * (3.9 * slack() + tuft(-1.3, 1.3) + np.where(surface, 2.2, -4.0))
    # Fine hairs peel away and return in the same direction as the lock.
    phase = rng.uniform(-np.pi, np.pi, (len(p), 1)) + tuft(10.5, 17.8) * t
    width = rng.uniform(0.10, 0.39, (len(p), 1))
    spread += width * np.cos(phase)
    rise += width * np.sin(phase)
    delta = (normal * rise[..., None] + side * spread[..., None]) * (active * amount)[..., None]
    q = _limit(p, delta)

    # Carry a small pigment difference along a whole lock. Break the old
    # correlation between the brightest strands and the smoothest cuticles.
    chestnut = tuft(0, 1) < (0.23 if bob else 0.17)
    tone = np.where(chestnut, tuft(0.46, 0.59), tuft(0.676, 0.842))[:, 0]
    melanin = np.clip(pigment + 0.64 * amount * (tone - pigment), 0.45, 0.86)
    return (0.001 * q).astype("f"), melanin.astype("f")


def _fringe(path, skin, rng, density):
    """Short clustered hairline curls, traced against the actual scalp."""
    with np.load(path, allow_pickle=False) as guide:
        pos = guide["xyz"]
        layout = guide["grids"]
        closed = bool(guide.get("closedBrush", False))
    t = np.linspace(0, 1, 13)[None]
    arc = np.sin(np.pi * t)
    for patch, stops, groups in ((0, 28, 23), (3, 18, 12)):
        offset = int(np.prod(layout[:patch, 1:], axis=1).sum())
        _, lanes, steps = layout[patch]
        edge = pos[offset : offset + lanes * steps : steps][:stops].astype(float)
        length = np.linalg.norm(np.diff(edge, axis=0), axis=1).sum()
        n = max(2, round(groups * min(density / 0.45, 1.18)))
        g = np.repeat(np.arange(n), rng.integers(4, 10, n))

        def tuft(lo, hi):
            return rng.uniform(lo, hi, (n, 1))[g]

        # The tiny sweeps have separate growth directions and return to
        # different points beneath the main body. Leave the part open.
        lane = (g[:, None] + tuft(0.06, 0.94)) / n
        start = 0.004 + (length - 0.009) * lane + rng.uniform(-0.0007, 0.0007, (len(g), 1))
        reverse = (start > length - 0.018) | ((start > 0.024) & (tuft(0, 1) < 0.31))
        span = tuft(0.008, 0.021) * np.where(reverse, -1, 1)
        span = np.clip(span, 0.001 - start, length - 0.001 - start)
        row = _spline(edge, (start + span * t) / length)
        up = _unit((row - [0, -0.050, 0.746]) / np.square([0.07, 0.092, 0.09]))
        inward = _unit(np.cross(up, np.gradient(row, axis=1)))
        inward *= np.where(inward[:, :1, 2:] < 0, -1, 1)
        dip = tuft(0.0013, 0.0045) + rng.uniform(-0.00035, 0.00035, (len(g), 1))
        depth = tuft(-0.0028, 0.0005) - arc * dip + tuft(0.0035, 0.008) * _ramp((t - 0.34) / 0.64)
        query = row + inward * depth[..., None] + up * 0.0018
        hit = _in_skin(query.reshape(-1, 3), up.reshape(-1, 3), skin).reshape(len(g), -1)
        height = 0.00034 + arc * tuft(0.00053, 0.00215) + _ramp((t - 0.51) / 0.46) * tuft(0.001, 0.003)
        height += arc * rng.uniform(-0.00022, 0.00022, (len(g), 1))
        height[:, 0] = -rng.uniform(0.00019, 0.00035, len(g))
        p = query + up * (np.where(np.isfinite(hit), hit, 0) + height)[..., None]
        tangent = _unit(np.diff(p, axis=1))
        valid = np.isfinite(hit).all(1) & ((tangent[:, 1:] * tangent[:, :-1]).sum(2) > 0.65).all(1)
        radius = rng.uniform(21e-6, 32e-6, (len(g), 1)) * (0.55 + 0.45 * _ramp(t / 0.15))
        radius *= 1 - 0.965 * _ramp((t - 0.49) / 0.51)
        if closed:
            radius *= 0.34
        pigment = tuft(0.59, 0.78)[:, 0]
        yield p[valid].astype("f"), radius[valid].astype("f"), pigment[valid].astype("f")


def _backing(actor, opacity, amount):
    """Withdraw only the front wall of the opaque raster hairstyle."""
    x, y, z = actor.vertices.T
    v = actor.uvs[:, 1]
    # Only the six fitted scalp grids. Do not expose holes in the bun,
    # jaw-length interior panels or rear part of either silhouette.
    faces = next(p.faces for p in actor.parts if p.name == "HairSections")
    ids = np.unique(faces[: 4 * (27 + 24 + 16) * 29])
    front = _ramp((z[ids] - 0.065) / 0.039) * _ramp((y[ids] - 0.740) / 0.036)
    irregular = 0.019 * np.sin(184 * x[ids] - 127 * z[ids]) + 0.011 * np.cos(541 * x[ids])
    fringe = 1 - _ramp((v[ids] + irregular - 0.084) / 0.125)
    result = opacity.copy()
    result[ids] *= 1 - amount * 0.83 * front * fringe
    return result


def _scatter(mat, bob):
    """Bound the glint width at low camera samples. Retain fibre transmission."""
    nodes = mat.node_tree.nodes
    hair = next(n for n in nodes if n.bl_idname == "ShaderNodeBsdfHairPrincipled")
    for name, value in (("Random Roughness", 0.085), ("Random Color", 0.046), ("Coat", 0.008)):
        if hair.inputs.get(name) is not None:
            hair.inputs[name].default_value = value
    for name, intercept, slope in (
        ("Roughness", 0.338 if bob else 0.352, 0.064),
        ("Radial Roughness", 0.386 if bob else 0.408, 0.082),
        ("Offset", np.deg2rad(2.91), 0.086),
    ):
        slot = hair.inputs.get(name)
        if slot is None:
            continue
        node = slot.links[0].from_node
        if node.operation != "MULTIPLY_ADD":
            raise ValueError("Expected pigment-driven cuticle settings")
        node.inputs[1].default_value = slope
        node.inputs[2].default_value = intercept


def _write(data, extra, paths, sizes, radius, pigment, layer):
    """Extend the same object. All shafts will share one head attachment."""
    expanded = np.concatenate([np.full(len(x), x.shape[1], dtype="i") for x, _, _ in extra])
    if len(expanded):
        data.add_curves(expanded.tolist())
    if hasattr(data, "set_types"):
        data.set_types(type="CATMULL_ROM")

    def write(name, field, old, tail):
        values = np.concatenate([old, *tail])
        data.attributes[name].data.foreach_set(field, np.ascontiguousarray(values).ravel())

    write("position", "vector", paths, [x.reshape(-1, 3) for x, _, _ in extra])
    write("radius", "value", radius, [r.ravel() for _, r, _ in extra])
    write(layer, "value", pigment, [tone - np.float32(0.731) for _, _, tone in extra])
    n = len(sizes) + len(expanded)
    data.attributes["resolution"].data.foreach_set("value", np.full(n, 2, dtype="i"))
    if hasattr(data, "tag_positions_changed"):
        data.tag_positions_changed()
    data.update_tag()


def refine(fibre, rig, path, *, bob, density, amount=1.0, seed=461017, soften_glints=True):
    """Use once immediately after build_hair and before constructing WaveMotion."""
    if not np.isfinite(amount) or not 0 <= amount <= 1:
        raise ValueError("Groom strength must be between zero and one")
    if amount == 0:
        return
    data = fibre.data
    layer = "WavePigment" if bob else "MiraPigmentVariation"
    offsets = np.empty(len(data.curves) + 1, dtype="i")
    data.curve_offset_data.foreach_get("value", offsets)
    sizes = np.diff(offsets)
    paths = np.empty((offsets[-1], 3), dtype="f")
    radius = np.empty(offsets[-1], dtype="f")
    pigment = np.empty(len(sizes), dtype="f")
    data.attributes["position"].data.foreach_get("vector", paths.ravel())
    data.attributes["radius"].data.foreach_get("value", radius)
    data.attributes[layer].data.foreach_get("value", pigment)

    # The two generators give their long outer banks dedicated sampling
    # rates. Avoid touching every shaft under them, especially the temples.
    steps = 37 if bob else 25
    which = np.flatnonzero(sizes == steps)
    if not len(which):
        raise ValueError("Missing presenter crown guides")
    points = offsets[which, None] + np.arange(steps)
    locks, roots = np.random.SeedSequence(seed, spawn_key=(7191, int(bob))).spawn(2)
    base = np.float32(0.731)
    paths[points], tone = _dress(
        paths[points], pigment[which] + base, bob, np.random.default_rng(locks), amount
    )
    pigment[which] = tone - base
    extra = list(_fringe(path, _skin_triangles(rig), np.random.default_rng(roots), amount * density))
    _write(data, extra, paths, sizes, radius, pigment, layer)
    if soften_glints:
        _scatter(data.materials[0], bob)
    scalp = rig.source.actors["hair"]
    mesh = rig.objects["hair"].data
    coverage = mesh.attributes["WaveCoverage" if bob else "MiraRootCoverage"].data
    alpha = np.empty(len(mesh.vertices), dtype="f")
    coverage.foreach_get("value", alpha)
    coverage.foreach_set("value", _backing(scalp, alpha, amount))
    mesh.update()
