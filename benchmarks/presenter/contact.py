"""Probe Mira’s posed mouth. Input meshes use decimetres, measurements use mm."""

import numpy as np
from cast import STUDIO

from cues import FPS, sample


def _hits(vertices, triangles, width, height):
    """Nearest +Z at pixel centres. Expand triangle bounds in small batches."""
    p = vertices[triangles]
    a, b, c = p.transpose(1, 0, 2)
    u, v = b - a, c - a
    det = u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]
    lo = np.maximum(0, np.ceil(p[:, :, :2].min(1)).astype(int))
    hi = np.minimum([width - 1, height - 1], np.floor(p[:, :, :2].max(1)).astype(int))
    span = np.maximum(0, hi - lo + 1)
    count = np.where(det > 1e-12, span[:, 0] * span[:, 1], 0)
    end = count.cumsum()
    active = np.flatnonzero(count)
    cuts = np.flatnonzero(np.diff(end[active] // 65536)) + 1
    for chunk in np.split(active, cuts):
        if not len(chunk):
            continue
        j = np.repeat(chunk, count[chunk])
        offset = end[chunk] - count[chunk]
        k = np.arange(len(j)) - np.repeat(offset - offset[0], count[chunk])
        x = lo[j, 0] + k % span[j, 0]
        y = lo[j, 1] + k // span[j, 0]
        dx, dy = x - a[j, 0], y - a[j, 1]
        s = (dx * v[j, 1] - dy * v[j, 0]) / det[j]
        t = (dy * u[j, 0] - dx * u[j, 1]) / det[j]
        hit = (s >= -1e-9) & (t >= -1e-9) & (s + t <= 1 + 1e-9)
        z = a[j, 2] + s * u[j, 2] + t * v[j, 2]
        yield (x + y * width)[hit], z[hit]


def _view(weights, origin, lift, camera):
    # Riffglass joint order X, Y, Z. Sight along the selected camera's ray
    # through the moving mouth, using the studio pivot and breath amplitude.
    angles = np.radians([weights[k] for k in ("pitch", "yaw", "roll")])
    x, y, z = np.cos(angles)
    i, j, k = np.sin(angles)
    turn = np.array(
        [
            [z * y, z * j * i - k * x, z * j * x + k * i],
            [k * y, k * j * i + z * x, k * j * x - z * i],
            [-j, y * i, y * x],
        ]
    )
    pivot = np.array([0.0, 6.9, 0.32])
    mouth = turn @ (origin - pivot) + pivot + [0.0, 0.014 * lift, 0.0]
    front = 10.0 * np.asarray(camera) - mouth
    front /= np.linalg.norm(front)
    right = np.cross([0.0, 1.0, 0.0], front)
    right /= np.linalg.norm(right)
    return np.stack((right, np.cross(front, right), front)) @ turn


def _silhouette(surface, lips, padding):
    """Classify empty edge rays outside a padded box of the posed lips.

    A cheek silhouette can enter this fixed grid in a three-quarter view.
    Keep every oral hit and every interior hole, even far from the seam.
    Never flood across the protected lip box into an apparent opening.
    """
    from scipy.ndimage import binary_propagation

    y, x = np.ogrid[: surface.shape[0], : surface.shape[1]]
    low = lips.min(0) - padding
    high = lips.max(0) + padding
    outside = (x < low[0]) | (x > high[0]) | (y < low[1]) | (y > high[1])
    empty = outside & (surface < 0)
    border = np.zeros_like(empty)
    border[[0, -1], :] = True
    border[:, [0, -1]] = True
    return binary_propagation(empty & border, mask=empty)


def check_contacts(head, poses, tracks, kits, *, camera=STUDIO.eye, roll=None, blade=None):
    """Probe the selected view at frame starts and three frontal poses.

    The aperture counts rays missing facial skin, including any exposed oral
    geometry. Only empty border regions outside the padded lip projection
    are excluded. The signed vertical gap uses central landmarks. The
    orthographic grid approximates visibility before shading or subdivision.
    """
    points = [521, 524]
    origin = (head[521] + head[524]) * 0.5
    parts = {p["name"]: p for key in ("face", "oral") for p in kits[key]}
    skin = parts["Face"]["positions"]
    lip = [np.argmin(np.linalg.norm(skin - head[i], axis=1)) for i in points]
    for key in ("neutral", "seal", "open"):
        model, vertices = (head, skin) if key == "neutral" else (poses[key], parts["Face"]["poses"][key])
        if not np.allclose(vertices[lip], [model[i] for i in points], atol=1.0e-5, rtol=0):
            raise ValueError(f"Mismatched {key} lip landmarks")

    # Import can split and reorder vertices. Match the donor lip rings by
    # position in the rest face, just as for the two centre marks above.
    from head import SOURCE

    rings = [head[i] for row in SOURCE["rings"]["mouth"] for i in row]
    rim = np.array([np.argmin(np.sum((skin - v) ** 2, axis=1)) for v in rings])
    if not np.allclose(skin[rim], rings, atol=1.0e-5, rtol=0):
        raise ValueError("Mismatched lip rings")
    regions = []
    for name in ("Face", "Mouth", "OralUpper", "OralLower", "OralTongue"):
        obj = parts[name]
        base = obj["positions"] - origin
        tri = obj["triangles"]
        changes = {k: v - obj["positions"] for k, v in obj.get("poses", {}).items()}
        if not all(np.isfinite(a).all() for a in (base, *changes.values())):
            raise ValueError(f"Non-finite {name} geometry")
        if name == "Face":
            # The default performance stays well inside this padded local window.
            near = np.all(
                (base[tri].max(1) > [-0.40, -0.38, -0.80]) & (base[tri].min(1) < [0.40, 0.30, 0.34]), axis=1
            )
            tri = tri[near]
        regions.append((base, tri, changes))

    if roll is not None:
        from labiodental import apply, pitch

        angles = pitch(roll)

    if blade is not None:
        from labiodental import _separated, pitch
        import tongue

        elevations = pitch(blade)

    def measure(weights, step, view, angle=0, elevation=0):
        # 60 mm across, from 20 mm below the rest centre to 11 mm above.
        width, height = round(60 / step), round(31 / step)
        depth = np.full(width * height, -np.inf)
        surface = np.full(depth.size, -1, dtype=np.int8)
        obstacles = []
        for tag, (base, triangles, changes) in enumerate(regions):
            posed = base.copy()
            for key, change in changes.items():
                if weights.get(key):
                    posed += weights[key] * change
            if (angle and tag < 2) or (elevation and tag == 4):
                # Convert from mouth-centred decimetres to the source mesh in metres.
                rest, points = (base + origin) / 10, (posed + origin) / 10
                if tag == 4:
                    corrected = tongue.apply(rest, points, blade["origin"], elevation)
                else:
                    corrected = apply(rest, points, roll["origin"], angle)
                changed = np.any(corrected != points, axis=1)
                nearby = triangles[changed[triangles].any(axis=1)]

                def normals(vertices):
                    a, b, c = vertices[nearby].transpose(1, 0, 2)
                    return np.cross(b - a, c - a)

                before, after = normals(points), normals(corrected)
                projection = (before * after).sum(axis=1)
                if tag == 4:
                    if np.any(projection <= .35 * (before * before).sum(axis=1)):
                        raise ValueError("Raised tongue folds a local triangle")
                elif np.any(projection <= 0):
                    raise ValueError("Rolled lip folds a local triangle")
                posed = corrected * 10 - origin
            if elevation and 1 <= tag <= 3:
                # Check the actual posed lining and both arches in mm.
                obstacles.append(posed[triangles] * 100)
            if elevation and tag == 4 and not _separated(posed[triangles] * 100, np.vstack(obstacles)):
                raise ValueError("Raised tongue too close to the lining or dental arches")
            if tag == 0:
                gap = (posed[lip[0]] - posed[lip[1]]) @ view[1]
            xyz = (posed @ view.T) * (100 / step)
            xyz[:, :2] += [width / 2 - 0.5, 20 / step - 0.5]
            if tag == 0:
                lips = xyz[rim, :2]
            for at, d in _hits(xyz, triangles, width, height):
                np.maximum.at(depth, at, d)
                surface[at[d >= depth[at]]] = tag
        teeth = (surface == 2) | (surface == 3)

        def area(mask):
            return round(float(mask.sum()) * step**2, 4)

        aperture = surface != 0
        excluded = {}
        if np.any(surface < 0):
            background = _silhouette(surface.reshape(height, width), lips, 2.0 / step)
            aperture &= ~background.ravel()
            if background.any():
                excluded["backgroundMm2"] = area(background)

        return dict(
            centreGapMm=round(float(gap) * 100, 4),
            openingMm2=area(aperture),
            **excluded,
            teethMm2=area(teeth),
            tongueMm2=area(surface == 4),
            maxToothColumnMm=round(float(teeth.reshape(height, width).sum(0).max()) * step, 3),
        )

    def verify(label, row):
        # The two central lip margins can overlap slightly under pressure.
        if row["openingMm2"] or not -2 <= row["centreGapMm"] <= 0:
            raise ValueError(f"Lips fail to meet cleanly at {label}: {row}")

    neutral = measure({}, 0.05, np.eye(3))
    seal = measure({"seal": 1}, 0.05, np.eye(3))
    verify("neutral", neutral)
    verify("seal", seal)
    opened = measure({"open": 1}, 0.05, np.eye(3))
    if min(opened["teethMm2"], opened["tongueMm2"], opened["centreGapMm"]) <= 0:
        raise ValueError(f"Open mouth must reveal teeth and tongue: {opened}")

    rows, closed = [], []
    breath = np.array(tracks["breath"])[:, 1]
    span = np.ptp(breath) or 1.0
    lenses = np.broadcast_to(camera, (5 * FPS, 3))
    for frame in range(5 * FPS):
        weights = {k: sample(keys, frame / FPS) for k, keys in tracks.items()}
        lift = (weights["breath"] - breath[0]) / span
        angle = angles[frame] if roll is not None else 0
        view = _view(weights, origin, lift, lenses[frame])
        elevation = elevations[frame] if blade is not None else 0
        row = dict(frame=frame, **measure(weights, 0.2, view, angle, elevation))
        if angle and (row["centreGapMm"] <= 0 or not row["teethMm2"] or weights["seal"] == 1):
            raise ValueError(f"Incompatible labiodental contact on frame {frame}")
        if weights["seal"] == 1:
            verify(f"frame {frame}", row)
            closed.append(row)
        if weights["open"] >= 0.5 and (not row["teethMm2"] or row["centreGapMm"] <= 0):
            raise ValueError(f"Half-open or wider pose hides the teeth: {row}")
        rows.append(row)
    return dict(
        lipContact=dict(
            frames=len(rows),
            frameStepMm=0.2,
            staticStepMm=0.05,
            neutral=neutral,
            seal=seal,
            open=opened,
            fullSeals=closed,
            **({"labiodental": [rows[i] for i in np.flatnonzero(angles)]} if roll is not None else {}),
            **({"tongueLift": [rows[i] for i in np.flatnonzero(elevations)]} if blade is not None else {}),
            noOpeningFrames=[r["frame"] for r in rows if not r["openingMm2"]],
            widestOpening=max(rows, key=lambda r: r["openingMm2"]),
            mostTeeth=max(rows, key=lambda r: r["teethMm2"]),
            maxToothColumnMm=max(r["maxToothColumnMm"] for r in rows),
        )
    )
