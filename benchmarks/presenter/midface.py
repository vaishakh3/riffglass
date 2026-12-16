"""Soft tissue around the nose and upper lip, in millimetres."""

import numpy as np


def midface(head, source, *, tip=1.0, ala=1.0, philtrum=1.0):
    """Shape the neutral mesh after soften_nose, before expressions. Zero bypasses a region."""
    if not all(0 <= amount <= 1 for amount in (tip, ala, philtrum)):
        raise ValueError("Midface controls must be between zero and one")
    fixed = {i for ring in source["rings"]["mouth"] for i in ring}
    fixed.update(i for f in source["regions"]["mouth"] for i, _ in source["f"][f])
    ids = [
        i
        for i, (x, y, z) in head.items()
        if i not in fixed and 6.78 < y < 7.16 and abs(x) < 0.29 and z > 1.23
    ]
    p = 100 * np.asarray([head[i] for i in ids])
    shift = np.zeros_like(p)

    def pad(anchor, widths, offset=(0, 0, 0)):
        # Pin each falloff to the corresponding landmark of this face.
        d = (p - 100 * head[anchor] - offset) / widths
        t = np.sum(d * d, axis=1)
        return np.exp(-t) * np.clip((9 - t) / 2, 0, 1)

    # Let the rounded tip turn gradually into the underside. Keep the two
    # defining points either side of the dome distinct from the alar margins.
    dome = pad(5055, (6.3, 3.7, 5.5), (0, 1.0, 0))
    lower = pad(303, (5.4, 4.5, 4.6))
    shift[:, 1] -= tip * (0.47 * dome + 0.17 * lower)
    shift[:, 2] += tip * (0.53 * lower - 0.64 * dome)

    for side, shoulder, wing, crease, base, inner in (
        (-1, 5051, 5096, 5052, 289, 396),
        (+1, 11669, 11711, 11670, 7058, 7156),
    ):
        # Separate the lateral cartilage from the alar lobule. Roll the
        # free edge down while opening the vestibule behind it.
        slope = pad(shoulder, (3.8, 5.1, 5.3))
        lobe = pad(wing, (5.4, 6.8, 6.6))
        hinge = pad(crease, (4.4, 7.5, 4.0), (0.2 * side, 1.0, 0))
        fold = pad(base, (2.9, 5.4, 2.3), (0, 1.0, 0))
        vault = pad(inner, (2.3, 3.4, 4.1), (-0.25 * side, 0, 0))
        # Expand around a local axis through the free margin to keep the
        # arc broad where the inner and outer surfaces turn into each other.
        axis = p - 100 * head[wing] + (1.75 * side, 0.5, 0)
        roll = pad(wing, (3.7, 3.9, 5.8), (-1.3 * side, -0.7, 0.5))
        shift[:, :2] += ala * 0.15 * roll[:, None] * axis[:, :2]
        shift[:, 0] += ala * side * (0.32 * lobe + 0.20 * hinge + 0.50 * fold)
        shift[:, 1] += ala * (1.03 * vault - 0.80 * lobe - 0.65 * slope)
        shift[:, 2] += ala * (0.52 * hinge + 0.67 * fold + 0.34 * lobe - 0.84 * slope - 0.24 * vault)

    # Keep a shallow channel between the philtral columns. Carry the base
    # of the septum back into the upper lip without touching the vermilion.
    floor = pad(5073, (2.65, 4.5, 3.8))
    foot = pad(318, (4.5, 3.7, 4.4))
    base = pad(313, (4.3, 4.3, 5.6))
    shift[:, 1] += philtrum * (0.37 * foot + 0.53 * base)
    shift[:, 2] += philtrum * (0.94 * floor + 0.43 * foot - 0.35 * base)
    f = np.clip((p[:, 1] - 678) / 1.9, 0, 1)
    shift *= (f * f * (3 - 2 * f))[:, None]
    result = dict(head)
    for i, delta in zip(ids, shift):
        if np.any(delta):
            result[i] = head[i] + delta / 100
    return result
