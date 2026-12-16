"""A single lateral adjustment for the adult throat and its fitted pullover."""

import numpy as np


def _ramp(t):
    s = np.clip(t, 0, 1)
    return s * s * (3 - 2 * s)


def _field(x, y, z):
    # Keep the forward mandible fixed, and blend into both the lower
    # mastoid and the upper trapezius, including the narrow sweater band.
    weight = _ramp((y - 562) / 46) * _ramp((662 - y) / 31)
    weight *= _ramp((84 - z) / 28) * _ramp((98 - abs(x)) / 46)
    weight *= _ramp((z + 14) / 30)
    return np.tanh(x / 43) * weight / np.tanh(1)


def adjust(part, width):
    """Spread each side by approximately width mm after posing the shoulders."""
    if width == 0 or (
        part["name"] not in ("Neck", "Face") and not part["name"].startswith("Outfit")
    ):
        return part
    p = part["positions"]
    x, y, z = p.T * 100
    dx = width * _field(x, y, z)
    if not np.any(dx):
        return part
    # The deformation changes x alone. Apply the inverse transpose of
    # the triangular Jacobian to normals in each of the rest poses.
    h = 0.01

    def slope(i):
        a, b = [x, y, z], [x, y, z]
        a[i] = a[i] + h
        b[i] = b[i] - h
        return width * (_field(*a) - _field(*b)) / (2 * h)

    u, v, w = (slope(i) for i in range(3))
    offset = np.column_stack((dx / 100, np.zeros((len(x), 2))))
    fixed = (u == 0) & (v == 0) & (w == 0)

    def normal(n):
        q = n.copy()
        q[:, 0] /= 1 + u
        q[:, 1] -= q[:, 0] * v
        q[:, 2] -= q[:, 0] * w
        q /= np.linalg.norm(q, axis=1, keepdims=True)
        q[fixed] = n[fixed]
        return q

    return {
        **part,
        "positions": p + offset,
        "normals": normal(part["normals"]),
        "poses": {tag: pos + offset for tag, pos in part.get("poses", {}).items()},
        "poseNormals": {tag: normal(n) for tag, n in part.get("poseNormals", {}).items()},
    }
