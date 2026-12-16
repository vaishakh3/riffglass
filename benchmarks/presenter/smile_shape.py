"""Optional smile correction in millimetres, applied before the cheek split."""

import numpy as np


def _fade(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def _patch(u, v, width, height):
    return np.exp(-((u / width) ** 2 + (v / height) ** 2))


def sculpt(head, poses, source, performer):
    """Return the existing targets with a new full smile on the same vertices."""
    if performer not in ("mira", "ines"):
        raise ValueError("Expected a named adult presenter")
    ines = performer == "ines"
    smile = poses["smile"]
    rings = source["rings"]
    fixed = set(source["neck"]) | {558, 575, 592, 5096, 11711}
    for name in ("neck", "l-eye", "r-eye"):
        fixed.update(i for f in source["regions"][name] for i, _ in source["f"][f])
        fixed.update(i for row in rings.get(name, ()) for i in row)
    ids = [
        i for i, (x, y, z) in head.items()
        if i not in fixed and 0.11 < abs(x) < 0.64 and 6.38 < y < 7.20 and z > 0.94
    ]
    # Work on the pulled smile. The outer lip and adjacent cheek are
    # compressed here, so a short rest-space falloff could fold them over.
    points = np.array([smile[i] for i in ids])
    x, y, z = 100 * points.T
    a, side = abs(x), np.sign(x)
    left, right = 100 * np.array([smile[rings["mouth"][4][k]] for k in (0, 14)])
    cx = np.where(x < 0, -left[0], right[0])
    cy = np.where(x < 0, left[1], right[1])
    u, v = a - cx, y - cy

    # Very small cells meet at each lip tip. Carry them together even
    # when the open and wide targets stretch the neighbouring surfaces.
    hold = _fade((3.4 - np.hypot(u, v)) / 2.55) * _fade((z - 127) / 2.5)
    u, v = u * (1 - hold), v * (1 - hold)
    # Turn both margins and the nearby wet lining around one pocket. A
    # shallower counter-roll on the lip and cheek keeps the return rounded.
    rim = _fade((a - 12.5) / (cx - 15.5)) * _fade((z - 101) / 14)
    rim *= _fade((24 - abs(v)) / 7)
    # The folded lining travels as a broad patch. Introduce curvature
    # gradually towards the outer rim, clear of the deepest folds.
    dry = _fade((z - 124) / 6.5)
    dry += hold * (1 - dry)
    wet = 0.74 * rim * (1 - dry) * _fade((22 - abs(u)) / 11)
    reach = wet + rim * dry * _patch(u, v, 10, 9)
    turn = wet + rim * dry * _patch(u - 0.9, v - 0.3, 5.7, 5.5)
    roll = rim * _patch(u + 5.6, v + 1.8, 4.9, 5) * _fade((z - 129) / 5)
    wing = rim * dry * _patch(u - 7.2, v - 2.8, 5.7, 8)
    # Mira retains the higher left corner. Inés spreads more evenly.
    pinch = rim * dry * _patch(u + 0.7, v - 0.3, 3.8, 3.8)
    dx = -(0.70 if ines else 1.52) * reach - 0.32 * turn - 0.50 * pinch
    dy = ((-0.16 + 1.66 * side) if ines else (-0.68 + 0.24 * side)) * reach
    # Ease the pointed ends open on an oblique axis just inside each corner.
    curve = rim * dry * _patch(u + 2, v + 0.5, 4.8, 4.3)
    dy += 0.34 * (v - 0.30 * u) * curve + (0.61 if ines else 0.19) * roll
    dz = -(2.46 if ines else 2.29) * turn + 0.76 * roll + 0.44 * wing

    # Malar lift stacks tissue under the lower lid. Stop before the
    # support rings and keep the oral lining independent of the pad.
    inside = {i for f in source["regions"]["mouth"] for i, _ in source["f"][f]}
    skin = np.array([i not in inside for i in ids])
    front = skin * _fade((z - 102) / 20) * _fade((a - 15) / 10) * _fade((62 - a) / 11)
    front *= _fade((720 - y) / 8) * _fade((v - 2.5) / 10)
    crest = 702.5 + 0.17 * (a - 34) + 0.8 * side
    pad = front * _patch(a - (35 if ines else 31), y - crest, 16.5, 13.8)
    arc = 714.3 + 0.014 * (a - 29) ** 2
    lower = front * _patch(a - 32, y - arc, 14.8, 5.8)
    slope = front * _patch(a - 39, y - 685 + 0.26 * (a - 39), 14, 12)
    dx += -0.59 * pad - 0.18 * lower + 0.51 * slope
    dy += ((1.55 + 0.18 * side) if ines else (1.93 - 0.27 * side)) * pad + 0.86 * lower
    dz += ((1.48 + 0.21 * side) if ines else (1.72 - 0.22 * side)) * pad + 0.90 * lower - 0.48 * slope
    points += np.column_stack((side * dx, dy, dz)) / 100
    return dict(poses, smile={**smile, **dict(zip(ids, points))})
