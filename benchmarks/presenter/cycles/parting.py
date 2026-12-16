"""Comb a narrow part on the real scalp in bind space, before WaveMotion."""

import numpy as np

from cycles_hair import _in_skin, _ramp, _skin_triangles, _unit

_ORIGIN = np.array([0.0, -0.050, 0.746])
_RADIUS = np.array([0.070, 0.092, 0.090])


def _radial(points):
    return _unit((points - _ORIGIN) / np.square(_RADIUS))


def _angle(p):
    return np.arctan2(p[..., 2], -p[..., 1])


def _seam(path, skin):
    with np.load(path, allow_pickle=False) as data:
        if data.get("closedBrush", False):
            return None
        lip = data["xyz"][:15].astype(float)
    normal = _radial(lip)
    height = _in_skin(lip, normal, skin)
    if not np.isfinite(height).all():
        raise ValueError("Expected fitted presenter parting guides")
    p = lip + normal * height[:, None]
    v = (p - _ORIGIN) / _RADIUS
    distance = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    theta = _angle(v)
    chart = np.column_stack((theta, distance * 1000, 1000 * p[:, 0], np.linalg.norm(v, axis=1)))
    if not (np.diff(theta) > 0).all():
        raise ValueError("Parting doubled back")
    return np.vstack((chart[0] + 3 * (chart[0] - chart[3]), chart))


def _growth(p, chart):
    """Longitudinal station, lateral distance and estimated rise in millimetres."""
    v = (p - _ORIGIN) / _RADIUS
    angle = _angle(v)
    theta, s, center, r = chart.T
    line = np.interp(angle, theta, center)
    rise = 86.0 * (np.linalg.norm(v, axis=2) - np.interp(angle, theta, r))
    return np.interp(angle, theta, s), p[:, :, 0] * 1000 - line, rise


def _bank(p, chart, rng, bob, strength=1.0):
    """Lift shorter lengths from the common lip and lay the longer shafts to each side."""
    station, x, rise = _growth(p, chart)
    height = np.maximum(0.0, rise)
    direction = np.minimum(abs(x), 8.0) * np.sign(x)
    focus = np.exp(-np.square((station - 12) / 19) - np.square(x / 14))
    side = np.where((direction * focus).sum(1, keepdims=True) < 0, -1.0, 1.0)
    along = _ramp((station + 12.0) / 13.0) * _ramp((39.0 - station) / 16.0)
    along *= _ramp((-0.080 - p[:, :, 1]) / 0.019)
    along *= _ramp((p[:, :, 2] - 0.779) / 0.009)
    along *= _ramp((36.0 - height) / 13.0)
    amplitude = rng.uniform(0.68, 1.23, (len(p), 1))
    phase = rng.uniform(-np.pi, np.pi, (len(p), 1))
    irregular = 0.17 * np.sin(station * 0.41 + 0.31) + 0.095 * np.sin(station * 1.1)
    depth = 1.05 + irregular + height * np.where(side < 0, 0.67, 0.22)
    depth *= amplitude * (0.98 + 0.16 * np.sin(0.22 * station + phase))
    depth = 13.5 * np.tanh(depth / 13.5)
    lateral = side * x
    spread = depth * (1 - _ramp((lateral - 0.23 * depth) / (9.0 + 1.46 * depth)))
    spread += 0.68 * np.maximum(0.0, -lateral)
    spread *= _ramp((lateral + 7.8 + 0.63 * depth) / (6.8 + 0.13 * depth))
    dx = 0.001 * side * spread * along * strength * (0.51 if bob else 1.0)
    # Slide tangentially, preserving radial depth until the follicle is seated.
    result = p.copy()
    result[:, :, 0] += dx
    v = (p - _ORIGIN) / _RADIUS
    change = 2 * v[:, :, 0] * (dx / _RADIUS[0]) + np.square(dx / _RADIUS[0])
    scale = np.sqrt(np.maximum(0.3, 1 - change / np.maximum(0.1, np.sum(v[:, :, 1:] ** 2, axis=2))))
    result[:, :, 1:] += (scale - 1)[:, :, None] * (p[:, :, 1:] - _ORIGIN[1:])
    return result


def _safe(q, p):
    edge = np.diff(p, axis=1)
    motion = np.diff(q, axis=1)
    old = _unit(edge)
    new = _unit(motion)
    base = (old[:, 1:] * old[:, :-1]).sum(2)
    bend = (new[:, 1:] * new[:, :-1]).sum(2)
    a = np.linalg.norm(edge, axis=2)
    b = np.linalg.norm(motion, axis=2)
    valid = (bend >= np.maximum(0.045, base - 0.41)).all(1)
    valid &= ((b > a * 0.49) & (b < a * 1.75)).all(1)
    return valid & (b.sum(1) < 1.14 * a.sum(1))


