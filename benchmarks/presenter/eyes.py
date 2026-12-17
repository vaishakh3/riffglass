"""Mira's fitted corneas, animated irises, catches and lid-rooted lashes.

Units are decimetres. Poses contain absolute points on the same topology.
The upper and lower seams run from the medial to the temporal canthus.
"""

import numpy as np
from scipy.interpolate import CubicSpline
from scipy.ndimage import gaussian_filter, gaussian_filter1d

from lid_rings import SEAMS
from cast import MAX_EYE_LIFT_MM, MIRA, STUDIO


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


def fit_eye_lifts(head):
    """Register each globe to the bind aperture, without consulting the marked pupils."""
    shifts = []
    for rows in SEAMS:
        top, bottom = [np.array([head[i] for i in row]) for row in rows[:2]]
        x = 0.95 * top[7, 0] + 0.05 * top[8, 0]
        gap = 100 * (_lid(top, x)[0] - _lid(bottom, x)[0])
        # Let the upper margin overlap the limbus. Keep room for vertical
        # saccades, convergence and cheek-driven narrowing on smaller eyes.
        # The 3.12 mm reserve and upper bound are artistic rig parameters.
        shifts.append(float(np.clip(0.48 * gap - 3.12, 0.0, MAX_EYE_LIFT_MM)))
    return shifts


