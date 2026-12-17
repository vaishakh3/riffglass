"""Generate paired anterior arches, gingiva and a mobile tongue in millimetres."""

import numpy as np


def _normals(points, triangles):
    # Angle weights keep the rounded contacts smooth across narrow triangles.
    a, b, c = points[triangles].transpose(1, 0, 2)
    normal = np.zeros_like(points)
    for j in range(3):
        u, v = b - a, c - a
        cross = np.cross(u, v)
        area = np.linalg.norm(cross, axis=1)
        angle = np.arctan2(area, np.sum(u * v, axis=1))
        np.add.at(normal, triangles[:, j], cross * (angle / area)[:, None])
        a, b, c = b, c, a
    return normal / np.linalg.norm(normal, axis=1, keepdims=True)


def _surface(name, origin, shells, roughness):
    """Close the lofts, keeping each crown's own silhouette and normals."""
    points, colors, faces = [], [], []
    base = 0
    for positions, rgb in shells:
        m, n, _ = positions.shape
        p = np.vstack((positions.reshape(-1, 3), positions[[0, -1]].mean(axis=1)))
        c = np.vstack((rgb.reshape(-1, 3), rgb[[0, -1]].mean(axis=1)))
        triangles = []
        for i in range(n):
            j = (i + 1) % n
            triangles.append((m * n, j, i))
            for k in range(m - 1):
                a, b = k * n + i, k * n + j
                triangles.extend(((a, b, b + n), (a, b + n, a + n)))
            triangles.append((m * n + 1, (m - 1) * n + i, (m - 1) * n + j))
        t = np.asarray(triangles, dtype=np.int32)
        a, b, d = (p[t] - p.mean(axis=0)).transpose(1, 0, 2)
        if np.sum(np.cross(b - a, d - a) * a) < 0:
            t = t[:, [0, 2, 1]]
        faces.append(t + base)
        points.append(p)
        colors.append(c)
        base += len(p)
    p = origin + 0.01 * np.concatenate(points)
    t = np.concatenate(faces)
    return dict(
        name=name,
        positions=p,
        triangles=t,
        normals=_normals(p, t),
        colors=np.clip(np.rint(np.concatenate(colors)), 0, 255).astype(np.uint8),
        color="#ffffff",
        roughness=roughness,
    )


def _curve(arc, y, inset, upper, size):
    # Crown contacts are radial planes along a horseshoe. The mandibular
    # incisors sit behind the maxillary pair, with a small midline offset.
    if upper:
        radius, depth, offset = 26.2 + 1.2 * size, 6.47 + 0.36 * size, 0.32 - 0.62 * size
    else:
        radius, depth, offset = 22.4 + size, 10.38 + 0.27 * size, -0.16 + 0.39 * size
    # Let the front surfaces sit closer to the lip at the midline,
    # fading to the original placement behind the corners.
    depth += (4.92 if upper else 4.67) * (1 - np.exp(-((arc / 16.0) ** 2)))
    angle = arc / radius
    r = radius + 1.85 - inset
    x = r * np.sin(angle)
    z = r * np.cos(angle) - radius - 1.85 - depth
    return np.stack((x + offset, y - (0.011 + 0.008 * size) * x, z), axis=2)


