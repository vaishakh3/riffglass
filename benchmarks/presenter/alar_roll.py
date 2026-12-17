"""Shape the lateral nostril wall and philtrum on a fitted adult portrait."""

import numpy as np


# The two ordered inner rings on HM08, subject right first.
OPENINGS = (
    (349, 350, 351, 352, 353, 354, 355, 345, 348, 347, 346, 367),
    (7110, 7111, 7112, 7113, 7114, 7115, 7116, 7106, 7109, 7108, 7107, 7127),
)


def protected_vertices(source):
    """Keep the mouth, eyes, neck seam and one surrounding quad ring fixed."""
    fixed = set(source["neck"])
    for name in ("mouth", "l-eye", "r-eye"):
        fixed.update(i for row in source["rings"][name] for i in row)
        fixed.update(i for f in source["regions"][name] for i, _ in source["f"][f])
    return {i for f in source["f"] if any(j in fixed for j, _ in f) for i, _ in f}


def _offsets(head, source, performer):
    """Measure the profile on the fixed portrait and return local offsets in decimetres."""
    if performer not in ("mira", "ines"):
        raise ValueError("Expected a named adult presenter")
    broad = performer == "ines"
    held = protected_vertices(source)
    ids = [
        i
        for i, (x, y, z) in head.items()
        if i not in held and abs(x) < 0.265 and 6.78 < y < 7.16 and z > 1.30
    ]
    if not ids:
        return {}
    p = 100 * np.array([head[i] for i in ids])
    x, y, z = p.T

    def smooth(t):
        t = np.clip(t, 0, 1)
        return t * t * (3 - 2 * t)

    def pad(anchor, widths, offset=(0, 0, 0)):
        delta = (p - 100 * head[anchor] - offset) / widths
        return np.exp(-np.sum(delta**2, axis=1))

    # Bring the lower dome down toward the free rim. The shoulder turns
    # inward at its front and forward again where the wing meets the cheek.
    delta = np.zeros_like(p)
    dome = pad(298, (9.6, 8.2, 9.5), (0, -1.3, 0))
    delta[:, 1] -= (0.57 if broad else 0.28) * dome
    delta[:, 1] -= 0.36 * pad(308, (6.7, 5.4, 7.1), (0, 1, 0))
    delta[:, 2] -= 0.32 * dome
    for sign, shoulder, front, wing, floor, sill, column in (
        (-1, 5051, 368, 5096, 352, 354, 5075),
        (+1, 11669, 7128, 11711, 7113, 7115, 11690),
    ):
        slope = pad(shoulder, (4.5, 5.3, 5.7), (-1.2 * sign, 0.9, 0))
        rim = pad(front, (5.7, 5.9, 5.6), (-0.9 * sign, -0.9, 0))
        wall = pad(wing, (8.3, 6.3, 7.2), (-1.7 * sign, -0.3, 0.55))
        root = pad(wing, (5.4, 8.1, 5.4), (1.4 * sign, -1.6, -5.1))
        inner = pad(floor, (6.5, 6.9, 5.9), (0, 0, -0.9))
        delta[:, 1] -= 0.27 * rim + 0.57 * wall + 0.21 * root + 0.42 * inner
        # Let the lower sill follow the lowered rim so the aperture stays visible.
        delta[:, 1] -= 0.44 * pad(sill, (6.4, 5.5, 5.1), (0, -0.6, -0.4))
        delta[:, 0] += sign * (
            0.13 * slope - (0.47 if broad else 0.26) * wall - 0.11 * rim - 0.52 * inner
        )
        delta[:, 2] += (
            0.15 * slope + 0.38 * root - (0.44 if broad else 0.17) * wall - 0.11 * rim - 0.63 * inner
        )

        # Follow the actual ridges, which sit medial to the outer columns.
        delta[:, 2] += (0.19 + 0.05 * sign) * pad(column, (2.6, 4.4, 3.6))
    delta[:, 2] -= 0.29 * pad(5073, (2.0, 4.2, 3.7), (0.23, 0.6, 0))
    weight = smooth((26.5 - abs(x)) / 7) * smooth((z - 130) / 6)
    weight *= smooth((y - 678) / 3) * smooth((716 - y) / 8)
    moved = {**head, **{i: head[i] + d * w / 100 for i, d, w in zip(ids, delta, weight)}}
    # Follow each wing around the lip of the nostril to the lining. The
    # segments have uneven spacing. Interpolate each sample in proportion
    # to the lengths of the segments on either side.
    arcs = np.array(
        [
            [5051, 277, 276, 275, 328, 349, 386],
            [5058, 336, 368, 365, 366, 367, 393],
            [5132, 5096, 288, 323, 322, 346, 383],
            [11669, 7046, 7045, 7044, 7090, 7110, 7146],
            [11675, 7098, 7128, 7125, 7126, 7127, 7153],
            [11747, 11711, 7057, 7085, 7084, 7107, 7143],
        ]
    )
    strip = 100 * np.array([[moved[i] for i in row] for row in arcs])
    weight = np.array([0.10, 0.33, 0.47, 0.32, 0.12])[None, :, None]
    weight = weight * np.array([0.55, 1.0, 1.0, 0.55, 1.0, 1.0])[:, None, None]
    for _ in range(2):
        lengths = np.linalg.norm(np.diff(strip, axis=1), axis=-1, keepdims=True)
        left, right = lengths[:, :-1], lengths[:, 1:]
        center = strip[:, 1:-1]
        drift = (right * strip[:, :-2] + left * strip[:, 2:]) / (left + right) - center
        # Local sagitta for a circular arc is approximately l*r/(2*radius).
        # Ease only high curvature. Leave broad, already rounded areas still.
        distance = np.linalg.norm(drift, axis=-1, keepdims=True)
        center += weight * drift * np.maximum(0, 1 - 0.21 * left * right / np.maximum(distance, 1e-9))
    for row, curve in zip(arcs, strip):
        for i, point in zip(row[1:-1], curve[1:-1]):
            moved[i] = point / 100
    # At the two long narrow cells beside the columella, share part of
    # the edge displacement along each row to limit compression in a smile.
    for side, base, front in ((300, 306, 276), (7066, 7071, 7045)):
        span = 0.63 * (moved[base] - head[base]) + 0.37 * (moved[front] - head[front])
        moved[side] = moved[side] + 0.6 * (span - (moved[side] - head[side]))
    return {i: moved[i] - head[i] for i in ids}


def fit(head, poses, source, performer):
    """Translate the whole expression family together, retaining all morph deltas."""
    delta = _offsets(head, source, performer)

    def apply(shape):
        return {**shape, **{i: shape[i] + d for i, d in delta.items()}}

    return apply(head), {key: apply(shape) for key, shape in poses.items()}