class _Cornea:
    """Extend a smooth visible globe patch past the lid margin into the socket."""

    def __init__(self, top, bottom, side, *, camera=STUDIO.eye, sockets=False, pivot_mm=0.0):
        self.side = side
        self.sockets = sockets
        self.top, self.bottom = top, bottom
        # Anchor the globe behind the centre of the aperture. Aim both eyes
        # at the same camera point. A parallel gaze reads as distant focus.
        x = 0.95 * top[7, 0] + 0.05 * top[8, 0]
        (hi, zhi), (lo, zlo) = (_lid(lid, x) for lid in (top, bottom))
        centre = np.array([x, lo + 0.52 * (hi - lo), 0.5 * (zhi + zlo) - 0.123])
        centre[1] += pivot_mm / 100
        self.axis = _unit(10.0 * np.asarray(camera) - centre)
        self.radius = 0.1253
        self.x, self.y, self.vertex = centre + self.radius * self.axis
        self.rx, self.ry = 0.162, 0.095
        # Choose the depth of the corneal edge from the edges of the waterlines.
        # Blending the two depths directly across the narrowing corners is unstable.
        base = np.linspace(self.x - self.rx, self.x + self.rx, 121)
        (yu, zu), (yl, zl) = (_lid(lid, base).T for lid in (top, bottom))
        cy, cz = (yu + yl) / 2, (zu + zl) / 2
        dy = np.maximum(yu - yl, 0.035)
        tilt = np.clip((zu - zl) / dy, -0.22, 0.23)
        # Inset by the thickness of the lid at its visible seam.
        peak = cz - 0.0059 + (yu - yl) ** 2 / (8 * 0.142)
        self.curve = CubicSpline(base, gaussian_filter1d(np.stack((cy, peak, tilt), 1), 5, axis=0))

    def _depth(self, x, y, dx, dy):
        cy, peak, tilt = np.moveaxis(self.curve(x), -1, 0)
        z = peak + tilt * (y - cy) - (y - cy) ** 2 / (2 * 0.142)
        # At the optical axis choose an 8.4 mm corneal radius. A prolate
        # section eases its falloff into the wider scleral arc. Aim both the
        # surface and its derivatives along the moving axis, including gaze.
        u, v = x - self.x - dx, y - self.y - dy
        r = np.hypot(u, v)
        arc = r**2 / (0.084 + np.sqrt(np.maximum(0.0, 0.084**2 - 0.35 * r**2)))
        nx, ny = self.axis[:2] + np.array([dx, dy]) / self.radius
        peak = self.vertex - self.axis[0] * dx - self.axis[1] * dy
        cap = peak - nx * u - ny * v - arc
        z += (cap - z) * _step(0.074, 0.032, r)
        # Narrow behind the canthi. The eyelid holds a small fluid recess
        # against the visible conjunctiva.
        edge = self.side * (x - self.x)
        # Anchor the lateral fold at the outer canthus. A closer, offset
        # lens moves the corneal apex sideways relative to that fixed seam.
        lateral = 0.133 + self.side * (x - self.top[-1, 0])
        z -= 0.019 * (_step(0.111, 0.157, lateral) + _step(-0.111, -0.161, edge))
        z -= 0.014 * _step(0.130, 0.159, lateral)
        if self.sockets:
            # The fitted lid moves farther than the brow-side crease. Recess
            # the hidden sclera there and behind the outer corner. Stay clear
            # of the visible seam and the corneal apex as the gaze turns.
            above = y - _lid(self.top, x)[..., 0]
            z -= 0.010 * _step(0.040, 0.088, lateral) * _step(0.010, 0.032, above)
            z -= 0.008 * _step(0.140, 0.162, lateral)
        return z

    def _pressure(self, x):
        # Lid pressure pulls the central tear surface slightly behind the
        # closed margin. The temporal and nasal folds need more clearance.
        return 0.0048 + 0.0038 * _step(0.068, 0.107, abs(x - self.x))

    def surface(self, a, b, gaze=""):
        dx = self.radius * np.sin(np.deg2rad(8.0)) if gaze == "look" else 0.0
        dy = self.radius * np.sin(np.deg2rad(6.0)) if gaze == "up" else 0.0
        # Project a rotating globe onto its fixed socket. Fade rotation outside
        # the iris so neither lid seam is dragged along with the gaze.
        x = self.x + a + dx * np.sqrt(np.maximum(1 - (a / 0.123) ** 2, 0.0)) * _step(0.12, 0.078, np.abs(a))
        y = (
            self.y
            + b
            + dy * np.sqrt(np.maximum(1 - (b / 0.123) ** 2, 0.0)) * _step(0.094, 0.063, np.abs(b))
        )
        z = self._depth(x, y, dx, dy)
        if gaze == "blink":
            z -= self._pressure(x)
        return np.stack((x, y, z), -1)

    def globe(self, name, actor=MIRA, *, iris_scale=1.0):
        u, v = np.meshgrid(np.linspace(0.0, 1.0, 49), np.linspace(1.0, 0.0, 21))
        a, b = (u.ravel() * 2 - 1) * self.rx, (1 - 2 * v.ravel()) * self.ry
        points = self.surface(a, b)

        # Both renderer paths now use the fitted surface derivatives.
        def gloss(gaze):
            du = self.surface(a + 0.0003, b, gaze) - self.surface(a - 0.0003, b, gaze)
            dv = self.surface(a, b + 0.0003, gaze) - self.surface(a, b - 0.0003, gaze)
            return _unit(np.cross(du, dv))

        poses = {g: self.surface(a, b, g) for g in ("look", "up", "blink")}
        return dict(
            name=name,
            positions=points,
            normals=gloss(""),
            triangles=_grid(*u.shape),
            uv=np.stack((u.ravel(), v.ravel()), 1),
            texture=self.texture(actor, iris_scale=iris_scale),
            color="#ffffff",
            roughness=0.50,
            poses=poses,
            poseNormals={g: gloss(g) for g in poses},
        )

    def texture(self, actor=MIRA, *, iris_scale=1.0):
        # Stable coordinates in millimetres on the rotating upper-left UV
        # chart. All absorption and stromal patterns are independent of pose.
        x, y = np.meshgrid(
            ((np.arange(512) + 0.5) / 256 - 1) * 16.2,
            (1 - (np.arange(320) + 0.5) / 160) * 9.5,
        )
        rng = np.random.default_rng(8721 + self.side * 13)
        r = np.hypot(x, y)
        if iris_scale != 1.0:
            # Reparameterize the stromal band while keeping the pupil and
            # the vascular pattern fixed in the native globe chart.
            r /= 1.0 + (iris_scale - 1.0) * _step(2.30, 4.35, r)
        phase = np.arctan2(y, x) / (2 * np.pi)
        temporal = x * self.side

        def noise(scale):
            layer = gaussian_filter(rng.normal(size=x.shape), scale)
            return layer / layer.std()

        def strand(n, angle):
            values = rng.normal(size=n)
            return np.interp((angle % 1.0) * n, np.arange(n + 1), np.r_[values, values[0]])

        # Ciliary and palpebral vessels fade before reaching the transparent
        # cornea. A tapered branch diverges from each tortuous parent vessel.
        vessels = np.zeros_like(x)
        for direction in (-1, 1):
            u = x * direction
            for lane in range(9):
                start = rng.uniform(6.08, 8.9)
                offset = rng.uniform(-0.46, 0.46) + (lane - 4) * 0.86
                rise = rng.uniform(-0.32, 0.32)
                a, b, c = rng.uniform(0.0, 2 * np.pi, 3)
                line = offset + rise * (u - 9.5)
                line += 0.22 * np.sin(u * 1.47 + a) + 0.095 * np.cos(u * 3.8 + b)
                line += 0.036 * np.sin(u * 7.4 + c) + 0.016 * np.sin(u * 13.0 + a)
                flow = _step(start, start + 3.3, u)
                width = 0.035 + rng.uniform(0.011, 0.034) * flow
                trunk = np.exp(-(((y - line) / width) ** 2))
                halo = np.exp(-(((y - line) / (0.11 + width)) ** 2))
                pattern = trunk + 0.22 * halo
                fork = rng.uniform(9.0, 11.8)
                branch = line + (fork - u) * (rng.choice([-1.0, 1.0]) * 0.32 + 0.071 * np.sin(u * 2.8 + c))
                pattern += (
                    0.56 * np.exp(-(((y - branch) / 0.043) ** 2)) * _step(fork + 0.12, fork - 0.45, u)
                )
                vessels += pattern * flow * rng.uniform(0.50, 1.15)

        corner = _step(6.7, 13.6, np.abs(temporal))
        white = _mix(np.array([169.0, 168.0, 163.0]), np.array([146.0, 126.0, 119.0]), corner)
        white -= _step(-7.5, -12.3, temporal)[..., None] * [2.0, 20.0, 14.0]
        white += noise(11.0)[..., None] * [2.1, 2.5, 2.7]
        white += noise(1.5)[..., None] * 1.25
        white -= np.exp(-(((r - 6.0) / 0.58) ** 2))[..., None] * [30, 25, 13]
        white *= np.exp(-vessels[..., None] * [0.032, 0.245, 0.206])

        # Converging fascicles, larger pigment sectors and a collarette with
        # a broken, scalloped outer edge. Angular fields wrap at the meridian.
        sector = strand(14, phase)
        sweep = phase + 0.0041 * np.sin(1.87 * r + 14 * np.pi * phase)
        sweep += 0.0014 * strand(28, phase) * (r - 2.0)
        bundles = strand(53, sweep)
        strand1 = strand(117, sweep)
        strand2 = strand(236, sweep + 0.0011 * np.sin(2.4 * r + 18 * np.pi * phase))
        ridge = 2.97 + 0.145 * np.sin(2 * np.pi * 11 * phase) + 0.10 * strand(34, phase) + 0.034 * bundles
        body = _step(5.22, 2.09, r + 0.25 * sector + 0.13 * bundles)
        iris = _mix(np.asarray(actor.iris_edge), np.asarray(actor.iris_inner), body)
        tonal = 6.2 * sector + 6.4 * bundles + 5.9 * strand1 + 3.9 * strand2
        tonal += 12.5 * np.exp(-(((r - ridge) / 0.14) ** 2))
        # The paired dark crypt and pale rim span at least one display pixel.
        crypt = _step(-0.54, 0.88, -bundles + 0.39 * sector)
        tonal -= 23.5 * np.exp(-(((r - ridge - 0.36) / 0.34) ** 2)) * crypt
        tonal += 10.4 * np.exp(-(((r - ridge - 0.72) / 0.14) ** 2)) * crypt
        for band in (4.37, 4.83, 5.11):
            fold = band + 0.089 * np.sin(8 * np.pi * phase + band) + 0.035 * bundles
            tonal -= (
                14.0 * np.exp(-(((r - fold) / 0.069) ** 2)) * _step(-0.63, 0.41, sector + strand1 * 0.36)
            )
        iris += tonal[..., None] * [1.0, 0.85, 0.67]
        # Sparse pigment freckles sit in the stroma, behind the wet interface.
        for i in range(17):
            a = rng.uniform(-np.pi, np.pi)
            radius = rng.uniform(2.9, 5.02)
            size = rng.uniform(0.058, 0.21)
            spot = np.exp(-((x - radius * np.cos(a)) ** 2 + (y - radius * np.sin(a)) ** 2) / size**2)
            iris += spot[..., None] * ([-31, -24, -18] if i % 3 else [39, 29, 19])
        iris = np.maximum(iris, [28.0, 21.0, 16.0])
        pupil = 1.86 + 0.014 * strand(41, phase)
        edge = 5.95 + 0.048 * strand(50, phase)
        iris = _mix(iris, np.array([37.0, 32.0, 29.0]), _step(edge - 0.94, edge - 0.36, r))
        iris = _mix(iris, np.array([46.0, 31.0, 23.0]), _step(pupil + 0.39, pupil + 0.03, r))
        iris = _mix(iris, np.array([19.0, 15.0, 14.0]), _step(pupil + 0.053, pupil - 0.032, r))
        color = _mix(iris, white, _step(edge - 0.26, edge + 0.43, r))
        color += rng.normal(0, 0.93, x.shape)[..., None]
        # Only gentle broad falloff is baked. The close contact shadow in
        # the studio follows the animated waterlines instead of the gaze.
        high, low = (_lid(edge, self.x + 0.01 * x[0])[:, 0] - self.y for edge in (self.top, self.bottom))
        high, low = gaussian_filter1d(high, 23), gaussian_filter1d(low, 23)
        shade = 1 - 0.13 * _step(0.041, -0.017, high - 0.01 * y)
        shade *= 1 - 0.056 * _step(0.022, -0.009, 0.01 * y - low)
        return _rgb(color * shade[..., None])

    def catches(self, name, *, soft=False):
        # The warm key is above the viewer's left. Reflection tracks only
        # part of the iris excursion as the cornea turns.
        centres, faces = [], []
        reflections = (
            (-0.017, 0.0125, 0.0058, 0.0041),
            (-0.008, 0.016, 0.0017, 0.0021),
            (0.021, -0.014, 0.0015, 0.0010),
        )
        paint = {}
        if soft:
            # A 2 × 1.8 mm reflection spans about three pixels in the phone
            # proxy. Interpolate neutral attenuation across each triangle.
            # Keep the warm tint and let the iris move independently.
            reflections = (
                (-0.006, 0.0085, 0.0100, 0.0090),
                (0.0065, 0.0125, 0.0017, 0.0021),
                reflections[2],
            )
            # sRGB8 at the centre and rim. meshfile writes linear COLOR_0.
            levels = np.repeat([46, 56, 53], 13).astype(np.uint8)
            levels[::13] = [174, 103, 82]
            paint["colors"] = np.repeat(levels[:, None], 3, axis=1)
        for u, v, w, h in reflections:
            idx = len(centres)
            centres.append((u, v))
            for i in range(12):
                angle = 2 * np.pi * i / 12
                c, s = np.cos(angle), np.sin(angle)
                centres.append((u + w * c - 0.2 * h * s, v + h * s + 0.13 * w * c))
                faces.append((idx, idx + 1 + i, idx + 1 + (i + 1) % 12))
        a, b = np.array(centres).T

        def surface(g=""):
            dx = self.radius * np.sin(np.deg2rad(8.0)) if g == "look" else 0.0
            dy = self.radius * np.sin(np.deg2rad(6.0)) if g == "up" else 0.0
            x, y = self.x + a + 0.60 * dx, self.y + b + 0.60 * dy
            # A fixed positive offset can intersect the globe when the
            # animator uses a negative weight for left/down. Reserve up to
            # .27 mm for linear extrapolation of this convex patch.
            lift = 0.00205 - 0.0008 * (g == "look") - 0.00025 * (g == "up")
            if g == "blink":
                lift -= self._pressure(x)
            return np.stack((x, y, self._depth(x, y, dx, dy) + lift), 1)

        return dict(
            name=name,
            positions=surface(),
            triangles=np.array(faces),
            color="#fff4dc",
            **paint,
            roughness=0.34,
            poses={g: surface(g) for g in ("look", "up", "blink")},
        )


