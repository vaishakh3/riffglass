"""Fit a fine hairline and redistribute cuticle highlights on the existing groom.

All measurements are made once in the head's bind frame. Keep the original
positions, pigments, shadow rays and hair scattering model for both actors.
"""

import numpy as np

from cycles_hair import _in_skin, _ramp, _skin_triangles, _unit
from groom import _families
from parting import _ORIGIN, _RADIUS, _radial
from wave_motion import _weights as _flex_weights


def _longitude(p):
    q = (p - _ORIGIN) / _RADIUS
    return np.arctan2(q[..., 0], -q[..., 1])


def _hairline(actor, skin):
    """Recover the actual leading row of the six original fitted scalp grids."""
    faces = next(part.faces for part in actor.parts if part.name == "HairSections")
    base = np.unique(faces[: 4 * (27 + 24 + 16) * 29])
    rows = base[actor.uvs[base, 1] < 0.006]
    if len(rows) != 140:
        raise ValueError("Expected the six presenter scalp grids")
    p = actor.vertices[rows][:, [0, 2, 1]] * [1, -1, 1]
    p = p[abs(_longitude(p)) < 1.38]
    n = _radial(p)
    depth = _in_skin(p, n, skin)
    if not np.isfinite(depth).all():
        raise ValueError("A front hair guide missed the skin")
    p += depth[:, None] * n
    phi, first = np.unique(_longitude(p), return_index=True)
    keep = np.r_[True, np.diff(phi) > 0.00025]
    p, phi = p[first[keep]], phi[keep]
    normal = _radial(p)
    up = _unit(np.cross(normal, np.gradient(p, axis=0)))
    return np.column_stack((phi, p, up, normal))


def _coords(points, chart):
    """Longitude, signed distance across the hairline and rise from it in mm."""
    phi = _longitude(points)

    def column(i):
        return np.interp(phi, chart[:, 0], chart[:, i])

    d = points - np.stack([column(i) for i in (1, 2, 3)], axis=-1)

    def project(j):
        return 1000 * (d[..., 0] * column(j) + d[..., 1] * column(j + 1) + d[..., 2] * column(j + 2))

    return phi, project(4), project(7)


def _edge(p, chart, arc, thinning, bob):
    """Taper low emerging hairs. Never thin a lock returning from the crown."""
    phi, d, rise = _coords(p, chart)
    fringe = _ramp((d + 7.5) / 2.6) * _ramp((4.6 - d) / 4.65)
    fringe *= _ramp((7.0 - rise) / 4.8)
    fringe *= _ramp((1.22 - abs(phi)) / 0.24)
    fringe *= _ramp((abs(p[..., 0] - 0.0265) - 0.002) / 0.005)
    # Irregular small groups, with less thinning at the bob's open temples.
    along = phi * 70
    tuft = 0.865 + 0.075 * np.sin(0.39 * along + 1.3) + 0.06 * np.cos(0.89 * along - 0.7)
    if bob:
        tuft *= 1 - 0.53 * _ramp((abs(phi) - 0.45) / 0.31)
    influence = np.minimum.accumulate(fringe, axis=1) * _ramp((34 - arc) / 19)
    # Protect both controls of the original rooted segment and the tip.
    # Ease each free end of a thinned stretch without enlarging its support.
    influence *= tuft
    influence[:, [0, 1, -1]] = 0
    neighbors = np.minimum(influence[:, :-2], influence[:, 2:])
    influence[:, 1:-1] = np.minimum(influence[:, 1:-1], 0.60 + neighbors)
    return 1 - thinning * influence


def _weathered(gloss, distance_mm, length_mm, amount):
    """Broaden only polished cuticles on the oldest exposed lengths."""
    # Begin two thirds along the shaft, reaching full wear at five sixths.
    # Protect the first 100 mm of growth even on a short temple wisp.
    age = _ramp(6 * distance_mm / np.maximum(length_mm, 150.0) - 4)
    # Smooth saturation preserves the order of the highlights. At full
    # exposure the gloss approaches 0.60, with unit slope at the join.
    excess = np.maximum(gloss - 0.35, 0.0)
    return gloss - amount * age * (excess - 0.25 * np.tanh(excess / 0.25))


