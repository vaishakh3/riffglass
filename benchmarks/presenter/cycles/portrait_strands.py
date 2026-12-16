"""Calibrate the Cycles brow fibres from fitted portrait cross sections."""

import numpy as np

from lashes import _center, _ease, _unit


def _crowding(path, width, across):
    """Estimate local shaft coverage and transverse separation in mm."""
    # Deposit each intermediate cross section's width times half the length
    # of each adjacent segment. The two middle controls carry most of the
    # visible shaft. Fit in rest space once so the pattern survives a turn.
    segment = np.linalg.norm(np.diff(path, axis=1), axis=2)
    area = 0.5 * (segment[:, :-1] + segment[:, 1:]) * width[:, None] * [1, 1, 0.88, 0.5]
    centres = path[:, 1:5].reshape(-1, 3)
    sigma = 0.68
    density = np.zeros(len(path))
    separation = np.zeros_like(density)
    # Limit peak memory with a small set of queries per block. The smoothing
    # length is fixed in physical units, independent of portrait resolution.
    for i in (2, 3):
        for start in range(0, len(path), 64):
            part = slice(start, start + 64)
            delta = path[part, None, i] - centres
            d2 = np.einsum("ijk,ijk->ij", delta, delta)
            weights = np.exp(d2 * (-0.5 / sigma**2)) * area.ravel() / (2 * np.pi * sigma**2)
            total = weights.sum(axis=1)
            drift = np.einsum("ij,ijk,ik->i", weights, delta, across[part, i])
            density[part] += 0.5 * total
            separation[part] += 0.5 * drift / np.maximum(total, 0.25)
    return density, separation


def _calibrate(model, rings, tip):
    """Read the fitted guides. All spatial calculations below use millimetres."""
    path = 1000 * _center(model.vertices.astype(float), rings, tip)
    cross = model.vertices[rings[:, :, 0]] - model.vertices[rings[:, :, 2]]
    width = np.linalg.norm(cross[:, 2], axis=1) * 1000
    across = _unit(cross)
    n = len(path)
    # Near the bridge, the upright fan follows a different growth direction
    # from the outer arch. Keep the two original silhouettes independent.
    sign = np.sign(path[:, 2, 0])
    head, tail, offset, density = np.zeros((4, n))
    for side in (-1, 1):
        ids = sign == side
        if not np.any(ids):
            continue
        x = side * path[ids, 2, 0]
        lo, hi = np.percentile(x, [1, 99])
        u = (x - lo) / max(hi - lo, 1e-6)
        head[ids] = 1 - _ease(u / 0.35)
        tail[ids] = _ease((u - 0.42) / 0.42)
        density[ids], offset[ids] = _crowding(path[ids], width[ids], across[ids])
    crowd = _ease((density - 0.82) / 1.35)
    rim = _ease((0.8 - density) / 0.55)
    rng = np.random.default_rng(7031)
    z = np.clip(rng.standard_normal(n), -1.75, 1.75)

    # Increase coverage where lighter, more neutral shafts previously let
    # too much orange skin show through. This is an empirical calibration of
    # the dark-brow guide's linear colours under the portrait studio light.
    rgb = model.colors[rings[:, 3, 0], :3]
    ratio = rgb[:, 2] / np.maximum(rgb[:, 0], 1e-6)
    # An achromatic or blue cast provides no evidence of warm skin bleed.
    neutral = _ease((ratio - 0.24) / 0.29) * (1 - _ease((ratio - 0.88) / 0.12))
    factor = (
        1.15
        - 0.42 * crowd
        - 0.28 * head
        + 0.34 * neutral
        + 0.21 * neutral * head
        + 0.12 * z
        + 0.054 * tail
    )
    diameter = np.clip(width * factor, 0.033, 0.141)
    radius = 0.5e-3 * diameter[:, None] * [0.55, 1, 0.935, 0.78, 0.44, 0.024]
    radius *= 1 + neutral[:, None] * [0.36, 0, 0.034, 0.17, 0.24, 0.09]
    level = rgb @ [0.08, 0.09, 0.12]
    level *= np.exp(-0.21 * z - 0.45 * neutral + 0.43 * crowd + 0.24 * rim)
    tone = np.clip(level, 0.0015, 0.064)[:, None] * [0.76, 1.1, 1.35]

    # Separate overlapping neighbours on their own moving transverse axes.
    # _Brows multiplies by u**1.38, so the root stays exactly in its original
    # socket. Ease the offset towards the middle of the shaft and limit tips.
    twist = np.clip(rng.standard_normal(n), -1.7, 1.7)
    shift = sign * (head * 0.93 + tail * 0.2) + offset * 0.95
    shift += twist * (0.39 + 0.42 * crowd)
    flex = np.clip(rng.standard_normal(n), -1.7, 1.7) * 0.41
    u = np.array([0.0, 0.12, 0.34, 0.61, 0.84, 1])
    sweep = np.clip(shift[:, None] + flex[:, None] * (1 - u), -1.55, 1.55)
    side = 0.001 * (sweep / (u[None, :] + 0.13) ** 0.93)[..., None]
    return radius, tone, side


def profile(model, rings, tip):
    """Return fitted radii and linear hair colours without modifying the groom."""
    return _calibrate(model, rings, tip)[:2]


def fit(brow, model):
    """Configure a fresh portrait groom once, before evaluating the first pose."""
    brow.radius, tone, brow.side = _calibrate(model, brow.rings, brow.tip)
    # A small additional lift keeps the offset shafts above the brow ridge.
    brow.lift += 0.00015
    return tone


def apply(lash, source):
    """Set up the portrait material and groom in the same bind pose."""
    brow = lash.groom.brows
    tone = fit(brow, source.actors["brows"])
    data = lash.brows.data
    data.attributes["radius"].data.foreach_set("value", np.ascontiguousarray(brow.radius, "f").ravel())
    color = data.attributes.new(name="PortraitBrow", type="FLOAT_COLOR", domain="CURVE")
    rgba = np.column_stack((tone, np.ones(len(tone))))
    color.data.foreach_set("color", np.ascontiguousarray(rgba, "f").ravel())
    tree = data.materials[0].node_tree
    hair = next(n for n in tree.nodes if n.bl_idname == "ShaderNodeBsdfHairPrincipled")
    hair.parametrization = "COLOR"
    value = tree.nodes.new("ShaderNodeAttribute")
    value.attribute_name = color.name
    tree.links.new(value.outputs["Color"], hair.inputs["Color"])
    data.update_tag()
