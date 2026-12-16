"""Optional nasal cartilage and upper lip sculpt on the fitted adult portrait."""

import numpy as np


def _fade(t):
    u = np.clip(t, 0, 1)
    return u * u * (3 - 2 * u)


def sculpt(head, source, performer):
    """Work in millimetres on the neutral head, before expression targets."""
    if performer not in ("mira", "ines"):
        raise ValueError("Expected a named adult presenter")
    ines = performer == "ines"
    fixed = set(source["neck"])
    for key in ("mouth", "l-eye", "r-eye"):
        fixed.update(i for ring in source["rings"][key] for i in ring)
        fixed.update(i for f in source["regions"][key] for i, _ in source["f"][f])
    ids = [
        i
        for i, (x, y, z) in head.items()
        if i not in fixed and abs(x) < 0.28 and 6.79 < y < 7.16 and z > 1.30
    ]
    if not ids:
        return dict(head)
    p = np.array([head[i] for i in ids])
    points = p * 100
    x, y, z = points.T
    weight = _fade((28 - abs(x)) / 8) * _fade((z - 130) / 6)
    weight *= _fade((y - 679) / 4) * _fade((716 - y) / 7)
    delta = np.zeros_like(points)

    def pad(anchor, widths, offset=(0, 0, 0)):
        d = (points - 100 * head[anchor] - offset) / widths
        return np.exp(-np.sum(d * d, axis=1))

    # Let the bridge flatten a little before rounding over the tip. Inés
    # has a shorter dome with a wide, high rim. Turn the tip down and
    # bring it forward as a unit, retaining the two distinct tip lobules.
    bridge = pad(292, (6.0, 5.4, 6.3), (0, 1.6, 0))
    dome = pad(298, (9.3 if ines else 8.2, 7.3, 8.1))
    delta[:, 1] -= (1.48 if ines else 0.37) * dome
    delta[:, 2] += (1.77 if ines else 0.22) * dome - (0.55 if ines else 0.73) * bridge

    for side, tip, slope, wing, front, back, vault, cheek, column in (
        (-1, 297, 5051, 5096, 368, 5056, 396, 5140, 5139),
        (+1, 7064, 11669, 11711, 7128, 11673, 7156, 11754, 11753),
    ):
        # A shallow trough divides the dome from the alar wing. Avoid
        # extending the trough to the rim, which would pinch the opening.
        lobe = pad(tip, (3.0, 4.6, 4.3), (0.8 * side, 0.2, 0))
        groove = pad(slope, (3.7, 4.1, 5.2), (0.2 * side, 0.8, 0))
        delta[:, 0] += side * (-0.26 if ines else 0.49) * lobe
        delta[:, 2] += (0.18 if ines else 0.56) * lobe - (0.86 if ines else 0.62) * groove

        # Follow the free margin back to its attachment. Round the outer
        # wall, drop the high anterior edge and raise the lining behind it.
        ala = pad(wing, (4.8, 5.1, 5.9), (0, 0, -1.6))
        rim = pad(front, (4.6, 4.7, 4.9))
        root = pad(back, (3.3, 3.9, 3.8))
        roof = pad(vault, (3.1, 4.0, 4.5), (0, 0, 0.4))
        delta[:, 0] += side * ((-0.38 if ines else 0.94) * ala + 0.51 * root)
        delta[:, 1] += 0.84 * roof - (0.68 if ines else 0.29) * ala - (0.62 if ines else 0.41) * rim
        delta[:, 2] += (0.45 if ines else 0.74) * ala - (0.34 if ines else 0.08) * rim
        delta[:, 2] += 1.16 * pad(cheek, (5.4, 9.4, 5.4), (2.5 * side, -2.0, 0))
        delta[:, 2] += 0.54 * pad(column, (2.7, 4.8, 3.4))

    # Flatten the angle of the columella into the upper lip while retaining
    # a central channel between the two philtral columns.
    base = pad(318, (4.7, 4.4, 4.4))
    lower = pad(308, (11.8 if ines else 5.0, 5.2, 5.9))
    delta[:, 1] += 0.35 * base - (0.80 if ines else 0.45) * lower
    delta[:, 2] -= (0.83 if ines else 0.62) * base
    moved = p + weight[:, None] * delta / 100
    return {**head, **dict(zip(ids, moved))}
