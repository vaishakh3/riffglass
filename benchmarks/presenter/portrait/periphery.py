"""Soften the baked colour casts in the unobserved ears and throat of an adult portrait."""

import numpy as np
from scipy.ndimage import zoom

from complexion import samples
from .texture import CODES, _LINEAR, _encode, _smooth

METHOD = "procedural-periphery/v1"


def _pinna(face, coverage, skin):
    # The stock presenter compresses both ears into the UV borders. Derive
    # coverage from the donor surface, including the same gutter dilation
    # as the original bake. Coordinates in the rig are decimetres.
    x, y, z = samples(face["uv"], face["triangles"], face["positions"]) * 100
    ear = _smooth(abs(x), 59, 68) * _smooth(z, 11, 28) * (1 - _smooth(z, 61, 76))
    ear *= _smooth(y, 667, 687) * (1 - _smooth(y, 740, 758))
    # Retain a little more of the existing flush in the concha. Its folds
    # still cast real shadows and the outer helix should catch the light.
    weight = ear * (0.70 + 0.18 * _smooth(abs(x), 66, 78))
    if weight.shape != coverage.shape:
        weight = zoom(weight, 2, order=1, mode="nearest", grid_mode=True)
    keep = (weight > 0) & (coverage == CODES["procedural"])
    color = face["texture"]
    before = _LINEAR[color[keep, :3]]
    target = skin * 1.12 + (skin[0] - skin) * [0, 0.45, 0.32]
    after = _encode(before + weight[keep, None] * (target.clip(0, 1) - before))
    changed = np.any(after != color[keep, :3], axis=1)
    color[keep, :3] = after
    return int(changed.sum())


def _throat(texture):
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
    tone = c + (c[..., :1] - c) * [0, 0.29, 0.20]
    tone *= 1 + 0.07 * side[..., None]
    return _encode(c + weight[..., None] * (tone - c))


def finish(kits, coverage, skin):
    """Adjust fallback after transfer, leaving the source anchor and observations unchanged."""
    tint = _LINEAR[np.frombuffer(bytes.fromhex(skin.lstrip("#")), dtype=np.uint8)]
    face, upper = kits["face"][:2]
    lower = kits["outfit"][0]
    count = _pinna(face, coverage, tint)
    # throat._maps is cached and its arrays are shared with stock takes.
    for part in (upper, lower):
        part["texture"] = _throat(part["texture"])
    return dict(method=METHOD, proceduralEarTexels=count)
