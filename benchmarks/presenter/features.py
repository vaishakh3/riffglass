"""Millimetre-scale sculpt over the adult blend, applied before expression offsets."""

import numpy as np


def features(points):
    # Shape both halves in one field. Smaller bridge and brow deviations
    # transition across the midline rather than mirroring every control.
    x, y, z = np.asarray(list(points.values())).T * 100
    a, side = abs(x), np.sign(x)

    def bell(value, width):
        return np.exp(-((value / width) ** 2))

    def ramp(k):
        t = np.clip(k, 0, 1)
        return t * t * (3 - 2 * t)

    def patch(cx, cy, sx, sy):
        return bell(a - cx, sx) * bell(y - cy, sy)

    front = ramp((z - 112) / 21)
    # Taper and turn the ridge slightly into the nasal tip. Let the
    # alar wings and rims sit farther forward around the nasal floor.
    cartilage = ramp((z - 134) / 13)
    bridge = patch(0, 715, 7.6, 22) * cartilage
    tip = patch(0, 699.6, 9.3, 6.5) * ramp((z - 148) / 7)
    wing = patch(12, 695.3, 5.2, 5.2) * cartilage
    septum = patch(0, 691.3, 3.0, 4.7) * ramp((z - 144) / 8)
    rim = patch(8.4, 694.4, 4.1, 1.8) * ramp((z - 150) / 3)
    cavity = patch(8.35, 694.4, 3.8, 1.85) * bell(z - 148.55, 3.3)
    dx = 0.69 * tip - 0.64 * bridge + 0.30 * wing + side * (0.79 * wing - 0.39 * bridge)
    dy = 0.92 * tip + (0.58 + 0.23 * side) * wing + 0.39 * rim + 1.32 * cavity - 0.33 * septum
    dz = 1.23 * tip + 0.41 * bridge + 1.14 * wing + 0.53 * rim - 1.68 * cavity + 0.54 * septum
    # Let the soft planes in front of the jaw catch light before the edges.
    # Keep the temple and attachment to the shared neck ring still.
    jaw = patch(43, 656, 15, 19) * ramp((z - 53) / 44) * ramp((y - 633) / 14)
    cheek = patch(39, 698, 17, 13) * ramp((z - 75) / 35)
    cheek *= ramp((714 - y) / 7)
    jaw_centre = patch(0, 640, 21, 13) * front
    dx += (0.50 - 1.68 * side) * jaw + 0.97 * jaw_centre + side * 0.65 * cheek
    dy += -0.25 * jaw + (0.58 + side * 0.57) * cheek + 1.23 * jaw_centre
    dz += -0.31 * jaw - 1.41 * cheek + 0.72 * jaw_centre
    dz -= 0.86 * patch(2.2, 644.5, 4.5, 4.0) * front
    # A groove and two unequal columns descend from the columella to
    # the peaks of the upper lip. Keep the biting edges and teeth fixed.
    columns = bell(a - (3.1 + (686 - y) * 0.116), 1.76)
    dz += (0.84 * columns - 0.74 * bell(x - 0.67, 2.11)) * bell(y - 681.6, 6.7) * front
    bow = patch(4.7, 674.4, 4.5, 2.4) * front
    dy += (0.64 - 0.28 * side) * bow
    dz += 0.32 * bow
    # Fold the upper helix back, expose the inner ridge, stagger ear heights.
    # Fall off before meeting the scalp or the sideburn guides.
    ear = ramp((a - 65.5) / 7.5) * ramp((y - 670) / 16) * ramp((753 - y) / 14)
    ear *= ramp((z - 21) / 17) * ramp((68 - z) / 13)
    helix = bell(y - 727, 20) * ramp((a - 72) / 8)
    bowl = bell(y - 707, 8.7) * bell(z - 45, 6.0)
    lobe = bell(y - 691, 8.1) * bell(z - 48, 13)
    dx -= side * ear * (1.28 + 1.9 * helix + 0.97 * bowl + 0.31 * side)
    dy += ear * (-1.4 * side - 2.1 * helix - 1.58 * lobe)
    dz += ear * (0.80 * lobe - 3.06 * helix - 0.98 * bowl)
    # Under the mouth the lower face narrows towards the chin. Lift the
    # front of the jaw more than its angle. Keep both dental arcs clear.
    lower = ramp((661 - y) / 22) * ramp((z - 63) / 32)
    chin = bell(x - 0.8, 27) * lower
    dy += 3.12 * chin + 0.74 * lower + (0.88 - 0.43 * side) * patch(31, 641, 15, 15) * front
    dx -= 2.08 * side * patch(36, 640, 13, 16) * ramp((z - 70) / 24) - 0.42 * side * chin * ramp(a / 19)
    dz -= 1.28 * chin + 0.66 * patch(29, 642, 18, 19) * front
    dz += 0.66 * patch(0, 649, 15, 4.8) * front
    # Fill the plane beneath the cheekbone, separate the fat pads under
    # the eye from the nasolabial plane and vary the two halves.
    lateral = ramp((z - 97) / 23) * ramp((a - 22) / 9)
    dx += side * (1.37 * patch(49, 674, 17, 17) + 0.61 * patch(44, 658, 14, 12)) * lateral
    dz += (2.2 + 0.65 * side) * patch(42, 674, 17, 22) * lateral
    dz -= 1.07 * patch(47, 703, 18, 10) * lateral
    hollow = y - 715.7 - 0.0086 * (a - 29.5) ** 2 - 0.056 * (a - 30)
    lid = bell(a - 29, 13) * ramp((722.5 - y) / 3.8) * front
    dz += (0.76 * bell(hollow - 3.5, 3.1) - 0.66 * bell(hollow + 0.64, 2.54)) * lid
    # A shallow supratip break, soft alar lobules and a gently turned
    # columella. Keep the internal nasal folds recessed.
    dx += (0.39 + side * 0.57) * wing - side * 0.29 * bridge + 0.56 * septum
    dz += (-0.44 * patch(0, 709, 8.0, 4.8) + 0.35 * patch(3.8, 700, 4.7, 4.0)) * cartilage
    dz -= 0.65 * patch(14.4, 699, 2.2, 4.3) * cartilage
    dy -= 1.37 * tip + 0.62 * septum
    # Give the lower lip a pair of soft lobes and break the continuous
    # shelf at its bottom. The inside edge still closes at the same height.
    upper = ramp((z - 138) / 9) * ramp((y - 668) / 4.5)
    dz -= 1.86 * upper * patch(0, 680, 15, 9.0)
    dy += 0.66 * upper * patch(6.2, 675.6, 3.8, 3.2)
    red = ramp((z - 139) / 4.6) * bell(y - 661.1, 4.7)
    dz += (1.37 * bell(a - 5.0, 7.2) + 0.28 * side) * red
    dy -= 0.56 * red * bell(a, 13.0)
    # Bring the hollow below the jaw up behind the chin for a continuous
    # curve in profile. The mouth edge remains above this falloff.
    dy -= 1.08 * patch(3.1, 632, 21, 10.0) * bell(z - 124, 10.0)
    dy += 1.47 * patch(0.0, 632, 18, 10.0) * bell(z - 101, 12.8)
    dz -= 0.63 * patch(13.0, 634, 15, 7.0) * front
    # Round over the tip and stop the nostril floor ending in a hard ledge.
    dz -= 2.58 * patch(0.0, 698, 8.7, 6.5) * ramp((z - 152) / 8)
    dz += (0.6 * patch(5.6, 703.5, 5.5, 4.4) + 0.43 * patch(3.2, 694, 4.0, 2.1)) * cartilage
    dy += 0.8 * patch(1.0, 703.0, 7.5, 5.0) * ramp((z - 148) / 10)
    # Keep the upper red lip softly everted in profile. The turned margin
    # catches the light down to the groove without moving the closure.
    dz -= 0.94 * patch(0.0, 681, 17, 5.8) * upper
    dz += 0.44 * patch(0.0, 672.1, 12.0, 2.6) * upper
    moved = np.stack([x + dx, y + dy, z + dz], axis=1) / 100
    return dict(zip(points, moved))