def _finish(p, chart, rng, bob, *, weathering=0.0):
    mm = 1000 * p
    tangent = _unit(np.gradient(mm, axis=1))
    group = _families(mm, tangent)
    n = len(p)

    def tuft():
        return rng.random((group[-1] + 1, 1))[group]

    def strand():
        return rng.uniform(-1, 1, (n, 1))

    arc = np.column_stack((np.zeros(n), np.linalg.norm(np.diff(mm, axis=1), axis=2).cumsum(1)))
    # Keep selected groups at full diameter amid the short fine growth.
    thinning = 0.744 * _ramp((tuft() + 0.14 * strand() - 0.046) / 0.326)
    scale = _edge(p, chart, arc, thinning, bob)
    # Closely aligned shafts share a cuticle angle with a little individual
    # drift. Smooth and weathered lengths respond to the same window light.
    tilt = 0.82 * (2 * tuft() - 1) + 0.18 * strand()
    polish = tuft() + 0.106 * strand()
    phase = 2 * np.pi * tuft() + arc * (0.032 + 0.049 * tuft())
    polish = polish + 0.19 * np.sin(phase + 0.19 * strand())
    gloss = _ramp((polish - 0.50) / 0.52) - 0.30 * _ramp((0.46 - polish) / 0.46)
    if bob and weathering:
        # Use the same free ends as WaveMotion, evaluated once at rest.
        exposed = _flex_weights(p[:, -1]).sum(axis=1, keepdims=True)
        gloss = _weathered(gloss, arc, arc[:, -1:], weathering * exposed)
    return scale, gloss, tilt[:, 0]


def refine(xyz, radius, counts, chart, *, bob, seed=3142026, weathering=0.0):
    """Edit radii in place and return one smoothness per point and tilt per curve."""
    if not 0.0 <= weathering <= 1.0:
        raise ValueError("Expected a weathering amount between 0 and 1")
    starts = np.r_[0, counts.cumsum()[:-1]]
    rng = np.random.default_rng([seed, int(bob)])
    gloss = np.empty(len(radius), dtype="f")
    tilt = np.empty(len(counts), dtype="f")
    for size in np.unique(counts):
        rows = np.flatnonzero(counts == size)
        for start in range(0, len(rows), 512):
            batch = rows[start : start + 512]
            ids = starts[batch, None] + np.arange(size)
            scale, gloss[ids], tilt[batch] = _finish(
                xyz[ids].astype(float), chart, rng, bob, weathering=weathering
            )
            radius[ids] *= scale
    return gloss, tilt


def _settings(bob):
    """Use centred attributes so unavailable data falls back to a dark satin finish."""
    return (
        ("Roughness", "CuticleGloss", 0.354 if bob else 0.328, -0.128 if bob else -0.114),
        ("Radial Roughness", "CuticleGloss", 0.404 if bob else 0.382, -0.112 if bob else -0.106),
        ("Offset", "CuticleTilt", np.deg2rad(3.14), np.deg2rad(2.58)),
    )


def _scatter(material, bob):
    tree = material.node_tree
    hair = next(n for n in tree.nodes if n.bl_idname == "ShaderNodeBsdfHairPrincipled")
    if getattr(hair, "model", "CHIANG") != "CHIANG":
        raise ValueError("Expected the presenter Chiang scattering model")
    attrs = {}
    for key, name, center, gain in _settings(bob):
        slot = hair.inputs[key]
        driver = slot.links[0].from_node
        if driver.operation != "MULTIPLY_ADD":
            raise ValueError("Expected pigment-driven presenter hair")
        if name not in attrs:
            node = tree.nodes.new("ShaderNodeAttribute")
            node.attribute_name = name
            attrs[name] = node.outputs["Fac"]
        tree.links.new(attrs[name], driver.inputs[0])
        driver.inputs[1].default_value = gain
        driver.inputs[2].default_value = center
    if hair.inputs.get("Random Roughness") is not None:
        hair.inputs["Random Roughness"].default_value = 0.044


def finish(fibre, rig, *, bob, weathering=0.0):
    """Run after grooming and before motion. Weathering (0–1) affects only the bob."""
    data = fibre.data
    offsets = np.empty(len(data.curves) + 1, dtype="i")
    data.curve_offset_data.foreach_get("value", offsets)
    counts = np.diff(offsets)
    if not np.any(counts == (37 if bob else 25)):
        raise ValueError("Missing fitted presenter locks")
    xyz = np.empty((offsets[-1], 3), dtype="f")
    radius = np.empty(offsets[-1], dtype="f")
    data.attributes["position"].data.foreach_get("vector", xyz.ravel())
    data.attributes["radius"].data.foreach_get("value", radius)
    chart = _hairline(rig.source.actors["hair"], _skin_triangles(rig))
    gloss, tilt = refine(xyz, radius, counts, chart, bob=bob, weathering=weathering)
    data.attributes["radius"].data.foreach_set("value", radius)
    for key, domain, values in (("CuticleGloss", "POINT", gloss), ("CuticleTilt", "CURVE", tilt)):
        attr = data.attributes.new(name=key, type="FLOAT", domain=domain)
        attr.data.foreach_set("value", values)
    _scatter(data.materials[0], bob)
    data.update_tag()
