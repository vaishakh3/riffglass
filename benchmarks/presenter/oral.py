"""Procedural dentition for Mira. Coordinates follow the head, Y up, Z forward."""

import numpy as np


def _surface(name, shells, roughness):
    """Close and join the ring lofts. Each shell has its own winding and shading."""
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

    p = np.concatenate(points)
    t = np.concatenate(faces)
    # Corner-angle weighting avoids shading seams along the triangulation.
    a, b, c = p[t].transpose(1, 0, 2)
    normal = np.zeros_like(p)
    for j in range(3):
        u, v = b - a, c - a
        cross = np.cross(u, v)
        area = np.linalg.norm(cross, axis=1)
        angle = np.arctan2(area, np.sum(u * v, axis=1))
        np.add.at(normal, t[:, j], cross * (angle / area)[:, None])
        a, b, c = b, c, a
    normal /= np.linalg.norm(normal, axis=1, keepdims=True)
    return dict(
        name=name,
        positions=p,
        triangles=t,
        normals=normal,
        colors=np.clip(np.rint(np.concatenate(colors)), 0, 255).astype(np.uint8),
        color="#ffffff",
        roughness=roughness,
    )


def _arch(origin, upper):
    # From the first premolar on one side to its counterpart on the other.
    # Crown contacts share a narrow groove. This keeps perspective and motion
    # from exposing the dark mouth through subpixel spaces between teeth.
    if upper:
        widths = (0.038, 0.052, 0.062, 0.081, 0.083, 0.060, 0.052, 0.039)
        tips = (-0.018, -0.027, -0.023, -0.0325, -0.031, -0.022, -0.025, -0.018)
        contacts = (-0.009, -0.012, -0.013, -0.017, -0.0275, -0.016, -0.012, -0.011, -0.009)
        lengths = (0.105, 0.091, 0.098, 0.081)
        depth, curve = 0.090, 2.24
    else:
        widths = (0.041, 0.053, 0.051, 0.053, 0.052, 0.052, 0.053, 0.041)
        tips = (-0.020, -0.018, -0.020, -0.019, -0.0195, -0.020, -0.017, -0.019)
        contacts = (-0.028, -0.026, -0.025, -0.024, -0.022, -0.024, -0.025, -0.026, -0.028)
        lengths = (0.072, 0.063, 0.058, 0.048)
        depth, curve = 0.131, 2.61
    edges = np.cumsum([0, *widths]) - sum(widths[:4])
    lean = np.array([0, 0.002, -0.001, 0.003, -0.0014, 0.0024, -0.0016, 0.001, 0])
    # Cross sections rise along the front, turning over at the gum line.
    profile = np.array(
        [
            [0, 0.010, 0.006],
            [0.025, 0.006, 0.014],
            [0.073, 0.004, 0.021],
            [0.18, 0.002, 0.029],
            [0.37, 0, 0.039],
            [0.59, 0.001, 0.047],
            [0.78, 0.004, 0.050],
            [0.92, 0.009, 0.045],
            [1, 0.016, 0.032],
        ]
    )
    s, setback, thickness = np.vstack((profile, profile[::-1])).T
    back = np.arange(len(s)) >= len(profile)
    positions, colors = [], []
    for i, k in enumerate((3, 2, 1, 0, 0, 1, 2, 3)):
        side = -1 if i < 4 else 1
        # Round the incisor corners, then sharpen the canine cusp. Slightly
        # different slopes and scallops keep the cutting edges irregular.
        for f in (0, 0.062, 0.16, 0.285, 0.42, 0.565, 0.715, 0.84, 0.938, 1):
            if f == 1 and i < 7:
                continue
            u = 2 * f - 1
            edge = abs(u)
            slope = lean[i] * (1 - f) + lean[i + 1] * f
            x = edges[i] + widths[i] * f + slope * (s - 0.3)
            adjacent = contacts[i + int(u >= 0)]
            corner = edge ** ((4.0, 2.6, 1.65, 2.1)[k] + 0.35 * u * side)
            bite = tips[i] + (adjacent - tips[i]) * corner
            bite += (1 - u * u) * (0.00044 * np.cos(9 * u + i) + 0.0009 * side * u)
            root = tips[i] + (1 if upper else -1) * lengths[k]
            y = bite * (1 - s) + root * s
            # Roll each facial surface into its immediate neighbors. Keep
            # a softer contact near the middle than at the crown tips.
            groove = (0.0044 + 0.006 * (s - 0.38) ** 2) * edge**3
            convexity = (0.0017 * side * u + 0.0014 * np.sin(2.6 * i)) * (1 - u * u)
            z = -depth - curve * x * x - setback + convexity - groove
            z -= back * thickness * (1 if upper else 0.83)
            positions.append(np.column_stack((x, y, z)) + origin)

            # Approximate transmitted light in the thinner enamel with a
            # cool pearl edge, blending into warmer dentine at the neck.
            body = np.array([193, 180, 162] if upper else [149, 125, 111], float)
            tip = np.array([172, 170, 164] if upper else [137, 125, 119], float)
            blend = np.exp(-s / (0.089 + 0.018 * np.sin(1.7 * i + 2 * u)))
            tint = blend[:, None] * tip + (1 - blend[:, None]) * body
            tint += (1 - u * u) * np.array([2 * np.sin(i), np.cos(i), 3 * np.sin(2 * i)])
            tint -= s[:, None] * np.array([4, 9, 17])
            falloff = 1 - 0.34 * (abs(x) / max(abs(edges))) ** 1.8
            shade = falloff * (1 - 0.60 * s**2) * (1 - 0.155 * edge**4.8)
            colors.append(tint * (shade * np.where(back, 0.50, 1))[:, None])
    shell = np.array(positions), np.array(colors)
    return _surface("OralUpper" if upper else "OralLower", [shell], 0.52)


