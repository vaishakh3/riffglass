"""A separate adult portrait in Mira's rig space. Coordinates in millimetres."""

import numpy as np


def ines(points):
    x, y, z = np.asarray(list(points.values())).T * 100
    a, side = np.abs(x), np.sign(x)

    def bell(d, r):
        return np.exp(-((d / r) ** 2))

    def box(cx, cy, sx, sy):
        return bell(a - cx, sx) * bell(y - cy, sy)

    def blend(t):
        t = np.clip(t, 0, 1)
        return t * t * (3 - 2 * t)

    front = blend((z - 82) / 29)
    lower = blend((715 - y) / 12) * front
    # Widen the lower face, change the angle of the jaw and give the
    # cheek an asymmetric rise. Preserve the neck cut, brow roots and
    # outer scalp so costume seams and the hair part stay in place.
    dx = side * ((2.8 - 0.63 * side) * box(43, 657, 24, 28) - 1.35 * box(42, 706, 17, 15)) * lower
    dy = (1.11 - side * 1.2) * box(32, 699, 22, 14) * lower
    dz = (2.56 + 0.31 * side) * box(44, 693, 21, 19) * lower
    chin = blend((660 - y) / 22) * box(0.0, 636, 27, 16) * front
    dx += side * 1.12 * box(25, 645, 13, 17) * front - 1.42 * chin
    dy += 1.32 * chin
    dz += 0.38 * chin - 0.44 * box(13, 654, 18, 9) * front
    # A shorter, broader nose, with a small change of direction at the tip.
    nose = blend((z - 134) / 10)
    ridge = box(0, 712, 9.2, 17) * nose
    wing = box(12, 695, 7.8, 7.6) * nose
    tip = box(0, 699, 9.1, 9.2) * blend((z - 144) / 8)
    dx += side * (2.12 * wing + 1.47 * ridge * blend(a / 6)) - 1.08 * tip
    dy += 1.57 * wing + 2.22 * tip
    dz -= 1.67 * ridge + 2.22 * tip + 0.33 * wing
    # Extend both lip edges equally and increase lower-lip projection.
    cheek = box(22, 669, 16, 13) * blend((z - 110) / 15)
    dx += side * 1.34 * cheek
    dy -= (0.96 - 0.13 * side) * cheek
    dz += 1.82 * box(0.0, 662, 15, 6.5) * blend((z - 137) / 6)
    dz += 1.14 * box(6.3, 673, 13, 4.5) * blend((z - 139) / 6)
    return dict(zip(points, np.stack([x + dx, y + dy, z + dz], axis=1) / 100))