def _crown(i, upper, size, mid, width, tip, length, *, shoulders=False, wear=False):
    # Each row gives height from incisal edge, width fraction, distance
    # behind the labial prominence, and labiolingual thickness in mm.
    levels = np.array(
        [
            [0, 0.834, 0.93, 0.79],
            [0.019, 0.940, 0.54, 1.46],
            [0.061, 0.979, 0.27, 2.07],
            [0.146, 0.996, 0.10, 2.91],
            [0.286, 0.998, 0.03, 3.83],
            [0.464, 0.996, 0.00, 4.68],
            [0.651, 0.984, 0.11, 5.49],
            [0.814, 0.928, 0.41, 5.94],
            [0.957, 0.816, 0.91, 5.81],
            [1.071, 0.706, 1.49, 5.29],
        ]
    )
    h, span, setback, thickness = levels.T[:, :, None]
    k = min(abs(i - 3), abs(i - 4))  # central, lateral, canine, premolar
    side = -1 if i < 4 else 1
    # Mesial corners are squarer. The distal edge rolls towards the neck,
    # with more rounding on a lateral incisor and a longer canine ridge.
    u = np.array([-1, -0.967, -0.862, -0.686, -0.448, -0.228, 0, 0.228, 0.448, 0.686, 0.862, 0.967, 1])
    u = np.r_[u, u[-2:0:-1]]
    edge, distal = abs(u), u * side
    span = span + (1 - span) * (-0.36 * distal - 0.22 * (k == 1)) * np.exp(-22 * h)
    v = np.maximum(0, 1 - edge ** (2.77 - 0.24 * k)) ** 0.46
    v[13:] *= -1
    slope = (0.14, -0.22, 0.18, -0.12, 0.045, -0.21, 0.12, -0.17)[i]
    phase = 0.81 * i + size * 3.5
    bevel = (0.554, 0.78, 1.15, 0.92)[k] + (0.241, 0.32, 0.36, 0.27)[k] * distal
    cusp = bevel * edge ** (3.44, 2.58, 1.48, 1.79)[k]
    # Three small scallops meet the wear facet of the front incisors.
    cusp += (0.088 * np.sin(8.96 * u + phase) + 0.054 * np.sin(3.19 * u - phase)) * (1 - edge**2)
    cusp += slope * u * (1 - 0.46 * size) + 0.078 * u * np.sin(phase)
    if not upper:
        cusp *= 0.69
    arc = mid + width * 0.5 * (span * u + side * (1 - span) * h * (0.51 - 0.13 * size))
    sign = 1 if upper else -1
    y = tip + sign * (h * length + cusp * (1.04 - h))
    if wear and k < 3:
        # Remove a little material from the bite, tapering out before the
        # final two rings. The profile is a procedural choice in mm.
        t = np.clip(h / 0.91, 0, 1)
        edge_weight = 1 - t * t * (3 - 2 * t)
        if not upper:
            loss = (0, 0.44, 0.67, 1.12, 0.53, 0.95, 0.42, 0)[i]
            tilt = (0, 0.17, -0.16, -0.145, 0.13, 0.12, -0.14, 0)[i]
            y -= edge_weight * (loss + tilt * u + 0.08 * np.cos(phase))
        elif k < 2:
            # Protect the midline contact between the upper pair for F/V.
            # Distal bevels there, then a full facet on each lateral.
            wear_side = np.clip((distal + 0.12) / 0.95, 0, 1) if k == 0 else 1 - 0.28 * distal
            loss = (0.28, 0.11, 0.25, 0.175)[i - 2] * wear_side
            y += edge_weight * loss
    # Independent rotations, shallow facial lobes, and a deeper lingual
    # return. Bringing the contact outwards softens the interdental shadow.
    yaw = (0.139, -0.17, 0.175, 0.089, -0.073, 0.234, -0.16, 0.092)[i] + 0.136 * size * np.sin(2 * i)
    contact = 0.242 + 0.026 * k
    relief = (0.047 * np.cos(2.94 * np.pi * u + 0.33 * phase) - 0.08 * np.cos(3.7 * u)) * np.maximum(
        0, v
    ) ** 2
    inset = setback + yaw * u + relief - 0.151 * np.cos(2.11 * i + size)
    flank = np.where(v >= 0, contact * (1 - v) ** 1.27, contact - (1 - contact) * v)
    inset += flank * thickness * (1 + k * 0.074) * (1 if upper else 0.89)
    inset += 0.096 * edge**2 + 0.137 * distal**3 - 0.122 * np.maximum(0, v) ** 3
    if (shoulders and upper and k < 2) or (wear and not upper and k < 3):
        # Ease the facial return where two crowns meet. Measure each
        # shoulder after the individual rotation and asymmetry above.
        side_column = np.where(u < 0, u.argmin(), u.argmax())
        recess = inset[:, side_column] - setback
        if upper:
            # The central pair has a broader contact than the laterals.
            target = np.where((k == 0) & (distal < 0), 0.15, 0.19) * thickness
            advance = np.clip(0.8 * (recess - target), 0, 0.5)
            t = np.clip((h - 0.07) / 0.58, 0, 1)
            contact_side = (k == 0) | (distal < 0)
        else:
            # Round the five lower contacts between the canines. Keep
            # the actual cutting edge and the gingival section fixed.
            target = np.where(k == 0, 0.108, 0.135) * thickness
            advance = np.clip(0.86 * (recess - target), 0, 0.32)
            t = np.clip((h - 0.069) / 0.67, 0, 1)
            contact_side = (k < 2) | (distal < 0)
        fullness = 6.75 * t * (1 - t) ** 2  # peaks at t = 1/3
        contour = np.where(v >= 0, (1 - v) ** 1.27, 1 + v)
        inset -= advance * fullness * contour * contact_side
    if k >= 2:
        inset += 0.21 * edge**2 - 0.16 * v**3
    p = _curve(arc, y, inset, upper, size)
    # Dentine shows through the neck. Thinner enamel at the bite is less
    # saturated, with fine uneven transitions from the three incisal lobes.
    dentine = np.array([214, 201, 181] if upper else [196, 181, 163])
    enamel = np.array([176, 178, 174] if upper else [163, 162, 157])
    band = 0.141 + 0.049 * np.cos(8.12 * u + phase) + 0.061 * edge**3
    tone = dentine + np.exp(-h / band)[:, :, None] * (enamel - dentine)
    tone -= h[:, :, None] ** 2 * [9, 18, 27]
    tone += np.sin(2.35 * i + size + u)[:, None] * [2.7, 3.6, 4.6]
    tone += size * np.array([2, 0, -3])
    tone -= (k == 2) * np.array([4, 7, 12])
    # A narrow pale incisal rim surrounds the cooler translucent band.
    rim = np.exp(-((h / 0.032) ** 2)) * np.maximum(v, 0)
    tone += rim[:, :, None] * [19, 17, 14]
    cavity = (1 - 0.092 * (arc / 28) ** 2) * (1 - 0.017 * edge**4 - 0.19 * np.maximum(0, -v))
    cavity *= 1 - 0.115 * h**2
    return p, tone * cavity[:, :, None]


