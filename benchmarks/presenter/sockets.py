"""Artist-set socket placement in the adult presenter rig.

Build coordinates are decimetres, profile parameters are millimetres.
"""

import numpy as np


def _fade(t):
    a = np.clip(t, 0.0, 1.0)
    return a * a * (3.0 - 2.0 * a)


def _influence(head, source):
    """Give the upper and lower lids one affine transform on each side."""
    keys = list(head)
    xyz = 100 * np.array(list(head.values()))
    x, y, z = xyz.T
    a = abs(x)
    # Fade into the glabella, temple, upper cheek and the skin below the
    # brow roots. Stop before the hairline and the brow support triangles.
    top = 731 + 3.95 * _fade((a - 11.6) / 12.6) - 4.54 * _fade((a - 40.3) / 9.1)
    start = 727.55 + 3.75 * _fade((a - 15) / 12.4) * _fade((47.95 - a) / 10.5)
    gate = _fade((z - 88) / 31) * _fade((a - 1.7) / 12.65) * _fade((55 - a) / 12.5)
    gate *= _fade((y - 704) / 17) * _fade((top - y) / (top - start))
    gate[gate < 0.005] = 0
    index = {i: k for k, i in enumerate(keys)}
    rings = [index[i] for eye in ("r-eye", "l-eye") for row in source["rings"][eye][:5] for i in row]
    gate[rings] = 1

    # Relax the transition across adjacent quads. Each internal edge
    # occurs in both directions. Keep both ends of the field pinned.
    q = np.array([[index[i] for i, _ in row] for row in source["f"]])
    u, v = q.ravel(), np.roll(q, 1, axis=1).ravel()
    weights = 1 / np.maximum(np.linalg.norm(xyz[u] - xyz[v], axis=1), 0.8)
    total = np.bincount(u, weights)
    active = (gate > 0) & (gate < 1)
    for _ in range(5):
        mean = np.bincount(u, weights * gate[v]) / total
        gate[active] = 0.35 * gate[active] + 0.65 * mean[active]
    ids = np.flatnonzero(gate > 0)
    return [keys[i] for i in ids], gate[ids, None], np.sign(x[ids])


def fit(head, poses, source, performer):
    """Fit the paired lids before splitting UV seams and constructing the globes."""
    if performer not in ("mira", "ines"):
        raise ValueError("Expected an adult presenter")
    ids, gate, side = _influence(head, source)
    ines = performer == "ines"
    shift = (1.59 - 0.076 * side) if ines else (0.65 + 0.095 * side)
    breadth = (-0.50 + 0.06 * side) if ines else (1.02 - 0.09 * side)
    level = (-0.12 + 0.07 * side) if ines else (0.14 - 0.17 * side)
    slant = (-0.43 + 0.06 * side) if ines else (0.82 + 0.08 * side)
    depth = (0.25 + 0.08 * side) if ines else (-0.50 - 0.09 * side)

    def move(shape):
        # Centre the shear at the original pivot and scale across the
        # canthal width. Keep the *same* influence on every shape so even
        # an interpolated blink maps through one transform per vertex.
        p = np.array([shape[i] for i in ids])
        t = (100 * p[:, 0] * side - 29.03) / 26.74
        dx = side * (shift + breadth * t)
        dy = level + slant * t
        dz = depth - 0.19 * breadth * t
        moved = p + gate * np.column_stack((dx, dy, dz)) / 100
        return {**shape, **dict(zip(ids, moved))}

    return move(head), {key: move(shape) for key, shape in poses.items()}
