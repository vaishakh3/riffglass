"""Calibrate the Cycles brow fibres from fitted portrait cross sections."""

import numpy as np

from brow_fibres import _families
from lashes import _center, _ease, _unit


def profile(model, rings, tip):
    """Read the fitted cross sections in metres. Keep the six-point paths."""
    path = _center(model.vertices.astype(float), rings, tip)
    rng = np.random.default_rng(1579)
    family = _families(1000 * path[:, 0, :2], _unit(path[:, -1, :2] - path[:, 0, :2]), rng)
    body = np.clip(rng.standard_normal(len(path))[family], -1.6, 1.6)

    # The fitted contour already weights the two arches independently.
    # Couple nearby parallel hairs while retaining each original diameter.
    start, end = rings[:, 2, 0], rings[:, 2, 2]
    width = np.linalg.norm(model.vertices[start] - model.vertices[end], axis=1)
    # Fine upright hairs at the bridge, stronger weight across the arch.
    # Estimate the span independently on each side in fitted coordinates.
    x = np.abs(path[:, 2, 0])
    head = np.zeros(len(x))
    for side in (-1, 1):
        ids = side * path[:, 2, 0] > 0
        if np.any(ids):
            lo, hi = np.percentile(x[ids], [1, 99])
            head[ids] = 1 - _ease((x[ids] - lo) / max(0.33 * (hi - lo), 1e-6))
    width = np.clip(width * (1.062 + 0.195 * body - 0.30 * head), 35e-6, 141e-6)
    radius = 0.5 * width[:, None] * [0.63, 1, 0.977, 0.834, 0.45, 0.023]

    # Portrait vertex colours are already linear. Dark strokes still mix
    # warm skin and shaft reflection. Approximate the absorptive colour for
    # the hair BSDF, which adds its own primary reflection. This empirical
    # tint compensates for warm light transmitted from the skin in dark brows.
    rgb = model.colors[rings[:, 3, 0], :3]
    level = rgb @ [0.08, 0.09, 0.12]
    level *= np.exp(-0.46 * body)
    tone = np.clip(level, 0.0015, 0.065)[:, None] * [0.61, 1.03, 1.48]
    return radius, tone


def apply(lash, source):
    """Replace only static attributes. Motion stays with the original groom."""
    brow = lash.groom.brows
    brow.radius, tone = profile(source.actors["brows"], brow.rings, brow.tip)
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
