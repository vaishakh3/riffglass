"""Optional adult portrait proportions. Artistic offsets in millimetres."""

import numpy as np


def _smooth(t):
    u = np.clip(t, 0.0, 1.0)
    return u * u * (3 - 2 * u)


def _bell(t, width):
    return np.exp(-((t / width) ** 2))


def sculpt(head, source, performer):
    """Shape the resting face before deriving the expression targets."""
    if performer not in ("mira", "ines"):
        raise ValueError("Expected a named adult presenter")
    ines = performer == "ines"
    fixed = {11711, 5096}  # Alar landmarks on the two outer wings of the nose.
    for key in ("neck", "mouth", "l-eye", "r-eye"):
        fixed.update(i for f in source["regions"][key] for i, _ in source["f"][f])
        fixed.update(i for ring in source["rings"].get(key, ()) for i in ring)
    ids = [i for i, p in head.items() if i not in fixed and p[1] < 7.13 and p[2] > 0.65]
    if not ids:
        return dict(head)
    p = np.array([head[i] for i in ids])
    x, y, z = 100 * p.T
    a, side = abs(x), np.tanh(x / 12)
    # Fade along the jaw's rising underside, clear of the ears and throat.
    limit = np.maximum(65, 93 - 1.55 * (y - 633))
    gain = _smooth((z - limit) / 20) * _smooth((713 - y) / 11)
    # Keep the central muzzle and the alar hinge clear of the cheek lift.
    centre = _smooth((46 - a) / 15) * _smooth((y - 642) / 12)
    centre *= 1 - _smooth((y - 681) / 14) * _smooth((a - 18) / 8)
    gain *= 1 - centre

    # Carry the outer cheek down the ramus, then turn in under the chin.
    # Mira's cheek falls farther into the hollow. Inés has a fuller angle.
    arch = _bell(y - 663 + 0.38 * (z - 86) - side, 24) * _bell(a - 49, 23)
    arch *= _bell(z - 91, 48)
    dx = side * ((-0.92 + 0.33 * side) if ines else (4.11 - 0.69 * side)) * arch
    dy = ((0.44 - 0.55 * side) if ines else (-1.27 + 0.26 * side)) * arch
    dz = (0.24 if ines else 0.92) * arch

    # Let the mental pad project above the submental plane. Do not carry
    # the corners of the mouth down when changing the chin length.
    chin = _smooth((658 - y) / 14) * _smooth((z - 94) / 26)
    tip = chin * _bell(x + (1.4 if ines else -1.0), 24)
    shoulder = chin * _bell(a - (26 if ines else 21), 17)
    dx += (0.51 if ines else -0.40) * tip + side * (-1.66 if ines else 2.10) * shoulder
    dy += (-1.62 if ines else 1.32) * tip + (0.41 if ines else -0.35) * shoulder
    dz += (1.69 if ines else -0.82) * tip * _bell(y - 642, 10)

    # Across the oblique cheek slope the pad nearer the nose turns
    # forward. The lower pad carries less strongly on the raised side.
    crest = _bell(y - 699 - 0.16 * (a - 39) + side, 14) * _bell(a - 46, 20)
    hollow = _bell(y - 680 + 0.29 * (a - 41), 16) * _bell(a - 46, 21)
    medial = _bell(y - 695 - 0.23 * (a - 31), 12) * _bell(a - 31, 14)
    dx += side * ((0.38 if ines else -1.43) * crest + (-0.44 if ines else 1.11) * hollow)
    dy += ((0.73 + 0.47 * side) if ines else (-1.32 - 0.51 * side)) * crest
    dz += (0.61 if ines else -1.96) * crest + (1.47 if ines else 0.45) * medial
    dz += ((-0.92 + 0.29 * side) if ines else (1.89 - 0.52 * side)) * hollow
    q = p + gain[:, None] * np.column_stack((dx, dy, dz)) / 100
    return {**head, **dict(zip(ids, q))}


def _profile(y):
    # A smooth rise from the shoulders and a return below the jaw.
    rise = _smooth((y - 5.06) / 0.68)
    return rise * _smooth((6.265 - y) / 0.38)


def _fit(part, width, lift):
    # Warp both charts after UV layout. Below the jaw only the neck
    # and clothing move. All seams use the same rest-space field.
    p = part["positions"]
    x, y, _ = p.T
    u = _profile(y)
    if not np.any(u):
        return part
    h = 1.0e-4
    du = (_profile(y + h) - _profile(y - h)) / (2 * h)
    side = np.tanh(x / 0.77)
    dx = width * 0.77 * side
    delta = np.column_stack((dx * u, lift * u, np.zeros_like(u)))

    def normal(n):
        # Inverse transpose of the triangular Jacobian.
        q = n.astype(float, copy=True)
        q[:, 0] /= 1 + width * u * (1 - side**2)
        q[:, 1] = (q[:, 1] - dx * du * q[:, 0]) / (1 + lift * du)
        q /= np.linalg.norm(q, axis=1, keepdims=True)
        q[u == 0] = n[u == 0]
        return q

    return {
        **part,
        "positions": p + delta,
        "normals": normal(part["normals"]),
        "poses": {tag: v + delta for tag, v in part.get("poses", {}).items()},
        "poseNormals": {tag: normal(v) for tag, v in part.get("poseNormals", {}).items()},
    }


def fit_neck(parts, performer):
    """Use for the textured neck and each garment after posing the shoulders."""
    width, lift = {"mira": (0.074, 0.064), "ines": (0.090, 0.078)}[performer]
    return [_fit(part, width, lift) for part in parts]