def _seat(p, q, skin):
    """Re-seat any moving root against the real skin. Avoid stretching short shafts."""
    start = p[:, 0]
    moved = np.linalg.norm(start - q[:, 0], axis=1) > 1e-7
    old = np.full(len(p), np.inf)
    if moved.any():
        old[moved] = _in_skin(start[moved], _radial(start[moved]), skin)
    planted = np.isfinite(old) & (old >= -0.00009)
    extent = np.linalg.norm(np.diff(p, axis=1), axis=2).cumsum(1)
    ease = 1 - _ramp(np.column_stack((np.zeros(len(p)), extent)) / 0.010)
    result = p.copy()
    todo = np.arange(len(p))
    for factor in (1.0, 0.57, 0.29):
        if len(todo) == 0:
            break
        y = p[todo] + factor * (q[todo] - p[todo])
        root = y[:, 0]
        n = _radial(root)
        use = planted[todo]
        depth = np.full(len(y), np.inf)
        if use.any():
            depth[use] = _in_skin(root[use], n[use], skin)
        hit = np.isfinite(depth)
        anchor = start[todo].copy()
        target = np.clip(old[todo][hit], 0.0002, 0.0019)
        anchor[hit] = root[hit] + n[hit] * (depth[hit] - target)[:, None]
        y += (anchor - root)[:, None] * ease[todo, :, None]
        keep = _safe(y, p[todo])
        result[todo[keep]] = y[keep]
        todo = todo[~keep]
    return result


def arrange(xyz, counts, path, skin, *, bob, seed=73552, strength=1.0):
    chart = _seam(path, skin)
    if chart is None:
        return
    x, y, z = xyz.T
    mask = (x > -0.016) & (x < 0.057) & (y < -0.080) & (z > 0.779) & (z < 0.863)
    offsets = np.r_[0, np.cumsum(counts[:-1])]
    near = np.logical_or.reduceat(mask, offsets)
    rng = np.random.default_rng(seed)
    for size in np.unique(counts[near]):
        rows = np.flatnonzero(near & (counts == size))
        for start in range(0, len(rows), 512):
            ids = offsets[rows[start : start + 512], None] + np.arange(size)
            p = xyz[ids].astype(float)
            q = _bank(p, chart, rng, bob, strength)
            active = np.max(abs(q[:, :, 0] - p[:, :, 0]), axis=1) > 1e-6
            if active.any():
                xyz[ids[active]] = _seat(p[active], q[active], skin)


def _gather(p, radius, pigment, rng, bob):
    """Gather a few neighbouring fibres at a time, with moving twist and tension."""
    from groom import _families, _limit

    t = np.linspace(0, 1, p.shape[1])[None]
    tangent = _unit(np.gradient(p, axis=1))
    family = _families(p, tangent)
    starts = np.flatnonzero(np.r_[True, np.diff(family) != 0])
    mean = np.add.reduceat(p, starts, axis=0) / np.bincount(family)[:, None, None]

    def group(low, high):
        return rng.uniform(low, high, (len(starts), 1))[family]

    v = p - _ORIGIN * 1000
    h = 86 * (np.linalg.norm(v / (_RADIUS * 1000), axis=2) - 1)
    normal = _unit(v / np.square(_RADIUS))
    cross = np.cross(tangent, normal)
    axis = _unit(cross)
    outward = np.cross(axis, tangent)
    x, y, z = p.transpose(2, 0, 1)
    # Low hanging ends, hidden roots, part and skin all retain their own guides.
    outer = _ramp((abs(x - 19) - 18) / 20)
    support = outer * _ramp((h - 11) / 12) * _ramp((np.linalg.norm(cross, axis=2) - 0.29) / 0.43)
    support *= _ramp((-y - (6 if bob else 38)) / 40) * _ramp((z - 752) / 27)
    if bob:
        ends = _ramp((abs(x) - 88) / 10) * _ramp((z - 669) / 36)
        support = np.maximum(support, ends)
    support *= _ramp((t - 0.068) / 0.132) * _ramp((0.973 - t) / 0.163)

    # Let small, separate illuminated lengths roll into the darker bank.
    # Reduce the broad shoulder of loose hairs on the bob's bright side.
    phase = group(-np.pi, np.pi) + t * group(8.1, 15.6)
    arch = 0.5 + 0.5 * np.sin(phase)
    loose = group(0, 1) < (0.17 if bob else 0.24)
    draw = mean[family] - p
    draw -= tangent * np.sum(tangent * draw, axis=2, keepdims=True)
    draw *= (group(0.34, 0.68) * (0.59 + 0.41 * arch))[..., None]
    draw /= np.maximum(1, np.linalg.norm(draw, axis=2, keepdims=True) / 1.7)
    drift = group(-1.3, 1.3) + group(0.48, 1.38) * np.sin(phase + 0.31)
    lift = group(0.5, 1.54) * np.cos(phase) + np.where(loose, 0.88, -1.48)
    if bob:
        lift -= np.where(loose, 0.19, 1.78) * _ramp((-x - 25) / 38)
    delta = draw + axis * drift[..., None] + outward * lift[..., None]
    q = _limit(p, delta * support[..., None])

    # Return the thinnest flyaways to a visible, smoothly tapered shaft.
    # Use less blond pigment at the edge but keep distinct chestnut lengths.
    selected = support.max(1)
    tone = np.where(loose, group(0.53, 0.66), group(0.62, 0.82))[:, 0]
    pigment += (tone - pigment) * selected * 0.42
    if bob:
        gain = 0.42 * np.clip((0.000033 - radius.max(1)) / 0.000017, 0, 1)
        radius *= 1 + gain[:, None] * support
    return (q * 0.001).astype("f"), radius, pigment


