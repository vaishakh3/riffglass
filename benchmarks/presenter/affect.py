"""Local secondary motion for the presenter head. Distances below are millimetres."""

import numpy as np


def compensate(head, poses, source):
    """Couple the existing articulation targets to soft cheek and orbital tissue."""
    rings = source["rings"]
    order = list(head)
    x, y, z = np.asarray([head[i] for i in order]).T * 100
    a, side = abs(x), np.sign(x)
    lead = -side  # The existing corner pull is stronger on the negative-X side.

    def fade(t):
        u = np.clip(t, 0.0, 1.0)
        return u * u * (3.0 - 2.0 * u)

    def patch(cx, cy, sx, sy):
        return np.exp(-(((a - cx) / sx) ** 2) - ((y - cy) / sy) ** 2)

    # Follow the two modiolus locations of this face, including small differences
    # in height. Spread the pull over both lips and the adjacent cheek as one
    # field so the corner never separates from the inner lining of the mouth.
    rim = rings["mouth"][4]
    left, right = np.array([head[rim[0]], head[rim[14]]]) * 100
    cx = np.where(x < 0, -left[0], right[0])
    cy = np.where(x < 0, left[1], right[1])
    front = fade((z - 96) / 25) * fade((y - 641) / 13) * fade((61 - a) / 12)
    # The lip tips and inner rim share an almost rigid translation.
    # Deeper lining at the jaw hinge must not follow an external dimple.
    lining = {i for f in source["regions"]["mouth"] for i, _ in source["f"][f]}
    inside = np.array([i in lining for i in order])
    radius = np.hypot(a - cx, y - cy)
    depth = fade((z - 122.0) / (3.0 + 3.0 * fade((radius - 3.3) / 3.0)))
    front *= np.where(inside, depth, 1.0)
    corner = np.exp(-((np.maximum(0.0, radius - 3.3) / 8.7) ** 2))
    corner *= front * fade((a - 14) / (cx - 17.3))
    front *= fade((radius - 3.3) / 5.0)

    # Transfer the smile away from the lateral lip tips into the malar pad.
    # Pressure under the eye falls away before the lash and waterline rings.
    cheek = front * fade((a - 14) / 10) * fade((722.0 - y) / 7.4)
    pad = cheek * patch(36.0, 704.0, 16.0, 13.5)
    lower = cheek * patch(38.0, 682.0, 14.0, 14.0)
    arc = 714.8 + 0.013 * (a - 29.0) ** 2
    orbit = cheek * patch(31.0, arc, 14.0, 5.7)
    temple = front * fade((a - 42) / 5) * fade((731 - y) / 5) * patch(48.0, 721.0, 8.0, 6.0)
    # Partially fill the narrow furrow cut by the original smile. Retain a
    # shallow medial fold under the cheek, tapering into the nasal wing.
    crease = 13.5 + 15.9 * np.clip((694.0 - y) / 28.0, 0.0, 1.0)
    groove = patch(crease, 682.0, 3.8, 15.5) * np.exp(-(((z - 130.0) / 24.5) ** 2))
    groove *= front * fade((a - 13) / 5) * fade((707 - y) / 11)

    # Keep the eyelid seams, paired lashes and oral midline identical
    # across all interpolations, including a blink layered over a smile.
    fixed = {i for eye in ("l-eye", "r-eye") for ring in rings[eye][:5] for i in ring}
    pins = np.array([i in fixed for i in order]) | (a <= 14.0) | (y >= 731.0)
    result = dict(poses)

    def target(name, dx, dy, dz):
        delta = np.column_stack((dx, dy, dz)) / 100
        delta[pins] = 0
        result[name] = {i: poses[name][i] + d for i, d in zip(order, delta)}

    target(
        "smile",
        side * ((-0.75 + 0.27 * lead) * corner + 0.21 * pad - 0.36 * temple),
        (-1.17 + 0.84 * lead) * corner
        + (1.05 + 0.77 * lead) * pad
        + (0.38 + 0.17 * lead) * orbit
        + 0.51 * temple
        + 0.46 * lead * lower,
        (0.66 - 0.17 * lead) * corner
        + 0.89 * groove
        + (0.55 + 0.29 * lead) * pad
        + 0.44 * orbit
        - 0.29 * lower
        + 0.14 * temple,
    )

    # The opening jaw stretches the buccal pad. A spread vowel recruits the
    # upper cheek, while lip rounding releases it and pushes the pad forward.
    target(
        "open",
        -0.24 * corner - side * 0.26 * lower,
        (0.35 * lead - 0.15) * corner - 0.34 * lower + 0.15 * lead * pad,
        0.45 * corner + 0.26 * groove - 0.41 * lower,
    )
    target(
        "wide",
        side * (-0.31 * corner + 0.18 * lower),
        (0.11 + 0.39 * lead) * corner + (0.34 + 0.15 * lead) * pad + 0.14 * orbit,
        0.32 * corner + 0.22 * groove + 0.19 * pad - 0.19 * lower,
    )
    target(
        "round",
        side * (-0.16 * corner - 0.26 * lower),
        (0.08 - 0.24 * lead) * corner - 0.21 * pad,
        0.17 * corner + 0.36 * lower - 0.12 * pad,
    )
    return result



def split_smile(head, poses, source):
    """Split a displacement, never two independently generated facial surfaces.

    Work on anatomical vertices before the eyes, UV cuts, normals and tangents
    are made. In the bind head the outermost lip ring bounds the pinned patch.
    Values are in millimetres so both identities get the same transition width.
    """
    order = list(head)
    x, y, _ = np.array([head[i] for i in order]).T * 100
    rim = np.array([head[i] for i in source["rings"]["mouth"][-1]]) * 100

    def fade(t):
        u = np.clip(t, 0.0, 1.0)
        return u * u * (3.0 - 2.0 * u)

    # Keep the jaw under articulation control. Ease over the upper lip into
    # the malar pad and laterally past the commissures. At the waterline the
    # entire old smile belongs to the slow track, including the lash anchors.
    upper = fade((y - rim[:, 1].max() - 1.5) / 22.0)
    outer = fade((abs(x) - abs(rim[:, 0]).max() - 1.5) / 22.0)
    jaw = fade((y - rim[:, 1].min()) / 22.0)
    share = (upper + (1.0 - upper) * outer) * jaw
    fixed = {i for row in source["rings"]["mouth"] for i in row}
    fixed.update(i for f in source["regions"]["mouth"] for i, _ in source["f"][f])
    fixed.update(source["neck"])
    fixed.update((558, 575, 592))  # Oral hinge landmarks.
    delta = {}
    for i, w in zip(order, share):
        delta[i] = 0.0 if i in fixed else w * (poses["smile"][i] - head[i])
    smile = {i: poses["smile"][i] - delta[i] for i in order}
    cheek = {i: head[i] + delta[i] for i in order}
    return dict(poses, smile=smile, cheek=cheek)
