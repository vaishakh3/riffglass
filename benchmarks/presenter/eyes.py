"""Mira's fitted corneas, animated irises, catches and lid-rooted lashes.

Units are decimetres. Poses contain absolute points on the same topology.
The upper and lower seams run from the medial to the temporal canthus.
"""

import numpy as np
from scipy.interpolate import CubicSpline
from scipy.ndimage import gaussian_filter1d

from lid_rings import SEAMS


def _step(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _rgb(a):
    return np.clip(np.rint(a), 0, 255).astype(np.uint8)


def _unit(v):
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def _mix(a, b, t):
    return a + (b - a) * t[..., None]


def _grid(rows, columns):
    i = np.arange(rows * columns).reshape(rows, columns)[:-1, :-1].ravel()
    return np.vstack(
        (np.stack((i, i + 1, i + columns), 1), np.stack((i + columns, i + 1, i + columns + 1), 1))
    ).astype(np.int32)


def _lid(edge, x):
    order = np.argsort(edge[:, 0])
    return np.stack([np.interp(x, edge[order, 0], edge[order, i]) for i in (1, 2)], -1)


class _Cornea:
    """Extend a smooth visible globe patch past the lid margin into the socket."""

    def __init__(self, top, bottom, side):
        self.side = side
        self.top, self.bottom = top, bottom
        # Anchor the globe behind the centre of the aperture. Aim both eyes
        # at the same camera point. A parallel gaze reads as distant focus.
        x = 0.95 * top[7, 0] + 0.05 * top[8, 0]
        (hi, zhi), (lo, zlo) = (_lid(lid, x) for lid in (top, bottom))
        centre = np.array([x, lo + 0.52 * (hi - lo), 0.5 * (zhi + zlo) - 0.123])
        direction = _unit(np.array([0.0, 7.39, 13.1]) - centre)
        self.x, self.y = (centre + 0.123 * direction)[:2]
        self.rx, self.ry = 0.162, 0.095
        # Choose the depth of the corneal edge from the edges of the waterlines.
        # Blending the two depths directly across the narrowing corners is unstable.
        base = np.linspace(self.x - self.rx, self.x + self.rx, 121)
        (yu, zu), (yl, zl) = (_lid(lid, base).T for lid in (top, bottom))
        cy, cz = (yu + yl) / 2, (zu + zl) / 2
        dy = np.maximum(yu - yl, 0.035)
        tilt = np.clip((zu - zl) / dy, -0.22, 0.23)
        # Inset by the thickness of the lid at its visible seam.
        peak = cz - 0.0083 + (yu - yl) ** 2 / (8 * 0.142)
        self.curve = CubicSpline(base, gaussian_filter1d(np.stack((cy, peak, tilt), 1), 5, axis=0))

    def _depth(self, x, y, dx, dy):
        cy, peak, tilt = np.moveaxis(self.curve(x), -1, 0)
        z = peak + tilt * (y - cy) - (y - cy) ** 2 / (2 * 0.142)
        # Refract the apparent iris through a cap of smaller radius than the globe.
        r2 = ((x - self.x - dx) / 0.065) ** 2 + ((y - self.y - dy) / 0.065) ** 2
        z += 0.0031 * np.square(np.maximum(1 - r2, 0))
        # Tuck the part of the globe outside the opening behind the skin.
        edge = self.side * (x - self.x)
        z -= 0.036 * (_step(0.104, 0.157, edge) + _step(-0.106, -0.161, edge))
        return z

    def surface(self, a, b, gaze=""):
        dx = 0.123 * np.sin(np.deg2rad(8.0)) if gaze == "look" else 0.0
        dy = 0.123 * np.sin(np.deg2rad(6.0)) if gaze == "up" else 0.0
        # Project a rotating globe onto its fixed socket. Fade rotation outside
        # the iris so neither lid seam is dragged along with the gaze.
        x = self.x + a + dx * np.sqrt(np.maximum(1 - (a / 0.123) ** 2, 0.0)) * _step(0.12, 0.078, np.abs(a))
        y = (
            self.y
            + b
            + dy * np.sqrt(np.maximum(1 - (b / 0.123) ** 2, 0.0)) * _step(0.094, 0.063, np.abs(b))
        )
        z = self._depth(x, y, dx, dy)
        return np.stack((x, y, z), -1)

    def globe(self, name, rng):
        u, v = np.meshgrid(np.linspace(0.0, 1.0, 49), np.linspace(1.0, 0.0, 21))
        a, b = (u.ravel() * 2 - 1) * self.rx, (1 - 2 * v.ravel()) * self.ry
        points = self.surface(a, b)

        # A smaller central radius gives a coherent corneal reflection.
        # Make its axis track the eyeball, preserving the fitted lid edges.
        def gloss(gaze):
            du = self.surface(a + 0.0003, b, gaze) - self.surface(a - 0.0003, b, gaze)
            dv = self.surface(a, b + 0.0003, gaze) - self.surface(a, b - 0.0003, gaze)
            local = _unit(np.cross(du, dv))
            shift = (self.surface(a, b, gaze) - points)[:, :2]
            curvature = _step(0.105, 0.056, np.hypot(a, b))
            radius = 0.153 - 0.056 * curvature
            axis = np.stack((a, b, radius), 1)
            axis[:, :2] += 0.75 * shift
            weight = (0.46 + 0.34 * curvature)[:, None]
            return _unit(_unit(axis) * weight + local * (1 - weight))

        poses = {g: self.surface(a, b, g) for g in ("look", "up")}
        return dict(
            name=name,
            positions=points,
            normals=gloss(""),
            triangles=_grid(*u.shape),
            uv=np.stack((u.ravel(), v.ravel()), 1),
            texture=self.texture(rng),
            color="#ffffff",
            roughness=0.50,
            poses=poses,
            poseNormals={g: gloss(g) for g in poses},
        )

    def texture(self, rng):
        # Match pixel centres to GLB UVs, top row first. Independent detail
        # draws keep pigment changes from moving the animated lash roots.
        x, y = np.meshgrid(
            ((np.arange(448) + 0.5) / 224 - 1) * self.rx, (1 - (np.arange(256) + 0.5) / 128) * self.ry
        )
        detail = np.random.default_rng(9279 + self.side)
        t = self.side * x
        r = np.hypot(x, y) / 0.061
        a = np.arctan2(y, x) / (2 * np.pi)

        # Cooler and slightly translucent at the limbus. The flesh colour
        # of the medial canthus shows through the conjunctiva more strongly.
        corner = _step(0.064, 0.133, np.abs(t))
        white = _mix(np.array([166.0, 163.0, 156.0]), np.array([106.0, 79.0, 72.0]), corner)
        white -= _step(-0.077, -0.125, t)[..., None] * np.array([0, 14, 11])
        white -= np.exp(-(((r - 1.01) / 0.16) ** 2))[..., None] * np.array([22, 16, 7])
        density = np.zeros_like(x)
        for k in (-1, 1):
            u = k * x
            for _ in range(5):
                at = rng.uniform(-0.035, 0.034) + rng.uniform(-0.22, 0.22) * (u - 0.1)
                phase = rng.uniform(0, 6)
                at += 0.0025 * np.sin(u * 200 + phase) + 0.0009 * np.cos(u * 490 + phase)
                start = rng.uniform(0.061, 0.099)
                strength = _step(start - 0.005, 0.119, u)
                vessel = np.exp(-(((y - at) / (0.00039 + 0.00036 * strength)) ** 2)) * strength
                # One finer, fading tributary. A warm halo softens both walls.
                fork = at + detail.uniform(-0.46, 0.46) * (0.104 - u)
                vessel += 0.58 * np.exp(-(((y - fork) / 0.00050) ** 2)) * strength * _step(0.105, 0.096, u)
                vessel += 0.19 * np.exp(-(((y - at) / 0.00185) ** 2)) * strength
                density += vessel
        # Multiplicative attenuation keeps overlapping vessels translucent.
        white *= np.exp(-density[..., None] * np.array([0.047, 0.32, 0.28]))

        def waves(n, angle, source=rng):
            values = source.normal(size=n)
            return np.interp((angle % 1.0) * n, np.arange(n + 1), np.r_[values, values[0]])

        # Fine radial strands ride on wider bands of melanin. Keep the
        # wide structure visible even when the iris spans only 25–30 pixels.
        pupil = 0.353 + 0.003 * waves(37, a)
        edge = 1.0 + 0.009 * waves(42, a)
        d = r + 0.009 * waves(64, a)
        roots = a + 0.003 * np.sin(6 * r + 10 * np.pi * a) + 0.005 * waves(28, a) * (r - 0.4)
        radial = waves(107, roots)
        fine = waves(270, roots + 0.0006 * np.sin(52 * np.pi * a + 10 * r))
        loops = waves(29, a)
        bundles = waves(48, roots)
        sectors = waves(13, roots, detail)
        ochre = _step(0.86, 0.39, d + 0.082 * loops + 0.065 * sectors)
        iris = _mix(np.array([63.0, 59.0, 42.0]), np.array([109.0, 66.0, 32.0]), ochre)
        # An irregular collarette divides the inner ring from the more
        # diffuse, olive ciliary zone. Dark crypts break up its outer margin.
        border = 0.52 + 0.055 * loops + 0.017 * radial
        contrast = 8 * radial + 5 * fine + 9 * bundles + 9 * sectors
        contrast += 20 * np.exp(-(((d - border) / 0.036) ** 2))
        contrast -= 25 * np.exp(-(((d - border - 0.073) / 0.084) ** 2)) * _step(-0.85, 0.67, -bundles)
        for circle in (0.705, 0.805, 0.854):
            contrast -= (
                12 * np.exp(-(((d - circle - 0.017 * loops) / 0.012) ** 2)) * _step(-0.72, 0.64, fine)
            )
        iris += contrast[..., None] * np.array([1.0, 0.81, 0.54])
        # A few isolated pigment spots and interrupted pale stromal flecks.
        for i in range(13):
            radius = detail.uniform(0.57, 0.86)
            phase = detail.uniform(-np.pi, np.pi)
            px, py = 0.061 * radius * np.array([np.cos(phase), np.sin(phase)])
            size = detail.uniform(0.0008, 0.0023)
            spot = np.exp(-((x - px) ** 2 + (y - py) ** 2) / size**2)
            iris += spot[..., None] * ([39, 31, 11] if i % 3 else [-42, -34, -17])
        # Even dense pigment transmits a small amount of scattered light.
        iris = np.maximum(iris, [23.0, 15.0, 11.0])
        iris = _mix(iris, np.array([32.0, 29.0, 25.0]), _step(edge - 0.175, edge - 0.022, d))
        iris = _mix(iris, np.array([42.0, 25.0, 16.0]), _step(pupil + 0.090, pupil, d))
        iris = _mix(iris, np.array([17.0, 13.0, 12.0]), _step(pupil + 0.010, pupil - 0.008, r))
        tex = _mix(iris, white, _step(edge - 0.055, edge + 0.078, r))
        tex += rng.normal(0, 1.55, x.shape)[..., None]
        # Broad socket falloff for native playback. The moving lid adds
        # a narrower contact shadow in the offline material.
        high, low = (_lid(lid, self.x + x[0])[:, 0] - self.y for lid in (self.top, self.bottom))
        high = gaussian_filter1d(high, 17)
        low = gaussian_filter1d(low, 17)
        shade = (1 - 0.27 * _step(0.048, -0.010, high - y)) * (1 - 0.12 * _step(0.025, -0.006, y - low))
        return _rgb(tex * shade[..., None])

    def catches(self, name):
        # The warm key is above the viewer's left. Reflection tracks only
        # part of the iris excursion as the cornea turns.
        centres, faces = [], []
        for u, v, w, h in (
            (-0.017, 0.0125, 0.0058, 0.0041),
            (-0.008, 0.016, 0.0017, 0.0021),
            (0.021, -0.014, 0.0015, 0.0010),
        ):
            idx = len(centres)
            centres.append((u, v))
            for i in range(12):
                angle = 2 * np.pi * i / 12
                c, s = np.cos(angle), np.sin(angle)
                centres.append((u + w * c - 0.2 * h * s, v + h * s + 0.13 * w * c))
                faces.append((idx, idx + 1 + i, idx + 1 + (i + 1) % 12))
        a, b = np.array(centres).T

        def surface(g=""):
            dx = 0.123 * np.sin(np.deg2rad(8.0)) if g == "look" else 0.0
            dy = 0.123 * np.sin(np.deg2rad(6.0)) if g == "up" else 0.0
            x, y = self.x + a + 0.60 * dx, self.y + b + 0.60 * dy
            # A fixed positive offset can intersect the globe when the
            # animator uses a negative weight for left/down. Reserve up to
            # .27 mm for linear extrapolation of this convex patch.
            lift = 0.00188 - 0.0009 * (g == "look") - 0.00025 * (g == "up")
            return np.stack((x, y, self._depth(x, y, dx, dy) + lift), 1)

        return dict(
            name=name,
            positions=surface(),
            triangles=np.array(faces),
            color="#fff4dc",
            roughness=0.34,
            poses={g: surface(g) for g in ("look", "up")},
        )


def _lashes(name, upper, edges, side, rng):
    count = 74 if upper else 34
    # Slightly uneven clusters leave negative space between neighbouring lashes.
    t = (np.arange(count) + rng.uniform(0.08, 0.92, count)) / count
    t += 0.0038 * np.sin(2 * np.pi * 17 * t)
    t = np.clip(t, 0, 1)
    arc = np.cumsum(np.r_[0.0, np.linalg.norm(np.diff(edges[0][0], axis=0), axis=1)])
    roots = np.interp((0.18 + 0.785 * t) * arc[-1], arc, np.arange(len(arc)))
    seg = np.minimum(roots.astype(int), len(arc) - 2)
    frac = (roots - seg)[:, None]
    width = rng.uniform(0.18, 0.59, (count, 1))
    size = (0.043 + 0.024 * np.sin(2.54 * t)) if upper else (0.023 + 0.012 * np.sin(2.95 * t))
    size *= rng.uniform(0.78, 1.1, count)
    radius = rng.uniform(0.00047, 0.00072, count) * (0.95 if upper else 0.7)
    curl = rng.uniform(-0.11, 0.11, count)
    fan = side * (-0.22 + 0.91 * t + rng.uniform(-0.1, 0.1, count))
    # Three-sided tapered shafts use four rings, a tip and a flat root.
    faces = [[0, 2, 1]]
    for j in range(3):
        for k in range(3):
            a, b = j * 3 + k, j * 3 + (k + 1) % 3
            faces += [[a, b, a + 3], [b, b + 3, a + 3]]
        faces.append([9 + j, 9 + (j + 1) % 3, 12])
    triangles = np.vstack([np.array(faces) + i * 13 for i in range(count)])

    def strands(edge, rim, closed):
        def sample(e):
            return e[seg] + frac * (e[seg + 1] - e[seg])

        start = sample(edge) * (1 - width) + sample(rim) * width
        # Keep roots just under their own seam, even in the posed mesh.
        start[:, 2] -= 0.00025
        u = np.array([0.0, 0.22, 0.5, 0.76, 1.0])[None, :]
        x = fan[:, None] * (0.87 + 0.17 * u)
        y = (-0.79 + 0.49 * u if closed else -0.05 + 0.68 * u) if upper else -0.73 + 0.29 * u
        y = y + curl[:, None]
        z = 0.96 - 0.27 * u * u if upper and not closed else np.ones_like(u) * 0.91
        vec = np.stack(np.broadcast_arrays(x, y, z), -1)
        centre = start[:, None, :] + (size[:, None] * u)[..., None] * _unit(vec)
        tangent = _unit(np.gradient(centre, axis=1)[:, :4])
        e1 = _unit(np.cross([0.0, 1.0, 0.0], tangent))
        e2 = np.cross(tangent, e1)
        a = 2 * np.pi * np.arange(3) / 3
        section = e1[:, :, None, :] * np.cos(a)[:, None] + e2[:, :, None, :] * np.sin(a)[:, None]
        r = radius[:, None] * (1 - u[:, :4] ** 1.6)
        rings = centre[:, :4, None, :] + r[:, :, None, None] * section
        return np.concatenate((rings.reshape(count, 12, 3), centre[:, -1:]), 1).reshape(-1, 3)

    poses = {"blink": strands(*edges[1], True)}
    if len(edges) == 3:
        # Shift the roots with the smiling lid, preserving the blink curl when
        # the host adds both target displacements to the same neutral mesh.
        poses["smile"] = strands(*edges[2], False)
    return dict(
        name=name,
        positions=strands(*edges[0], False),
        triangles=triangles,
        color="#2e1a17" if upper else "#44261e",
        roughness=0.56,
        poses=poses,
    )


def eyes(head, blink, smile=None):
    """Build independent CCW GLB primitives from absolute head poses."""
    out = []
    for side, rows, tag in zip((-1, 1), SEAMS, ("R", "L")):
        rng = np.random.default_rng(3913 + side)

        def points(pose):
            return [np.array([pose[i] for i in row]) for row in rows]

        poses = [points(pose) for pose in (head, blink, smile) if pose is not None]
        globe = _Cornea(*poses[0][:2], side)
        out.append(globe.globe("Eye" + tag, rng))
        out.append(globe.catches("EyeCatch" + tag))
        for i, part in enumerate(("Upper", "Lower")):
            edges = [(p[i], p[i + 2]) for p in poses]
            out.append(_lashes("Eye" + part + tag, i == 0, edges, side, rng))
    return out
