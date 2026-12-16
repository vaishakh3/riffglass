"""Identity-specific bind sculpt in the original adult portrait topology.

The builder stores coordinates in decimetres. All anatomical widths and
offsets below are millimetres in the head's own axes, with +Z forward.
"""

from math import exp, tanh


def _fade(t):
    u = min(1.0, max(0.0, t))
    return u * u * (3.0 - 2.0 * u)


def _bell(t, width):
    return exp(-((t / width) ** 2))


def _shift(x, y, z, ines):
    a = abs(x)
    s = tanh(x / 12.0)
    dx = dy = dz = 0.0

    # The angle turns into the body of the mandible on a descending
    # diagonal. Carry its width into the masseter and under the ramus.
    if y < 697:
        angle = _bell(a - 49, 24) * _bell(y - 661 + 0.32 * (z - 78), 25)
        angle *= _bell(z - 81, 39) * _fade((z - 33) / 25) * _fade((y - 627) / 16)
        angle *= _fade((697 - y) / 15) * _fade((68 - a) / 9)
        dx += s * ((4.34 - 0.48 * s) if ines else (-3.52 + 0.34 * s)) * angle
        dy += ((-1.63 + 0.78 * s) if ines else (1.35 + 0.52 * s)) * angle
        dz += (0.79 if ines else -0.55) * angle

    if y < 658:
        # The two mental pads flank an off-centre hollow. Change the
        # length of the symphysis without drawing the lower lip with it.
        front = _fade((z - 78) / 33) * _fade((659 - y) / 18) * _fade((y - 622) / 9)
        apex = front * _bell(x + (0.6 if ines else -0.8), 25)
        shoulder = front * _bell(a - 24, 15)
        dx += (-0.58 if ines else 0.72) * apex + s * (2.56 if ines else -1.98) * shoulder
        dy += (1.54 if ines else -3.28) * apex + (-0.86 if ines else 0.39) * shoulder
        dz += (-0.74 if ines else 1.39) * apex * _bell(y - 640, 16)
        pad = (0.47 - 0.08 * s) * _bell(a - 9.3, 6.8)
        pit = (0.62 if ines else 0.28) * _bell(x + (0.81 if ines else -1.06), 4.1)
        dz += (pad - pit) * front * _bell(y - 643, 6.2)

        # Blend into the paired neck tendons above the analytic collar
        # surface. Preserve the exact lower seam, including its normals.
        throat = _fade((y - 627) / 10) * _fade((658 - y) / 17) * _fade((z - 21) / 22)
        line = _bell(z - 53, 22) * _bell(a - 36, 14)
        dx += s * ((1.49 - 0.24 * s) if ines else (-1.23 + 0.22 * s)) * throat * line
        hyoid = throat * _bell(z - 82, 16) * _bell(x - 1.5, 29)
        dy += (-0.83 if ines else 0.72) * hyoid
        dz += (0.93 if ines else -1.26) * hyoid

    if y > 647 and a > 16 and z > 67:
        # A high, sloping cheekbone on Mira. Inés carries more of the
        # volume below it and forward of the masseter. Offset the planes
        # on either side to vary the light caught during a turn.
        cheek = _fade((a - 16) / 14) * _fade((z - 67) / 29) * _fade((y - 647) / 15)
        cheek *= _fade((717 - y) / 10) * _fade((69 - a) / 11)
        malar = cheek * _bell(a - 44, 20) * _bell(y - 698 - 0.19 * (a - 42), 13)
        buccal = cheek * _bell(a - 45, 18) * _bell(y - 680, 16)
        dx += s * ((-0.19 if ines else 1.69) * malar + (1.56 if ines else -1.32) * buccal)
        dy += ((-1.25 - 0.78 * s) if ines else (1.81 + 0.73 * s)) * malar
        dz += (-0.79 if ines else 1.96) * malar + ((1.39 - 0.42 * s) if ines else -2.42) * buccal
        # Stay anterior to the temple roots and below the scalp-fit band.
        temple = _fade((a - 45) / 8) * _fade((z - 75) / 17) * _fade((726 - y) / 8)
        temple *= _bell(y - 717, 12.6) * _bell(a - 58, 14)
        dx += s * (0.77 if ines else -0.96) * temple
        dz += (0.69 if ines else -0.85) * temple

    # Taper the large cheek and chin fields outside the commissures.
    rim = _fade((49 - a) / 16) * _fade((z - 103) / 20)
    rim *= _fade((y - 651) / 9) * _fade((698 - y) / 15)
    dx, dy, dz = dx * (1 - rim), dy * (1 - rim), dz * (1 - rim)

    if a < 28 and y > 678 and z > 126:
        # Swing the bridge slightly against the tip. The alar wing moves
        # with its inner lining and a little of the cheek at the hinge.
        nose = _fade((y - 678) / 13) * _fade((732 - y) / 12)
        nose *= _fade((z - 126) / 11) * _fade((28 - a) / 10)
        ridge = nose * _bell(a, 8.6) * _bell(y - 716, 16.7)
        wing = nose * _bell(a - 13.5, 9.0) * _bell(y - (698 if ines else 696), 8.3)
        tip = nose * _bell(x, 9.6) * _bell(y - 700, 10.3) * _fade((z - 140) / 13)
        dx += tanh(x / 6.5) * ((1.38 if ines else -1.03) * wing + (0.61 if ines else -0.75) * ridge)
        dx += (0.52 if ines else -0.36) * ridge + (-0.57 if ines else 0.53) * tip
        dy += (0.67 if ines else -1.49) * tip + ((0.19 - 0.37 * s) if ines else (-0.62 + 0.24 * s)) * wing
        dz += (-1.16 if ines else 1.70) * ridge + (-0.61 if ines else 1.03) * tip
        dz += (0.48 if ines else -0.40) * wing

    return dx, dy, dz


def sculpt(head, source, performer):
    """Apply to neutral coordinates once, before constructing expression targets."""
    if performer not in ("mira", "ines"):
        raise ValueError("Expected a named adult presenter")
    fixed = set(source["neck"])
    for key in ("mouth", "r-eye", "l-eye"):
        fixed.update(i for ring in source["rings"][key] for i in ring)
        fixed.update(i for f in source["regions"][key] for i, _ in source["f"][f])
    moved = dict(head)
    for i, p in head.items():
        if i in fixed:
            continue
        x, y, z = (100.0 * float(v) for v in p)
        if y <= 627 or y >= 732 or z <= 21:
            continue
        delta = _shift(x, y, z, performer == "ines")
        if any(delta):
            q = p.copy()
            for k, d in enumerate(delta):
                q[k] += d / 100.0
            moved[i] = q
    return moved