def soften_nose(head, faces, *, broader=False):
    """Round the transition from the end of the bridge to the lateral wings."""
    ids = list(head)
    p = np.asarray([head[i] for i in ids], dtype=float) * 100.0
    x, y, z = p.T

    def bell(d, r):
        return np.exp(-((d / r) ** 2))

    def fade(t):
        s = np.clip(t, 0, 1)
        return s * s * (3 - 2 * s)

    # Slightly lower the wings relative to the bridge on the broader
    # shape. Avoid stretching the philtrum and leave the inner nose intact.
    root = fade((z - 143) / 8) * fade((y - 688) / 7) * fade((720 - y) / 7)
    center = x + (0.6 if broader else -0.32)
    tip = bell(y - (701.6 if broader else 700.2), 7.8) * bell(center, 6.9) * root
    wings = bell(abs(x) - 10.7, 4.3) * bell(y - 702.0, 5.1) * root
    change = (1.88 if broader else 0.52) * tip - (1.15 if broader else 0.50) * wings
    # Soften the steep tangent along the top of the ala without blunting
    # the free edge. Iterate on the actual connected quad rings.
    delta = np.stack((0.27 * center / 7 * tip, -0.55 * wings - 0.21 * tip, change), axis=1)
    w = root * (0.43 + 0.24 * bell(y - 705, 4)) * bell(x, 17.0)
    local = np.flatnonzero(w > 0.004)
    q = {i: j for j, i in enumerate(ids)}
    near = {ids[j]: set() for j in local}
    for quad in faces:
        for (i, _), (j, _) in zip(quad, quad[1:] + quad[:1]):
            if i in near:
                near[i].add(q[j])
            if j in near:
                near[j].add(q[i])
    for _ in range(3):
        points = p + delta
        current = points[local]
        avg = np.array([np.mean(points[sorted(near[ids[j]])], axis=0) for j in local])
        # Moving mostly along depth avoids narrowing the nostrils.
        delta[local] += (avg - current) * w[local, None] * [0.4, 0.62, 0.91]
    result = dict(head)
    for j in local:
        result[ids[j]] = head[ids[j]] + delta[j] / 100.0
    return result