def _lashes(name, upper, edges, side, rng, lift="smile"):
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
        poses[lift] = strands(*edges[2], False)
    return dict(
        name=name,
        positions=strands(*edges[0], False),
        triangles=triangles,
        color="#2e1a17" if upper else "#44261e",
        roughness=0.56,
        poses=poses,
    )


def eyes(
    head, blink, smile=None, *, actor=MIRA, camera=STUDIO.eye, lift="smile", sockets=False,
    pivots=(0.0, 0.0), iris_scale=1.0, soft_glints=False,
):
    """Build independent CCW GLB primitives from absolute head poses."""
    out = []
    for side, rows, tag, mm in zip((-1, 1), SEAMS, ("R", "L"), pivots, strict=True):
        rng = np.random.default_rng(3913 + side)

        def points(pose):
            return [np.array([pose[i] for i in row]) for row in rows]

        poses = [points(pose) for pose in (head, blink, smile) if pose is not None]
        globe = _Cornea(*poses[0][:2], side, camera=camera, sockets=sockets, pivot_mm=mm)
        out.append(globe.globe("Eye" + tag, actor, iris_scale=iris_scale))
        out.append(globe.catches("EyeCatch" + tag, soft=soft_glints))
        for i, part in enumerate(("Upper", "Lower")):
            edges = [(p[i], p[i + 2]) for p in poses]
            out.append(_lashes("Eye" + part + tag, i == 0, edges, side, rng, lift))
    return out