def _gingiva(upper, size, centers, widths, roots):
    # A single scalloped cuff wraps the arch. Interdental papillae reach
    # further towards the bite, with a thin rolled margin over each neck.
    edges = centers - 0.5 * widths
    f = np.r_[np.arange(8 * 7) / 7, 8.0]
    arc = np.interp(f, np.arange(9), np.r_[edges, centers[-1] + 0.5 * widths[-1]])[:, None]
    crest = np.interp(f, np.arange(8) + 0.5, roots)[:, None]
    peak = (2 * np.abs(f[:, None] % 1 - 0.5)) ** 2.1
    sign = 1 if upper else -1
    margin = crest - sign * (0.46 + 2.5 * peak)
    # Relative height and inset around a labial-to-lingual cross section.
    t = np.array([0, 0.08, 0.24, 0.68, 1, 1.13, 1.1, 0.85, 0.36, 0.13, 0.02, -0.03])
    d = np.array([1.28, 0.71, 0.61, 0.85, 1.36, 3.47, 6.6, 8.1, 8.24, 7.79, 6.51, 3.97])
    inset = d + 0.41 * peak
    y = margin + sign * t * ((3.9 if upper else 1.21) + 2.5 * peak)
    p = _curve(arc, y, inset, upper, size)
    tint = (1 - 0.16 * peak) * (1 - 0.17 * t - 0.34 * np.maximum(0, d - 3) / 6)
    tint *= 1 + 0.043 * np.cos(3.9 * arc) - 0.019 * np.sin(1.4 * arc)
    color = np.array([163, 78, 76]) + np.exp(-(((t - 0.1) / 0.1) ** 2))[:, None] * [16, 17, 18]
    return p, tint[:, :, None] * color


def _arch(origin, upper, size, *, shoulders=False, wear=False):
    # Mesiodistal widths along the arch, bite heights relative to the seal,
    # and crown lengths. Include one premolar behind each canine.
    if upper:
        widths = np.array([6.82, 7.32, 6.52, 8.18, 8.27, 6.41, 7.27, 6.78])
        tips = np.array([-1.13, -1.74, -1.51, -2.54, -2.29, -1.36, -1.88, -1.09])
        widths += size * np.array([0.22, 0.12, 0.27, 0.38, 0.24, 0.39, 0.24, 0.18])
        tips += size * np.array([-0.15, -0.12, -0.22, 0.34, -0.22, -0.13, 0.07, 0.16])
        lengths = np.array([8.26, 9.91, 9.13, 10.59, 10.47, 9.01, 9.85, 8.12])
    else:
        widths = np.array([6.85, 6.78, 5.88, 5.39, 5.31, 5.89, 6.72, 6.86])
        widths += size * np.array([0.13, 0.17, 0.13, 0.09, 0.21, 0.16, 0.20, 0.18])
        tips = np.array([-1.15, -0.75, -0.82, -0.91, -0.98, -0.73, -0.68, -1.18])
        # These are the exposed lower crowns. The posterior gingival cuff
        # sits higher where it meets the ascending floor of the mouth.
        lengths = np.array([6.06, 8.02, 8.43, 8.58, 8.44, 8.41, 7.93, 5.92])
    centers = widths.cumsum() - widths[:4].sum() - 0.5 * widths
    shells = [
        _crown(i, upper, size, *values, shoulders=shoulders, wear=wear)
        for i, values in enumerate(zip(centers, widths, tips, lengths))
    ]
    shells.append(_gingiva(upper, size, centers, widths, tips + lengths * (1 if upper else -1)))
    return _surface("OralUpper" if upper else "OralLower", origin, shells, 0.33)


