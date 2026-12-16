"""Optional soft tissue around the adult jaw. Sculpt distances are millimetres."""

import numpy as np

from throat import _AXIS, _azimuth, _tendon


def _fade(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3 - 2 * t)


def _bell(t, width):
    return np.exp(-((t / width) ** 2))


def sculpt(head, source, performer):
    """Use on the fitted neutral head, before constructing expression targets."""
    if performer not in ("mira", "ines"):
        raise ValueError("Expected a named adult presenter")
    ines = performer == "ines"
    fixed = set(source["neck"])
    for key in ("mouth", "l-eye", "r-eye"):
        fixed.update(i for ring in source["rings"].get(key, ()) for i in ring)
        fixed.update(i for f in source["regions"][key] for i, _ in source["f"][f])
    ids = [i for i, p in head.items() if i not in fixed and 6.27 < p[1] < 7.23 and p[2] > 0.16]
    if not ids:
        return dict(head)
    p = np.array([head[i] for i in ids])
    x, y, z = p.T * 100
    a, side = abs(x), np.tanh(x / 11)

    # Let the rounded lower rim of the ear turn in towards its attachment.
    # Taper out before reaching the ear root, scalp or upper helix.
    lobe = _fade((a - 66) / 11) * _fade((z - 16) / 14) * _fade((62 - z) / 9)
    lobe *= _bell(y - 703, 20) * _fade((723 - y) / 11)

    # Carry the cheek pad down past the zygomatic arch towards the anterior
    # edge of the masseter. Keep the crease beside the mouth undisturbed.
    cheek = _fade((z - 69) / 34) * _fade((713 - y) / 14) * _fade((a - 26) / 21)
    cheek *= _bell(y - 684 - 0.29 * (a - 51) + side, 21) * _bell(a - 54, 23)
    dx = (1.09 if ines else 2.11) * cheek - 1.30 * lobe
    dy = -0.37 * cheek
    dz = (0.39 if ines else 1.18) * cheek

    # The mandibular body slopes down and forwards. Round off its narrow
    # lower edge and keep an asymmetric mental pad in front of the jaw.
    border = _fade((z - 60) / 48) * _fade((a - 15) / 24)
    border *= _fade((y - 627) / 14) * _fade((684 - y) / 16)
    border *= _bell(y - 653 + 0.45 * (z - 93) - 0.42 * side, 23) * _bell(a - 44, 25)
    dx += ((1.52 - 0.19 * side) if ines else (2.65 + 0.16 * side)) * border
    dy -= (0.26 if ines else 0.57) * border
    dz += (0.75 if ines else 1.22) * border
    chin = _fade((z - 89) / 29) * _fade((659 - y) / 21)
    shoulder = chin * _bell(a - 24, 20)
    pad = chin * _bell(x + (1.0 if ines else -0.75), 18)
    dx += (-0.13 if ines else 1.38) * shoulder
    dy += (-0.64 if ines else 0.12) * pad + (0.22 if ines else -0.63) * shoulder
    dz += (0.08 * pad + 0.32 * shoulder) * _bell(y - 639, 14)

    # Let the soft underside continue across the neck material boundary.
    floor = _bell(z - (83 if ines else 86) + 0.40 * (a - 31), 14) * _bell(a - 32, 19)
    floor *= _fade((y - 627) / 6) * _fade((664 - y) / 20)
    dy -= (1.24 if ines else 1.54) * floor
    moved = p + np.column_stack((side * dx, dy, dz)) / 100
    return {**head, **dict(zip(ids, moved))}


def _fascia(a, y):
    # Reduce the sharp sides of the sternocleidomastoid below the jaw.
    # Carry its upper attachment back into the broader side of the neck.
    t = _tendon(a, y)
    band = _fade((y - 5.85) / 0.16) * _fade((6.38 - y) / 0.14)
    delta = -0.016 * _bell(t, 0.20) + 0.005 * _bell(t - 0.36, 0.22)
    delta += 0.004 * _bell(t + 0.23, 0.165)
    upper = _bell(y - 6.34, 0.12) * _bell(abs(a) - 1.10, 0.29)
    lateral = _bell(y - 6.075, 0.108) * _bell(abs(a) - 1.48, 0.40)
    support = 0.016 * upper * _fade((y - 6.18) / 0.16) + (0.013 - 0.004 * np.sin(a)) * lateral
    support *= _fade((y - 5.91) / 0.08) * _fade((6.52 - y) / 0.09)
    return (band * delta + support) * _fade((abs(a) - 0.21) / 0.31)


def neck(part):
    """Adjust both charts identically before fit_neck. Positions here are dm."""
    # The fitted crew binding and shoulders share the neck's low return.
    if part["name"] not in ("Face", "Neck", "OutfitNeck") and not part.get("crew"):
        return part
    p = part["positions"]
    a, y = _azimuth(p), p[:, 1]
    dr = _fascia(a, y)
    if not np.any(dr):
        return part
    h = 1e-5
    da = (_fascia(a + h, y) - _fascia(a - h, y)) / (2 * h)
    dy = (_fascia(a, y + h) - _fascia(a, y - h)) / (2 * h)
    s, c = np.sin(a), np.cos(a)
    r = np.hypot(p[:, 0], p[:, 2] - _AXIS)
    delta = np.column_stack((s * dr, np.zeros_like(y), c * dr))

    def normal(n):
        # Inverse transpose in the radial, tangential and vertical basis.
        radial = s * n[:, 0] + c * n[:, 2]
        tangent = c * n[:, 0] - s * n[:, 2]
        dt = -(dr * tangent + da * radial) / (r + dr)
        q = n + np.column_stack((c * dt, -dy * radial, -s * dt))
        q /= np.linalg.norm(q, axis=1, keepdims=True)
        q[dr == 0] = n[dr == 0]
        return q

    return {
        **part,
        "positions": p + delta,
        "normals": normal(part["normals"]),
        "poses": {tag: v + delta for tag, v in part.get("poses", {}).items()},
        "poseNormals": {tag: normal(v) for tag, v in part.get("poseNormals", {}).items()},
    }
