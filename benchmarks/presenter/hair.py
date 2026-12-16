"""Mira's coiffure. Coordinates follow the neutral portrait mesh, Y up, +Z front."""

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.interpolate import PchipInterpolator, RBFInterpolator, CubicSpline

X, Y, Z = np.eye(3)
PI = np.pi


def _unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-10)


def _ease(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def _gauss(x):
    return np.exp(-x * x)


def _comb(curves, sigma):
    """Relax tight local bends while keeping the roots and gathering points fixed."""
    t = np.linspace(0, 1, curves.shape[-2])[:, None]
    smooth = gaussian_filter1d(curves, sigma, axis=-2, mode="nearest")
    delta = curves - smooth
    return smooth + delta[..., :1, :] * (1 - t) ** 5 + delta[..., -1:, :] * t**5


def _strand_maps(seed=437):
    """Pigment and tangent-space maps share the same drifting fibre directions."""
    rng = np.random.default_rng(seed)
    v, u = np.mgrid[0:512, 0:512] / 512

    def band(x, count):
        stops = rng.normal(size=count)
        i = np.floor(count * x).astype(int)
        r = _ease(count * x - i)
        return stops[i % count] * (1 - r) + stops[(i + 1) % count] * r

    # Frequency bands correspond to broad locks, bundles and individual fibres.
    # Gentle shifts along the comb keep the highlights from becoming ruled lines.
    x = u + 0.008 * np.sin(2 * PI * (1.7 * v + u + 0.08 * np.sin(4 * PI * u)))
    x += 0.0036 * band(u, 16) * np.sin(11 * v + band(u, 14))
    x += 0.0018 * np.sin(25 * v + band(u, 44))
    broad = band(x, 21)
    bundle = band(x + 0.0008 * np.cos(18 * v), 72)
    fine = band(x, 132)
    silk = band(x + 0.0012 * np.sin(23 * v), 316)
    side = np.cos(13 * v + 1.2 * band(x, 24))
    glints = np.maximum(0, silk - 0.60) * (0.62 + 0.38 * side)
    satin = 0.5 + 0.5 * np.cos(15 * v + 1.4 * band(x, 22) + 4 * np.sin(PI * x))
    tone = 35.5 + 3 * broad + 6.4 * bundle + 6.2 * fine + 6.5 * silk + 8.8 * glints + 5 * satin
    # Thin bundles at the hairline pick up light and warm colour from the skin.
    root = 1 - _ease(v / np.clip(0.055 + 0.014 * broad + 0.012 * fine, 0.025, 0.09))
    tone += root * (28 + 7 * bundle + 6 * silk)
    tone *= 1 + 0.018 * rng.standard_normal(u.shape)
    tint = 1.25 * band(x, 43)
    rgb = np.stack((tone + tint, 0.691 * tone + 1, 0.595 * tone + 1.3 - tint), -1)
    # Cross-fibre slopes dominate. Green stays small to keep the lengthwise sheen.
    field = 1.43 * bundle + 0.78 * fine + 0.48 * silk
    du = np.roll(field, 1, axis=1) - np.roll(field, -1, axis=1)
    dv = np.gradient(field, axis=0)
    nx = 0.74 * np.tanh(0.52 * du)
    ny = 0.12 * np.tanh(4.1 * dv)
    nz = np.sqrt(1 - nx * nx - ny * ny)
    normal = np.stack((nx, ny, nz), -1)
    return np.clip(rgb, 5, 100).astype("u1"), np.rint(127.5 + 127.5 * normal).astype("u1")


class _Mesh:
    """Group connected grids into a draw call, with wound, unit-weighted normals."""

    def __init__(self):
        self.p, self.tri, self.data, self.count = [], [], [], 0

    def patch(self, p, n, data):
        m, k = p.shape[:2]
        a = (np.arange(m - 1)[:, None] * k + np.arange(k - 1)).ravel()
        f = np.concatenate((np.stack((a, a + k, a + 1), 1), np.stack((a + 1, a + k, a + k + 1), 1)))
        points = p.reshape(-1, 3)
        faces = points[f]
        c = np.cross(faces[:, 1] - faces[:, 0], faces[:, 2] - faces[:, 0])
        target = np.broadcast_to(n, p.shape).reshape(-1, 3)
        orientation = np.sum(c * target[f[:, 0]], axis=1)
        if m == 2 and np.any(orientation <= 0):
            # Do not export a rootlet doubled back on itself.
            return
        if orientation.sum() < 0:
            f = f[:, [0, 2, 1]]
        self.tri.append(f + self.count)
        self.p.append(points)
        self.data.append(data.reshape(len(points), -1))
        self.count += len(points)

    def sheet(self, p, n, u, v):
        self.patch(p, n, np.stack(np.broadcast_arrays(u, v), -1))

    def filament(self, path, facing, width, tint):
        """Tapered fibres. The camera-facing bias only affects their edge-on width."""
        path = _comb(path, 0.71)
        tangent = _unit(np.gradient(path, axis=0))
        right = _unit(np.cross(tangent, facing))
        # Tight baby curls at the notch over an ear can reverse a ribbon edge.
        # Trim these strands, and taper widths to fit the local bend radius.
        if np.min(np.sum(tangent[1:] * tangent[:-1], axis=1)) < 0.13:
            return
        step = np.linalg.norm(np.diff(path, axis=0), axis=1)
        width = np.minimum(width, 0.77 * np.minimum(np.r_[step[0], step], np.r_[step, step[-1]]))
        spread = right * width[:, None] * 0.5
        points = np.stack((path - spread, path + spread))
        self.patch(points, facing, np.broadcast_to(tint, points.shape))

    def finish(self, name, roughness, texture=None):
        p, f, a = (np.concatenate(parts) for parts in (self.p, self.tri, self.data))
        t = p[f]
        cross = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
        n = np.zeros_like(p)
        for ix in f.T:
            np.add.at(n, ix, _unit(cross))
        item = dict(
            name=name,
            positions=p.astype("f"),
            triangles=f.astype("i"),
            normals=_unit(n).astype("f"),
            color="#ffffff",
            roughness=roughness,
        )
        if texture is not None:
            item.update(uv=a.astype("f"), texture=texture)
        else:
            item.update(colors=np.clip(a, 0, 255).astype(np.uint8))
        return item


class _Parting:
    """Star-shaped chart around the point where the hair gathers behind the crown."""

    part = 0.394
    pole = Y * np.cos(0.33) - Z * np.sin(0.33)
    fore = Y * np.sin(0.33) + Z * np.cos(0.33)
    size = np.array([0.70, 0.90, 0.92])

    def __init__(self, head):
        self.origin = np.asarray(head[882]) + [0, -0.895, 0.032]
        # The brow, sides, nape and crown contribute samples to a smooth radial fit.
        # In particular, exclude the pinnae and the inset orbits from the fit.
        xyz = np.array(list(head.values())) - self.origin
        x, y, z = xyz.T
        q = xyz / self.size
        r = np.linalg.norm(q, axis=1)
        valid = (
            (y > 0.145)
            | ((y > -0.18) & (abs(x) > 0.56) & (z > 0.115))
            | ((y > -0.88) & (z < -0.302))
            | ((y > -0.145) & (abs(x) < 0.72) & (z < -0.132))
        )
        valid &= ((r > 0.84) | (y < -0.38)) & (r < 1.22)
        pts = q[valid]
        self.radius = RBFInterpolator(_unit(pts), r[valid], smoothing=0.0008)
        # Longitude and opening angle of the root line at temples, sideburns,
        # notch above each ear, and nape. Small asymmetries are added below.
        self.root = PchipInterpolator(
            [
                0,
                0.105,
                0.225,
                0.345,
                0.47,
                0.57,
                0.71,
                0.805,
                0.89,
                1.01,
                1.09,
                1.17,
                1.30,
                1.375,
                1.42,
                1.48,
                1.55,
                1.64,
                1.81,
                1.94,
                2.045,
                2.19,
                2.43,
                2.7,
                2.96,
                PI,
            ],
            [
                1.346,
                1.333,
                1.312,
                1.319,
                1.344,
                1.389,
                1.452,
                1.498,
                1.528,
                1.568,
                1.641,
                1.728,
                1.832,
                1.897,
                1.906,
                1.793,
                1.666,
                1.618,
                1.626,
                1.674,
                1.815,
                1.993,
                2.07,
                2.11,
                2.095,
                2.106,
            ],
        )

    def sample(self, d, v, offset=0, root_delta=0, coverage=1):
        """d runs across strands from the part, v follows the comb from root to tie."""
        d, v = np.broadcast_arrays(d, v)
        s = (self.part + d + PI) % (2 * PI) - PI
        opening = self.root(abs(s))
        opening += 0.007 * np.sin(17 * s + 0.5) + 0.003 * np.sin(41 * s) + 0.002 * np.sin(95 * s)
        opening += (
            0.010 * np.sin(3 * s - 0.6)
            + 0.024 * _gauss((s + 0.42) / 0.32)
            - 0.017 * _gauss((s - 0.67) / 0.26)
        )
        w = _ease(v / 0.82)
        a = opening * (1 - v) * (1 - w) + 1.58 * (1 - v) * w + 0.073 * v + root_delta
        # More volume on the long side of the part. Its locks curve out across
        # the forehead first, then turn back in two shallow waves.
        fan = 0.392 * np.tanh(3.6 * d) * _gauss(d / 1.16) - 0.191 * _gauss((d + 0.08) / 0.78)
        wave = np.sin(PI * v) * (0.026 * np.sin(9 * v + 3 * s) + 0.011 * np.cos(11 * v - 6 * s))
        b = s + fan * np.sin(PI * v**0.96) * (1.37 - 0.68 * v) + wave + 0.11 * v * v
        tangent = np.cos(b)[..., None] * self.fore + np.sin(b)[..., None] * X
        q = np.cos(a)[..., None] * self.pole + np.sin(a)[..., None] * tangent
        radius = self.radius(q.reshape(-1, 3)).reshape(d.shape)
        p = self.origin + self.size * q * radius[..., None]
        n = _unit(q / self.size)
        f = _gauss((s + 0.40) / 0.98)
        height = 0.057 + 0.105 * f + 0.037 * _gauss((s - 0.73) / 0.48)
        height += (
            0.012 * np.cos(11 * s - 5 * v) + 0.006 * np.cos(24 * s + 7 * v) + 0.003 * np.sin(49 * s - 8 * v)
        ) * (0.48 + 0.52 * f)
        height *= 0.85 + 0.16 * np.sin(PI * v * 1.11) + 0.055 * np.cos(11 * v + 1.8 * s)
        height *= 1 - 0.42 * _ease((v - 0.60) / 0.36)
        # Narrow, tapering scalp seam and soft hairline under the individual roots.
        closure = _ease((v - 0.36) / 0.28)
        parting = 1 - (1 - closure) * np.exp(-np.maximum(0, abs(d) - 0.006) / 0.044)
        lift = height * parting * (1 - np.exp(-10.9 * v))
        lift -= 0.019 * np.exp(-42 * v) + 0.010 * (1 - parting) ** 3
        return p + n * (lift * coverage + offset)[..., None], n

    def foundation(self, mesh):
        v = np.r_[0, 0.013, 0.027, 0.045, 0.069, 0.098, 0.136, np.linspace(0.174, 1, 23)]
        spans = [
            np.r_[0, 0.006, 0.014, 0.027, 0.044, 0.065, 0.09, 0.119, np.linspace(0.15, 0.92, 20)],
            np.linspace(0.92, 1.89, 25),
            np.linspace(1.89, PI, 17),
        ]
        for sign in [-1, 1]:
            for d in spans:
                p, n = self.sample(sign * d[:, None], v)
                u = (d - d[0]) / (d[-1] - d[0])
                if d[0] == 0:
                    u = u**0.77
                mesh.sheet(p, n, 0.004 + 0.992 * u[:, None], 0.003 + v * 0.994)

    def locks(self, mesh, rng):
        """Raised, tapered sections following the main sweep and breaking its gloss."""
        for sign in [-1, 1]:
            roots = np.r_[
                0.042,
                0.107,
                0.205,
                0.315,
                0.44,
                0.596,
                0.762,
                0.93,
                1.08,
                1.20,
                1.34,
                1.51,
                1.68,
                1.84,
                2.04,
                2.27,
                2.53,
                2.81,
                3.075,
            ]
            roots += rng.uniform(-0.018, 0.018, len(roots))
            for root in roots:
                u, t = np.linspace(-1, 1, 5)[:, None], np.linspace(0, 1, 18)
                phase = rng.random() * 2 * PI
                v = 0.008 + t * rng.uniform(0.72, 0.96)
                swell = np.sin(PI * t) ** 0.77
                width = min(0.108, 0.027 + root * 0.30) * rng.uniform(0.7, 1.24)
                sweep = width * (0.32 * np.sin(2.9 * PI * t + phase) + 0.16 * np.sin(17 * t + phase))
                x = sign * (root + sweep + width * u * (0.14 + 0.86 * swell**0.80))
                contour = 0.50 + 0.50 * np.cos(PI * u)
                bulge = rng.uniform(0.026, 0.044) * (0.64 + 0.36 * np.cos(12 * t + phase))
                offset = -0.013 + bulge * swell**0.85 * (0.45 + 0.95 * contour)
                p, n = self.sample(x, v, offset)
                p = _comb(p, 0.54)
                a = rng.uniform(0.02, 0.77)
                mesh.sheet(p, n, a + width * 0.93 * (u + 1), v)

    def details(self, threads, rng):
        # Soft, broken hairline, with fine curved baby hairs onto the temples.
        roots = np.r_[rng.uniform(-1.57, 1.57, 38), rng.uniform(-PI, PI, 37)]
        s = roots[:, None] - self.part
        t = np.linspace(0.0, 1.0, 8)
        a = rng.uniform(0.046, 0.144, s.shape)
        drift = rng.uniform(-0.043, 0.043, s.shape)
        lean = -0.032 * np.sign(roots[:, None])
        d = s + (drift + lean) * np.sin(PI * t) + drift * t
        v = a * t
        p, n = self.sample(d, v, 0.002 + 0.013 * np.sin(PI * t))
        # Advance the root in the surface tangent plane, rather than out through skin.
        tangent = _unit(p[:, 2] - p[:, 0])
        tangent = _unit(tangent - np.sum(tangent * n[:, 0], 1)[:, None] * n[:, 0])
        p -= tangent[:, None, :] * (rng.uniform(0, 0.037, s.shape) * (1 - t) ** 3)[..., None]
        p += n * (rng.uniform(0.009, 0.016, s.shape) * (1 - t) ** 3)[..., None]
        for a, b in zip(p, n):
            width = rng.uniform(0.002, 0.006) * (0.11 + 0.89 * np.sin(PI * t) ** 0.55)
            threads.filament(
                a, _unit(b + 0.35 * Z), width, rng.uniform(0.68, 1.39) * np.array([40, 26, 19])
            )

        # Fine, lifted loops spring free at differing lengths along the main waves.
        t = np.linspace(0.0, 1.0, 14)
        s = np.r_[rng.uniform(-1.7, 1.7, 56), rng.uniform(-PI, PI, 18)][:, None]
        start = rng.uniform(0.0, 0.51, s.shape)
        v = start + rng.uniform(0.13, 0.46, s.shape) * t
        swing = rng.uniform(-0.12, 0.12, s.shape) * np.sin(PI * t)
        x = s + swing + rng.uniform(-0.021, 0.021, s.shape) * np.sin(3 * PI * t)
        h = rng.uniform(0.036, 0.072, s.shape)
        lift = -0.013 + h * np.sin(PI * t) ** 1.2 + 0.01 * np.sin(2 * PI * t)
        p, n = self.sample(x, v, lift)
        for a, b in zip(p, n):
            width = rng.uniform(0.0018, 0.0047) * (0.12 + 0.88 * np.sin(PI * t) ** 0.55)
            threads.filament(a, _unit(b + 0.7 * Z), width, rng.uniform(0.66, 1.41) * np.array([49, 32, 24]))

        # Threads laid over either lip of the off-centre part; each begins in skin.
        t = np.linspace(0, 1, 11)
        start = rng.uniform(0.01, 0.435, (52, 1))
        direction = rng.choice([-1.0, 1.0], size=start.shape)
        x = direction * (0.002 + rng.uniform(0.040, 0.132, start.shape) * _ease(t))
        v = start + rng.uniform(0.095, 0.266, start.shape) * t
        lift = 0.015 * np.sin(PI * t) + 0.010 * np.sin(2 * PI * t) + 0.004
        p, n = self.sample(x, v, lift)
        for a, b in zip(p, n):
            width = rng.uniform(0.0021, 0.005) * (0.10 + 0.90 * np.sin(PI * t) ** 0.65)
            threads.filament(a, _unit(b + 0.4 * Z), width, rng.uniform(0.64, 1.16) * np.array([39, 26, 19]))

    def tendrils(self, strands, threads, rng):
        # Face-framing wisps are lighter than the main sections. A few fork at
        # their tips, retained by a common centreline and a small amount of twist.
        for side in (-1, 1):
            islong = side < 0
            knots = np.array(
                [
                    [0.635, 0.155, 0.360],
                    [0.68, 0.046, 0.350],
                    [0.681, -0.076, 0.349],
                    [0.653, -0.211, 0.366],
                    [0.656, -0.316, 0.390],
                    [0.702, -0.399, 0.395],
                    [0.715, -0.491, 0.384],
                    [0.694, -0.583, 0.363],
                    [0.667, -0.629, 0.348],
                ]
            )
            knots[:, 0] *= side
            if not islong:
                knots[:, 1] = (knots[:, 1] - 0.155) * 0.74 + 0.155
                knots[:, 2] -= np.linspace(0, 0.053, len(knots))
            curve = CubicSpline(np.linspace(0, 1, len(knots)), knots)
            t = np.linspace(0, 1, 27)
            center = self.origin + curve(t)
            tangent = _unit(curve(t, 1))
            normal = _unit((0.55 * side * X + Z) + np.sin(t * 13)[:, None] * 0.3 * X)
            right = _unit(np.cross(tangent, normal))
            normal = _unit(np.cross(right, tangent))
            u = np.linspace(-1, 1, 5)[:, None]
            w = (0.003 + 0.016 * (1 - t) ** 1.27) * (0.81 + 0.19 * np.sin(14 * t + 0.2))
            p = center + w[None, :, None] * (u[..., None] * right + 0.6 * (1 - u * u)[..., None] * normal)
            strands.sheet(p, normal, 0.332 + 0.027 * u, 0.12 + 0.7 * t)
            for _ in range(10):
                a = rng.uniform(0.64, 1.0)
                pos = self.origin + curve(a * t)
                angle = rng.uniform(-PI, PI) + 8 * t
                jitter = rng.uniform(0.009, 0.043) * (0.50 + 0.50 * np.sin(PI * t))
                pos += jitter[:, None] * (np.cos(angle)[:, None] * normal + np.sin(angle)[:, None] * right)
                width = rng.uniform(0.002, 0.0068) * (0.085 + 0.915 * (1 - t) ** 0.72)
                threads.filament(pos, normal, width, rng.uniform(0.66, 1.39) * np.array([42, 27, 19]))

    def leading_locks(self, sections, fibres, rng):
        """Locks leaving the part immediately arc outward and drape over the roots."""
        for sign in (-1, 1):
            reach = 1.61 if sign < 0 else 1.30
            t = np.linspace(0, 1, 29)
            u = np.linspace(-1, 1, 7)[:, None]
            radius = 0.003 + 0.028 * np.sin(PI * t) ** 0.85
            v = 0.021 + 0.75 * t**1.25 + radius * u * np.cos(0.5 * PI * t)
            d = sign * (0.032 + reach * np.sin(0.5 * PI * t) ** 1.06)
            d = d - sign * u * 1.65 * radius * np.sin(0.5 * PI * t)
            lift = -0.009 + np.sin(PI * t) ** 0.61 * (0.019 + 0.024 * (1 - u * u))
            lift *= 1 + 0.13 * np.sin(4 * PI * t + sign * 1.2)
            p, n = self.sample(d, v, lift)
            sections.sheet(_comb(p, 1.58), n, 0.317 + 0.068 * u, 0.021 + 0.96 * t)
            for _ in range(9):
                f = rng.uniform(-1.0, 1.0)
                v2 = 0.021 + 0.75 * t**1.25 + radius * f * np.cos(0.5 * PI * t)
                d2 = sign * (
                    0.034 + reach * np.sin(0.5 * PI * t) ** 1.06 - 1.65 * f * radius * np.sin(0.5 * PI * t)
                )
                v2 += (0.012 * np.sin(t * 13 + rng.normal()) + 0.012 * f) * np.sin(PI * t)
                q, m = self.sample(d2, v2, -0.014 + rng.uniform(0.050, 0.084) * np.sin(PI * t) ** 0.83)
                width = rng.uniform(0.0019, 0.0045) * (0.26 + 0.74 * np.sin(PI * t) ** 0.61)
                fibres.filament(
                    _comb(q, 1.66),
                    _unit(m + 0.40 * Z),
                    width,
                    rng.uniform(0.64, 1.26) * np.array([51, 36, 28]),
                )

    def rootlets(self, fibres, rng):
        """Short arcs in small families along the temples, hairline and sideburns."""
        cluster = np.linspace(-1.42, 1.42, 136)[:, None] + rng.uniform(-0.010, 0.010, (136, 1))

        def grouped(low, high):
            return np.repeat(rng.uniform(low, high, cluster.shape), 2, axis=0)

        s = np.repeat(cluster, 2, axis=0)
        s += rng.uniform(-0.009, 0.009, s.shape)
        t = np.linspace(0.0, 1.0, 7)
        d = s - self.part
        span = grouped(0.047, 0.123) + rng.uniform(-0.009, 0.009, d.shape)
        # Baby hairs follow the actual curvature of the forehead. They leave
        # the skin at different angles, then join the longer combed sections.
        temple = _gauss((abs(s) - 0.94) / 0.31)
        length = grouped(0.013, 0.035) + 0.013 * temple + rng.uniform(-0.006, 0.006, d.shape)
        bow = grouped(-0.019, 0.019) + (0.012 + 0.026 * temple) * np.tanh(4 * s)
        phase = grouped(0.65, 1.18)
        drift = bow * np.sin(PI * t**phase)
        drift += grouped(-0.015, 0.015) * t + rng.uniform(-0.009, 0.009, d.shape) * np.sin(2 * PI * t)
        lift = -0.005 + 0.012 * np.sin(PI * t) + 0.004 * np.sin(2 * PI * t)
        p, n = self.sample(d + drift, t * span, lift, length * (1 - t) ** 2.1, _ease((t - 0.08) / 0.56))
        for a, b in zip(p, n):
            width = rng.uniform(0.0019, 0.0058) * (0.11 + 0.89 * np.sin(PI * t) ** 0.72)
            tone = np.array([47, 30, 24]) * rng.uniform(0.58, 1.20)
            tint = tone + (np.array([129, 74, 48]) - tone) * (1 - _ease(t[:, None] / 0.61))
            fibres.filament(a, _unit(b + 0.26 * Z), width, tint)

    def tracery(self, fibres, rng):
        """Narrow lifted strands interrupt the larger continuous specular lobes."""
        d = rng.uniform(-1.87, 1.32, (106, 1))
        t = np.linspace(0.0, 1.0, 16)
        start = rng.uniform(0.018, 0.27, d.shape)
        v = start + rng.uniform(0.30, 0.58, d.shape) * t
        phase = rng.uniform(-PI, PI, d.shape)
        arc = np.sin(PI * t)
        x = d + arc * (rng.uniform(-0.036, 0.036, d.shape) + 0.009 * np.sin(10 * t + phase))
        h = -0.007 + rng.uniform(0.021, 0.052, d.shape) * arc**0.81
        p, n = self.sample(x, v, h)
        tilt = rng.uniform(-0.19, 0.19, d.shape)
        for a, b, delta in zip(p, n, tilt):
            facing = _unit(b + delta * X + 0.14 * Z)
            width = rng.uniform(0.0033, 0.0099) * (0.08 + 0.92 * arc**0.69)
            tint = rng.uniform(0.54, 1.58) * np.array([44, 29, 22])
            fibres.filament(a, facing, width, tint)


class _Coil:
    """A tilted, asymmetric knot, made from helical sections with tucked ends."""

    axis = _unit(np.array([-0.091, 0.823, -0.561]))
    across = _unit(np.cross(axis, Z))
    fore = _unit(np.cross(across, axis))

    def __init__(self, top):
        self.center = np.asarray(top) + [-0.051, 0.186, -0.395]

    def sample(self, s, v, offset=0):
        # A slight inward crease at the tip of the coil helps the ends tuck in.
        polar = PI * (1 - v)
        a = s + 2.12 * v - 0.19 * np.sin(2 * PI * v) + 0.062 * np.sin(3 * s + 8 * v)
        h = np.sin(polar)
        angle = np.sin(a)[..., None] * self.across + np.cos(a)[..., None] * self.fore
        n = _unit(h[..., None] * angle + np.cos(polar)[..., None] * self.axis)
        volume = (
            0.433
            + 0.015 * np.sin(3 * s - 2 * v)
            + 0.006 * np.cos(6 * s + 4 * v)
            + 0.005 * np.sin(13 * s - 1.1 * v)
        )
        p = self.center + angle * (volume * h)[..., None]
        p += (
            self.axis
            * (0.343 * np.cos(polar) - 0.065 * _gauss((v - 1) / 0.091) + 0.02 * np.sin(4 * s + v) * h)[
                ..., None
            ]
        )
        p += self.across * (0.035 * np.cos(polar))[..., None]
        return p + n * np.asarray(offset)[..., None], n

    def add(self, strands, threads, rng):
        v = np.linspace(0.003, 0.997, 21)
        for j in range(4):
            u = np.linspace(0, 1, 17)[:, None]
            s = (u + j) * 0.5 * PI
            p, n = self.sample(s, v)
            strands.sheet(p, n, 0.006 + 0.988 * u, 0.01 + 0.959 * v)
        for j in range(9):
            u = np.linspace(-1, 1, 7)[:, None]
            t = np.linspace(0, 1, 27)
            start = rng.uniform(0.018, 0.21)
            end = rng.uniform(0.866, 1.0)
            v = start + (end - start) * t
            s = 2 * PI * j / 9 + rng.uniform(-0.20, 0.20)
            s += rng.uniform(-0.85, 0.59) * (t - 0.5) + 0.113 * np.sin(9 * t + j)
            w = rng.uniform(0.29, 0.64)
            x = s + w * u * (0.20 + 0.80 * np.sin(t * PI) ** 0.55)
            lift = -0.022 + rng.uniform(0.041, 0.061) * np.sin(t * PI) ** 0.52 * (1.05 - 0.84 * u * u)
            p, n = self.sample(x, v, lift)
            strands.sheet(p, n, rng.uniform(0.23, 0.77) + 0.198 * u, 0.006 + 0.981 * v)
        t = np.linspace(0, 1, 17)
        for j in range(39):
            v = rng.uniform(0.09, 0.52) + rng.uniform(0.22, 0.46) * t
            s = rng.uniform(-PI, PI) + rng.uniform(-0.8, 0.9) * t
            p, n = self.sample(s, v, -0.014 + rng.uniform(0.055, 0.107) * np.sin(PI * t))
            width = rng.uniform(0.0015, 0.0046) * (0.17 + 0.83 * np.sin(PI * t) ** 0.7)
            threads.filament(
                p, _unit(n + 0.63 * Z), width, rng.uniform(0.66, 1.46) * np.array([45, 29, 23])
            )

        # Tuck one wide fold diagonally into the coil, crossing the helices.
        u = np.linspace(-1, 1, 8)[:, None]
        t = np.linspace(0, 1, 31)
        v = 0.72 - 0.479 * t + (0.076 + 0.014 * np.cos(9 * t)) * u * (0.11 + 0.89 * np.sin(PI * t) ** 0.55)
        az = -1.67 + 3.16 * t + 0.16 * np.sin(5 * t)
        s = az - (2.12 * v - 0.19 * np.sin(2 * PI * v))
        h = -0.016 + (0.041 + 0.037 * (1 - u * u)) * np.sin(PI * t) ** 0.56
        p, n = self.sample(s, v, h)
        strands.sheet(_comb(p, 1.15), n, 0.464 + 0.162 * u, 0.007 + 0.95 * t)
        for j in range(11):
            k = rng.uniform(-1, 1)
            v = 0.72 - 0.479 * t + 0.097 * k * np.sin(PI * t) ** 0.55
            s = az - (2.12 * v - 0.19 * np.sin(2 * PI * v)) + 0.039 * np.sin(8 * t + j)
            p, n = self.sample(s, v, -0.015 + rng.uniform(0.074, 0.102) * np.sin(PI * t) ** 0.74)
            width = rng.uniform(0.0017, 0.0041) * (0.2 + 0.8 * np.sin(PI * t) ** 0.61)
            threads.filament(
                p, _unit(n + 0.57 * Z), width, rng.uniform(0.61, 1.36) * np.array([43, 28, 21])
            )

        # Smaller locks wrap at slightly different tensions and angles.
        t = np.linspace(0.0, 1.0, 16)
        for _ in range(31):
            v = rng.uniform(0.19, 0.49) + rng.uniform(0.25, 0.45) * t
            s = rng.uniform(-PI, PI) + rng.uniform(-0.58, 0.64) * t
            h = -0.005 + rng.uniform(0.030, 0.078) * np.sin(PI * t)
            p, n = self.sample(s, v, h)
            width = rng.uniform(0.0033, 0.0088) * (0.12 + 0.88 * np.sin(PI * t) ** 0.8)
            threads.filament(
                p, _unit(n + 0.20 * Z), width, rng.uniform(0.70, 1.62) * np.array([45, 30, 22])
            )


def hair(head):
    """Return the textured sections and individual fibres of Mira's hair."""
    rng = np.random.default_rng(924393)
    sections, fibres = _Mesh(), _Mesh()
    scalp = _Parting(head)
    scalp.foundation(sections)
    scalp.locks(sections, rng)
    scalp.details(fibres, rng)
    scalp.tendrils(sections, fibres, rng)
    _Coil(head[882]).add(sections, fibres, rng)
    scalp.leading_locks(sections, fibres, rng)
    scalp.rootlets(fibres, rng)
    scalp.tracery(fibres, rng)
    albedo, normal = _strand_maps()
    body = sections.finish("HairSections", 0.655, albedo)
    body.update(normalMap=normal, normalScale=0.30)
    return [body, fibres.finish("HairWisps", 0.72)]
