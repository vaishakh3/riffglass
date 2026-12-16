"""Soften the baked colour casts in the unobserved ears and throat of an adult portrait."""

import numpy as np
from scipy.ndimage import distance_transform_edt, zoom

from complexion import samples
from .pinna import absorption
from .texture import CODES, _LINEAR, _encode, _smooth

METHOD = "procedural-periphery/v3"


def _shadow(skin):
    # The darker swatch lost more red in the softbox shadow than at the
    # cheek. Bound this colour prior outside the tested swatch range.
    return 1 - _smooth(skin[0], _LINEAR[118], _LINEAR[178])


def _pinna(face, coverage, skin):
    # The stock presenter compresses both ears into the UV borders. Derive
    # coverage from the donor surface, including the same gutter dilation
    # as the original bake. Coordinates in the rig are decimetres.
    x, y, z = samples(face["uv"], face["triangles"], face["positions"]) * 100
    ear = _smooth(abs(x), 59, 68) * _smooth(z, 11, 28) * (1 - _smooth(z, 61, 76))
    ear *= _smooth(y, 667, 687) * (1 - _smooth(y, 740, 758))
    # Keep some of the original vascular colour around the upper rim.
    # These are surface coordinates, so the warmth follows head motion.
    weight = ear * (0.66 + 0.13 * _smooth(abs(x), 66, 78))
    weight *= 1 - 0.24 * _smooth(y, 722, 744)
    if weight.shape != coverage.shape:
        weight = zoom(weight, 2, order=1, mode="nearest", grid_mode=True)
    keep = (weight > 0) & (coverage == CODES["procedural"])
    color = face["texture"]
    before = _LINEAR[color[keep, :3]]
    shadow = _shadow(skin)
    target = skin * [1.39 + 0.34 * shadow, 1.18, 1.14]
    target += (skin[0] - skin) * [0, 0.47, 0.32 - 0.049 * shadow]
    mixed = before + weight[keep, None] * (target.clip(0, 1) - before)
    folds = absorption(face, coverage.shape)[keep, None]
    after = _encode(mixed * np.exp(-folds * [1.29, 1.84, 1.78]))
    changed = np.any(after != color[keep, :3], axis=1)
    color[keep, :3] = after
    return int(changed.sum())


def _throat(texture, skin):
    # Both primitives use the same cylindrical UVs. Use the same fade over
    # the donor seam and leave the upper join with the head untouched.
    h, w = texture.shape[:2]
    v, u = np.mgrid[:h, :w] + 0.5
    y = 674 - 130 * v / h
    a = 2 * np.pi * (u / w - 0.5)
    side = np.sin(a) ** 2
    weight = (1 - _smooth(y, 615, 626)) * (0.58 + 0.42 * side)
    # Reduce the red cast under the chin and near the collar while keeping
    # moles, crease shadows and contact with the garment in the original UVs.
    c = _LINEAR[texture]
    shadow = _shadow(skin)
    tone = c + (c[..., :1] - c) * [0, 0.29, 0.20]
    tone *= 1 + 0.07 * side[..., None]
    tone *= [1 + 0.43 * shadow, 1 + 0.09 * shadow, 1 - 0.13 * shadow]
    return _encode(c + weight[..., None] * (tone - c))


def _join(part, other, swatch, coverage=None):
    """Feather only the procedural texels at the head-to-throat UV cut."""
    # Retain both copies of the nape seam. Only boundary edges shared with
    # the other material participate, excluding internal quad diagonals.
    points = set(map(tuple, other["positions"]))
    shared = np.array([tuple(p) in points for p in part["positions"]])
    tri = part["triangles"]
    edges = np.column_stack((tri.ravel(), np.roll(tri, -1, axis=1).ravel()))
    cut = np.sort(edges[shared[edges].all(axis=1)], axis=1)
    edge, count = np.unique(cut, axis=0, return_counts=True)
    border = edge[count == 1]
    if len(border) != 48:
        raise ValueError("Expected the 48-edge junction of the face and upper neck")
    color = part["texture"]
    h, w = color.shape[:2]
    a, b = (part["uv"][border] * [w, h]).transpose(1, 0, 2)
    # Trace each edge at least twice per texel. Both bilinear footprints
    # sample the same swatch, with a soft return into the existing maps.
    steps = int(np.ceil(2 * np.linalg.norm(a - b, axis=1).max())) + 1
    u, v = np.floor(np.linspace(a, b, steps)).astype(int).T
    lo, hi = max(0, v.min() - 6), min(h, v.max() + 7)
    field = np.ones((hi - lo, w), dtype=bool)
    field[v.clip(lo, hi - 1) - lo, u.clip(0, w - 1)] = False
    color = color[lo:hi]
    weight = 1 - _smooth(distance_transform_edt(field), 1.5, 5.5)
    keep = weight > 0
    if coverage is not None:
        keep &= coverage[lo:hi] == CODES["procedural"]
    before = _LINEAR[color[keep, :3]]
    after = _encode(before + weight[keep, None] * (swatch - before))
    changed = np.any(after != color[keep, :3], axis=1)
    color[keep, :3] = after
    return int(changed.sum())


def finish(kits, coverage, skin):
    """Adjust fallback after transfer, leaving the source anchor and observations unchanged."""
    tint = _LINEAR[np.frombuffer(bytes.fromhex(skin.lstrip("#")), dtype=np.uint8)]
    face, upper = kits["face"][:2]
    lower = kits["outfit"][0]
    count = _pinna(face, coverage, tint)
    # throat._maps is cached and its arrays are shared with stock takes.
    for part in (upper, lower):
        part["texture"] = _throat(part["texture"], tint)
    seam = _join(face, upper, tint, coverage) + _join(upper, face, tint)
    return dict(method=METHOD, proceduralEarTexels=count, proceduralSeamTexels=seam)