def _tongue(origin):
    # Posterior to anterior. The midline sulcus flattens towards the tip.
    path = np.array(
        [
            [-0.605, -0.107, 0.061, 0.018],
            [-0.561, -0.101, 0.115, 0.024],
            [-0.502, -0.098, 0.147, 0.029],
            [-0.448, -0.100, 0.155, 0.029],
            [-0.391, -0.100, 0.157, 0.028],
            [-0.336, -0.099, 0.151, 0.028],
            [-0.297, -0.096, 0.135, 0.027],
            [-0.262, -0.093, 0.113, 0.025],
            [-0.238, -0.089, 0.086, 0.023],
            [-0.223, -0.086, 0.061, 0.019],
            [-0.216, -0.083, 0.036, 0.013],
            [-0.212, -0.081, 0.014, 0.006],
        ]
    )
    z, y, rx, ry = path.T[:, :, None]
    angle = 2 * np.pi * np.arange(24) / 24
    c, s = np.cos(angle), np.sin(angle)
    x = rx * c
    tip = np.clip((z + 0.42) / 0.22, 0, 1)
    top = np.maximum(0, s)
    groove = np.exp(-((x / 0.022) ** 2)) * top**4 * (1 - 0.94 * tip)
    y = y + ry * s - 0.008 * groove + 0.017 * x
    z = z - 0.21 * x * x
    p = np.stack((x, y, z), axis=2) + origin
    light = (0.48 + 0.48 * tip) * (0.58 + 0.38 * top - 0.15 * groove) - 0.11 * c**4
    color = np.array([123, 65, 66]) * light[:, :, None]
    return _surface("OralTongue", [(p, color)], 0.56)


def oral(head, poses):
    """Return three indexed primitives. Pose arrays are absolute positions."""
    origin = 0.5 * (np.asarray(head[521]) + np.asarray(head[524]))
    upper, lower = _arch(origin, True), _arch(origin, False)
    tongue = _tongue(origin)
    # The hard palate and upper teeth stay fixed. Infer the hinge motion from
    # three central points behind the lower lip, independent of lip rounding.
    pivot = origin + [0, 0.25, -0.76]
    for key in ("open", "wide", "round", "seal", "smile"):
        if key not in poses:
            continue
        pose = poses[key]
        displacement = np.mean([np.asarray(pose[i]) - head[i] for i in (558, 575, 592)], axis=0)
        angle = np.clip(-displacement[1] * 1.37, 0, 0.225) if key == "open" else 0
        if angle:
            c, s = np.cos(angle), np.sin(angle)
            turn = np.array([[1, 0, 0], [0, c, -s], [0, s, c]])
            lower["poses"] = {key: (lower["positions"] - pivot) @ turn.T + pivot}

        # The tip follows articulation more closely than the root does.
        p = tongue["positions"]
        tip = np.clip((p[:, 2] - origin[2] + 0.6) / 0.39, 0, 1)[:, None]
        delta = displacement * (tip * [0.18, 0.43, 0.54])
        delta += tip**2 * np.array(
            {
                "open": [0, 0.007, -0.012],
                "round": [0, -0.006, -0.026],
                "wide": [0, 0.014, 0.004],
                "seal": [0, 0.009, -0.002],
                "smile": [0, 0.003, 0.002],
            }[key]
        )
        tongue.setdefault("poses", {})[key] = p + delta
    return [upper, lower, tongue]