def swaths(xyz, radius, counts, pigment, *, bob, seed=744318):
    """Dress the forward lengths in bind space, leaving temples and flex anchors intact."""
    offsets = np.r_[0, np.cumsum(counts[:-1])]
    x, y, z = xyz.T
    active = (z > 0.752) & (y < -0.022) & (abs(x - 0.019) > 0.018)
    if bob:
        active |= (abs(x) > 0.088) & (z > 0.669)
    which = np.logical_or.reduceat(active, offsets) & (counts >= 15)
    rng = np.random.default_rng(seed)
    for size in np.unique(counts[which]):
        curves = np.flatnonzero(which & (counts == size))
        for start in range(0, len(curves), 512):
            rows = curves[start : start + 512]
            ids = offsets[rows, None] + np.arange(size)
            xyz[ids], radius[ids], pigment[rows] = _gather(
                xyz[ids].astype(float) * 1000, radius[ids], pigment[rows], rng, bob
            )


def _core(actor, alpha):
    """Thicken the bob's inner curtain only. Leave part, crown and wisps alone."""
    faces = next(part.faces for part in actor.parts if part.name == "HairSections")
    start = 4 * (27 + 24 + 16) * 29 + 38 * 2 * 4 * 17 + 2 * 2 * 4 * 26
    ids = np.unique(faces[start : start + 4 * 2 * 16 * 20])
    if len(ids) != 4 * 17 * 21:
        raise ValueError("Expected four Inés support panels")
    x, y, _ = actor.vertices[ids].T
    support = _ramp((abs(x) - 0.059) / 0.019)
    support *= _ramp((y - 0.666) / 0.043) * _ramp((0.795 - y) / 0.037)
    a = alpha[ids]
    alpha[ids] = a + 0.88 * a * (1 - a) * support


def _cuticle(material, bob):
    """Broaden the bob's longitudinal and azimuthal lobes without bleaching the ends."""
    nodes = material.node_tree.nodes
    hair = next(n for n in nodes if n.bl_idname == "ShaderNodeBsdfHairPrincipled")
    for name, value in (("Random Roughness", 0.051 if bob else 0.073), ("Coat", 0.004)):
        if hair.inputs.get(name) is not None:
            hair.inputs[name].default_value = value
    for name, intercept, slope in (
        ("Roughness", 0.388 if bob else 0.365, 0.046),
        ("Radial Roughness", 0.439 if bob else 0.415, 0.071),
        ("Offset", np.deg2rad(3.03), 0.104),
    ):
        slot = hair.inputs.get(name)
        if slot is None:
            continue
        node = slot.links[0].from_node
        if node.operation != "MULTIPLY_ADD":
            raise ValueError("Expected pigment-driven presenter cuticles")
        node.inputs[1].default_value = slope
        node.inputs[2].default_value = intercept
    growth = next(n for n in nodes if n.bl_idname == "ShaderNodeMapRange")
    growth.inputs["To Min"].default_value = 0.753 if bob else 0.751
    growth.inputs["To Max"].default_value = 0.711 if bob else 0.703


def comb(fibre, rig, path, *, bob):
    """Update the existing Curves object before construction of the bob motion cache."""
    data = fibre.data
    offsets = np.empty(len(data.curves) + 1, dtype="i")
    data.curve_offset_data.foreach_get("value", offsets)
    counts = np.diff(offsets)
    xyz = np.empty((offsets[-1], 3), dtype="f")
    radius = np.empty(offsets[-1], dtype="f")
    pigment = np.empty(len(counts), dtype="f")
    layer = "WavePigment" if bob else "MiraPigmentVariation"
    data.attributes["position"].data.foreach_get("vector", xyz.ravel())
    data.attributes["radius"].data.foreach_get("value", radius)
    data.attributes[layer].data.foreach_get("value", pigment)
    base = np.float32(0.731)
    pigment += base
    swaths(xyz, radius, counts, pigment, bob=bob)
    arrange(xyz, counts, path, _skin_triangles(rig), bob=bob)
    data.attributes["position"].data.foreach_set("vector", xyz.ravel())
    data.attributes["radius"].data.foreach_set("value", radius)
    data.attributes[layer].data.foreach_set("value", pigment - base)
    if hasattr(data, "tag_positions_changed"):
        data.tag_positions_changed()
    data.update_tag()
    _cuticle(data.materials[0], bob)
    if bob:
        mesh = rig.objects["hair"].data
        layer = mesh.attributes["WaveCoverage"].data
        alpha = np.empty(len(mesh.vertices), dtype="f")
        layer.foreach_get("value", alpha)
        _core(rig.source.actors["hair"], alpha)
        layer.foreach_set("value", alpha)
        mesh.update()