def _tongue(origin):
    # Body, blade, tip. The midline sulcus flattens towards the incisors.
    path = np.array(
        [
            [-64, -12.7, 6.1, 2.6],
            [-59, -11.9, 11.5, 3.5],
            [-53, -11.2, 14.7, 3.9],
            [-47, -10.3, 16.5, 4.1],
            [-42, -9.7, 16.7, 4.1],
            [-37, -9.1, 16.1, 4.1],
            [-33, -8.7, 15.1, 3.9],
            [-30, -8.3, 13.3, 3.8],
            [-27, -7.8, 11.6, 3.7],
            [-25, -7.5, 9.8, 3.6],
            [-23, -7.3, 7.6, 3.1],
            [-21.9, -7.2, 5.9, 2.7],
            [-21, -7.1, 3.6, 1.9],
            [-20.6, -7, 1.7, 1.1],
        ]
    )
    z, y, rx, ry = path.T[:, :, None]
    angle = 2 * np.pi * np.arange(28) / 28
    c, s = np.cos(angle), np.sin(angle)
    x = rx * c
    tip = np.clip((z + 46) / 26, 0, 1)
    top = np.maximum(0, s)
    groove = np.exp(-((x / 2.1) ** 2)) * top**4 * (1 - 0.93 * tip)
    # The elevated dorsum catches warm bounce light behind the incisal
    # gap. Keep the mobile blade separate from the lower lingual surfaces.
    rise = 1.24 + 3.17 * np.exp(-(((z + 44) / 14) ** 2))
    y = y + rise + ry * s - 0.78 * groove + 0.018 * x + 0.13 * np.cos(x + 0.43 * z)
    z = z - 0.037 * x * x - 1.45 * tip
    p = np.stack((x, y, z), axis=2)
    light = (0.51 + 0.49 * tip) * (0.81 + 0.22 * top - 0.14 * groove) - 0.085 * c**4
    light += 0.034 * np.sin(5.67 * x + z) * np.cos(z * 2.31)
    color = np.array([174, 84, 87]) * light[:, :, None]
    return _surface("OralTongue", origin, [(p, color)], 0.39)


def oral(head, poses, *, incisor_contours=False, incisal_wear=False):
    """Return three indexed primitives. The head and poses use decimetres."""
    origin = 0.5 * (np.asarray(head[521]) + np.asarray(head[524]))
    # Couple arch form to the distance between the two inner commissures.
    size = np.clip((np.linalg.norm(head[436] - head[7196]) * 100 - 42.25) / 5.24, 0, 1)
    upper = _arch(origin, True, size, shoulders=incisor_contours, wear=incisal_wear)
    lower = _arch(origin, False, size, wear=incisal_wear)
    tongue = _tongue(origin)
    pivot = origin + [0, 0.25, -0.661]
    for key in ("open", "wide", "round", "seal", "smile"):
        if key not in poses:
            continue
        pose = poses[key]
        displacement = np.mean([np.asarray(pose[i]) - head[i] for i in (558, 575, 592)], axis=0)
        # A smiling jaw opens a further millimetre behind the relaxed lip.
        if key in ("open", "smile"):
            angle = np.clip(-displacement[1] * 1.34, 0, 0.225) if key == "open" else 0.0185
            c, s = np.cos(angle), np.sin(angle)
            turn = np.array([[1, 0, 0], [0, c, -s], [0, s, c]])
            lower.setdefault("poses", {})[key] = (lower["positions"] - pivot) @ turn.T + pivot
            lower.setdefault("poseNormals", {})[key] = lower["normals"] @ turn.T

        # Flex the tongue about the dorsum while its blade follows the jaw.
        p = tongue["positions"]
        tip = np.clip((p[:, 2] - origin[2] + 0.66) / 0.46, 0, 1)[:, None]
        delta = displacement * (tip * [0.18, 0.48, 0.59])
        delta += tip**2 * np.array(
            {
                "open": [0, 0.006, -0.014],
                "round": [0, -0.007, -0.023],
                "wide": [0, 0.012, 0.003],
                "seal": [0, 0.008, -0.001],
                "smile": [0, 0.002, 0.001],
            }[key]
        )
        tongue.setdefault("poses", {})[key] = p + delta
        tongue.setdefault("poseNormals", {})[key] = _normals(p + delta, tongue["triangles"])
    return [upper, lower, tongue]
