"""Pull the traced fringe back into a loose knot, textured knot or high ponytail.

Coordinates are native decimetres. The styles reuse the two presenter hair
primitives and the 62 guide grids. Only the visible hairline is observed.
The fall of the hair behind the ears is an authored shape prior.
"""

import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d

from hair import PI, X, Y, Z, _Coil, _Mesh, _comb, _ease, _gauss, _strand_maps, _unit
from mara_hair import _Brush, _Knot
from .fit import project


def _trace(scalp, camera, hairline):
    """Move the leading roots on the head, never move the head to match hair."""
    # Probe the chart in the fitted source camera. Steep temple segments
    # constrain latitude poorly. Taper to the original notch over either ear.
    s = np.linspace(-1.46, 1.46, 65)
    d = np.linspace(-0.215, 0.215, 31)
    taper = 1 - _ease((abs(s) - 0.83) / 0.63)
    delta = d[None] * taper[:, None]
    points, _ = scalp.sample(s[:, None] - scalp.part, 0, root_delta=delta)
    uv, z = project(100 * points, camera)
    mm = 1000 * z / camera["f"]
    # Point-to-polyline distance, allowing a repeated tracing vertex.
    line = np.asarray(hairline, float)
    if line.ndim != 2 or line.shape[1] != 2 or not 4 <= len(line) <= 256 or not np.isfinite(line).all():
        raise ValueError("Expected a finite hairline trace of 4–256 points")
    if line[0, 0] >= line[-1, 0] or np.any(~np.isfinite(uv)) or np.any(z <= 0):
        raise ValueError("Use a visible, left-to-right hairline and a fitted camera")
    error = np.full(z.shape, np.inf)
    for a, b in zip(line[:-1], line[1:]):
        edge, q = b - a, uv - a
        t = np.clip((q @ edge) / max(edge @ edge, 1e-8), 0, 1)
        error = np.minimum(error, np.linalg.norm(q - t[..., None] * edge, axis=-1))
    # A lightly regularised angular prior avoids chasing ambiguous traces.
    best = np.argmin((error * mm) ** 2 + (6 * delta) ** 2, axis=1)
    correction = gaussian_filter1d(delta[np.arange(len(s)), best], 1.04)
    # Avoid a groove at the transition to the fixed nape chart.
    correction[[0, -1]] = 0
    return PchipInterpolator(np.r_[-PI, s, PI], np.r_[0, correction, 0])


class _Collected(_Brush):
    """Latitude runs to a rearward moving pole above or below the crown."""

    part = 0.018

    def __init__(self, head, camera, hairline, textured):
        super().__init__(head)
        self.textured = textured
        self.arc = None
        self.arc = _trace(self, camera, hairline)

    def sample(self, d, v, offset=0, root_delta=0, coverage=1, *, crossing=False):
        d, v, root_delta = np.broadcast_arrays(d, v, root_delta)
        s = (self.part + d + PI) % (2 * PI) - PI
        opening = self.hairline(s)
        if self.arc is not None:
            opening = opening + self.arc(s)
        opening += 0.003 * np.sin(31 * s + 0.7) + 0.002 * np.cos(47 * s)
        opening = opening + (1.883 - opening) * _ease(v / 0.62) * _ease((abs(s) - 0.89) / 0.44)
        a = (1 - v) * opening + 0.072 * v + root_delta
        tilt = 0.33 + (1.392 if self.textured else 0.392) * v
        axis = np.cos(tilt)[..., None] * Y - np.sin(tilt)[..., None] * Z
        fore = np.sin(tilt)[..., None] * Y + np.cos(tilt)[..., None] * Z
        fan = (0.215 if self.textured else 0.208) * np.tanh(4.2 * s) * _gauss(s / 1.17)
        sway = 0.028 * np.sin(4 * s + 9 * v) + 0.026 * np.sin(7 * s - 3 * v)
        b = s + np.sin(PI * v) * (fan + sway - 0.037) * (1 - _ease((abs(s) - 1.18) / 0.84))
        direction = np.cos(b)[..., None] * fore + np.sin(b)[..., None] * X
        q = np.cos(a)[..., None] * axis + np.sin(a)[..., None] * direction
        radius = self.radius(q.reshape(-1, 3)).reshape(d.shape)
        p = self.origin + self.size * q * radius[..., None]
        n = _unit(q / self.size)
        side = _gauss((abs(s) - 1.34) / 0.52) * _gauss((v - 0.25) / 0.26)
        front = _gauss((s + 0.03) / 0.75)
        ridge = 0.009 * np.sin(11 * s + 3 * v) + 0.006 * np.cos(21 * s - 4 * v)
        if self.textured:
            height = 0.082 + 0.005 * side - 0.014 * front + ridge
            height += 0.009 * np.sin(14 * s + 17 * v + 0.72 * np.cos(17 * s - 13 * v))
        else:
            height = 0.081 + 0.038 * side + 0.054 * front + ridge * 0.87
            height += 0.011 * np.cos(10 * v + 4 * s) + 0.006 * np.sin(16 * s - 5 * v)
        height = height + (0.047 - height) * _ease((v - 0.52) / 0.46)
        height = height + (0.055 - height) * _ease((abs(s) - 1.7) / 0.65)
        # Both swept surfaces meet without a part. Bury the leading row
        # just beneath the trace so the fine roots can soften its edge.
        lift = height * (1 - np.exp(-13 * v)) - 0.003 * np.exp(-43 * v)
        return p + n * (lift * coverage + offset)[..., None], n

    def temple(self, sections):
        t = np.linspace(0, 1, 27)
        u = np.linspace(-1, 1, 5)[:, None]
        for side in (-1, 1):
            v = 0.013 + 0.48 * t
            s = side * (1.17 + 0.15 * np.sin(PI * t) + u * (0.011 + 0.016 * np.sin(PI * t)))
            p, n = self.sample(s - self.part, v, -0.009 + 0.026 * np.sin(PI * t) * (1 - 0.72 * u * u))
            sections.sheet(p, n, 0.327 + 0.044 * u, 0.05 + 0.81 * t)


class _LowKnot(_Coil):
    axis = _unit(np.array([-0.283, -0.242, -0.930]))
    across = _unit(np.cross(axis, Y))
    fore = _unit(np.cross(across, axis))

    def __init__(self, scalp):
        self.center = scalp.origin + [-0.311, -0.522, -0.971]


class _Tail:
    """An elliptical fan of locks clears the collar as it falls down the back."""

    def __init__(self, scalp):
        self.origin = scalp.origin

    def sample(self, angle, v, offset=0):
        angle, v = np.broadcast_arrays(angle, v)
        a = angle + 0.084 * np.sin(7 * v) + 0.052 * np.sin(3 * angle - 5 * v)
        bend = PI * np.minimum(v / 0.292, 1)
        fall = np.maximum(v - 0.292, 0)
        center = self.origin + (
            (0.706 + 0.369 * np.sin(bend) - 3.97 * fall)[..., None] * Y
            + (-0.843 + 0.273 * np.cos(bend) - 1.39 * fall**2)[..., None] * Z
            + (0.051 * np.sin(6.31 * v) + 0.033 * v)[..., None] * X
        )
        plane = _unit(np.sin(bend)[..., None] * Y + (np.cos(bend)[..., None] * Z))
        tips = _ease((v - 0.831) / 0.185)
        finish = 1 - 0.66 * tips
        ripple = 0.018 * np.cos(7 * angle + 7 * v) + 0.007 * np.sin(12 * angle - 4 * v)
        width = 0.179 + 0.272 * _ease(v / 0.163) + 0.202 * _ease(fall / 0.349)
        thick = 0.089 + 0.075 * _ease(v / 0.117) + 0.049 * _ease(fall / 0.33)
        normal = _unit(X * (np.sin(a) / width)[..., None] + plane * (np.cos(a) / thick)[..., None])
        p = center + X * (np.sin(a) * width * (1 - 0.12 * tips))[..., None]
        p += Y * (tips * (0.016 * np.sin(9 * a) + 0.121 * np.sin(a) ** 2))[..., None]
        p += plane * (np.cos(a) * thick * finish)[..., None]
        return p + normal * ((ripple + offset) * finish)[..., None], normal

    def add(self, sections, fibres, rng):
        v = np.linspace(0, 1, 21)
        for j in range(4):
            u = np.linspace(0, 1, 17)[:, None]
            p, n = self.sample((u + j) * 0.5 * PI, v)
            sections.sheet(p, n, 0.006 + 0.988 * u, 0.01 + 0.975 * v)
        # Secondary fans follow the dominant arc but end at varying heights.
        for j in range(9):
            u = np.linspace(-1, 1, 7)[:, None]
            t = np.linspace(0, 1, 27)
            v = 0.024 + t * rng.uniform(0.789, 0.953)
            phase = rng.uniform(-PI, PI)
            angle = 2 * PI * j / 9 + 0.087 * np.sin(8 * v + phase)
            angle = angle + u * (0.12 + 0.18 * np.sin(PI * t))
            height = -0.019 + (0.061 - 0.041 * u * u) * np.sin(PI * t) ** 0.63
            p, n = self.sample(angle, v, height)
            sections.sheet(p, n, 0.472 + 0.19 * u, 0.008 + 0.951 * v)
        # One band covers the gathering point.
        t = np.linspace(0, 1, 31)
        u = np.linspace(-1, 1, 8)[:, None]
        p, n = self.sample(2 * PI * t, 0.028 + 0.013 * u, 0.005 * (1 - u * u))
        sections.sheet(p, n, 0.135 + 0.071 * u, 0.033 + 0.93 * t)
        t = np.linspace(0, 1, 24)
        arc = np.sin(PI * t)
        for _ in range(76):
            v = rng.uniform(0.053, 0.522) + t * rng.uniform(0.372, 0.49)
            a = rng.uniform(-PI, PI) + rng.uniform(-0.15, 0.15) * np.sin(PI * t)
            p, n = self.sample(a, v, -0.012 + rng.uniform(0.03, 0.11) * arc)
            width = rng.uniform(0.0013, 0.0037) * (0.12 + 0.88 * arc**0.65)
            fibres.filament(p, _unit(n + 0.57 * Z), width, rng.uniform(0.65, 1.4) * np.array([45, 29, 23]))

    def wisps(self, fibres, rng):
        """Short loops loosen at the band and escape on either side of the fall."""
        t = np.linspace(0, 1, 24)
        arc = np.sin(PI * t)
        for side in (-1, 1):
            for i in range(19):
                top = i < 7
                start = rng.uniform(0.027, 0.082) if top else rng.uniform(0.25, 0.516)
                span = rng.uniform(0.084, 0.19) if top else rng.uniform(0.256, 0.485)
                phase = rng.uniform(-PI, PI)
                angle = side * (rng.uniform(0.51, 1.99) if top else rng.uniform(1.28, 1.88))
                for _ in range(rng.integers(1, 4)):
                    wave = np.sin(7.75 * t + phase + rng.uniform(-0.34, 0.34))
                    lift = -0.016 + rng.uniform(0.066, 0.171) * arc * (0.96 + 0.34 * wave)
                    lane = angle + 0.159 * wave + rng.uniform(-0.073, 0.073)
                    p, n = self.sample(lane, start + span * t, lift)
                    width = rng.uniform(0.0014, 0.003) * (0.19 + 0.81 * arc)
                    tint = np.array([43, 31, 27]) * rng.uniform(0.59, 1.19)
                    fibres.filament(p, _unit(n + 1.24 * Z), width, tint)


class _Wisps(_Mesh):
    """Omit an entire fine ribbon if the projection bias twists it edge-on."""

    _stop = None

    def rootlets(self, scalp, rng):
        # Native export replaces up to 272 seven-station roots. On a steep
        # temple the orientation test may discard a few. Finish that budget
        # from an independent draw without perturbing the rest of the groom.
        self._stop = self.count + 272 * 2 * 7
        scalp.rootlets(self, rng)
        if self.count < self._stop:
            scalp.rootlets(self, np.random.default_rng(358590))
        if self.count < self._stop:
            raise ValueError("Could not fit the portrait hairline without folding its ribbons")
        self._stop = None

    def filament(self, path, facing, width, tint):
        if self.count == self._stop:
            return
        tangent = _unit(np.gradient(_comb(path, 0.71), axis=0))
        across = _unit(np.cross(tangent, facing))
        if np.min(np.sum(across[1:] * across[:-1], axis=1)) > 0.35:
            super().filament(path, facing, width, tint)


def _material(textured):
    """Share the angular pigment breakup between diffuse and tangent maps."""
    albedo, normal = _strand_maps(seed=342744 if textured else 663782)
    if textured:
        # Allow the small twists to change direction across each ribbon.
        v, u = np.indices(albedo.shape[:2])
        phase = 0.36 * u + 0.95 * np.sin(0.057 * v)
        bend = 3.8 * np.sin(0.21 * v + 0.86 * np.sin(phase))
        bend += 2.1 * np.sin(0.13 * u + 0.34 * v) + 0.83 * np.cos(0.54 * u - 0.48 * v)
        lane = (u + np.rint(bend).astype(int)) % albedo.shape[1]
        albedo, normal = albedo[v, lane], normal[v, lane].copy()
        # Apply the transverse tilt to each mapped normal.
        nx, ny, nz = np.moveaxis(normal / 127.5 - 1, -1, 0)
        ny += 0.63 * np.gradient(bend, axis=0) * nx
        n = _unit(np.stack((nx, ny, nz), -1))
        normal = np.rint(127.5 + 127.5 * n).astype("u1")
    tint = [0.59, 0.68, 0.78] if textured else [0.68, 0.89, 1.01]
    return np.rint(albedo * tint).astype("u1"), normal


def _coils(scalp, fibres, rng):
    """Short escaped curls interlace across the darker native backing."""
    t = np.linspace(0, 1, 19)
    arc = np.sin(PI * t)
    s = rng.uniform(-1.86, 1.86, (138, 1))
    v = rng.uniform(0.055, 0.44, s.shape) + t * rng.uniform(0.097, 0.183, s.shape)
    curve = rng.uniform(-PI, PI, s.shape) + t * rng.uniform(13.1, 18, s.shape)
    radius = rng.uniform(0.013, 0.036, s.shape) * arc
    lift = -0.008 + rng.uniform(0.035, 0.083, s.shape) * arc + radius * np.cos(curve)
    p, n = scalp.sample(s - scalp.part + 1.46 * radius * np.sin(curve), v, lift, crossing=True)
    for a, b in zip(p, n):
        width = rng.uniform(0.0016, 0.0042) * (0.14 + 0.86 * arc)
        tint = np.array([45, 33, 28]) * rng.uniform(0.61, 1.45)
        if rng.random() < 0.062:
            tint = [116, 106, 99]
        fibres.filament(a, _unit(b + 0.42 * Z), width, tint)


class _LooseKnot(_Brush):
    """A wavy, swept-back crown without the deep central valley."""

    def __init__(self, head, camera, hairline):
        super().__init__(head)
        # Fit both the centre and the temples against the visible trace.
        self.arc = None
        self.arc = _trace(self, camera, hairline)

    @staticmethod
    def _sweep(s, v):
        # A gradual turn into the temples, with one crossing the centre first.
        drift = 0.253 * np.tanh((s - 0.17) / 0.44) * _gauss(s / 1.31)
        bend = 0.128 * _gauss((s + 0.04) / 0.51) * np.sin(14.9 * v + 0.12)
        wave = 0.047 * np.sin(5.1 * s - 14 * v + 0.52 * np.cos(8.2 * s))
        envelope = _ease(v / 0.174) * (1 - _ease((v - 0.384) / 0.31))
        return (drift + bend + wave) * envelope * (1 - _ease((abs(s) - 0.81) / 0.69))

    @staticmethod
    def _compression(s, v):
        # Ease the polished shoulder over the outer ear. Retain more low wisps.
        crest = 0.029 * _gauss((s - 0.09) / 0.252) + 0.006 * _gauss(s / 0.91)
        temple = 0.041 * _gauss((abs(s) - 1.44) / 0.42)
        grain = 0.009 * np.cos(19 * s - 14 * v + np.sin(5 * s + 11 * v))
        return (crest + temple + grain) * _ease(v / 0.135) * (1 - _ease((v - 0.42) / 0.39))

    def sample(self, d, v, offset=0, root_delta=0, coverage=1, *, crossing=False):
        d, v, root_delta = np.broadcast_arrays(d, v, root_delta)
        s = (self.part + d + PI) % (2 * PI) - PI
        # A rounded sideburn above the notch, on the same head surface.
        side = _gauss((abs(s) - 1.397) / 0.068)
        delta = -0.031 * side
        if self.arc is not None:
            delta += self.arc(s)
        delta = root_delta + delta * (1 - _ease(v / 0.355))
        # Let the sheet emerge within a fraction of a millimetre of the
        # trace. Cycles plants the individual roots on the actual skin.
        offset = offset + 0.012 * np.exp(-43 * v) * coverage
        return super().sample(d, v, offset, delta, coverage, crossing=True)

    def wisps(self, fibres, rng):
        """Small groups of escaped arcs near the temples and over the ear."""
        t = np.linspace(0, 1, 22)
        arc = np.sin(PI * t)
        for side in (-1, 1):
            for _ in range(13):
                s = side * rng.uniform(1.23, 1.73) - self.part
                start = rng.uniform(0.014, 0.19)
                span = rng.uniform(0.15, 0.38)
                phase = rng.uniform(-PI, PI)
                height = rng.uniform(0.064, 0.151) + 0.041 * (side > 0)
                for _ in range(rng.integers(3, 7)):
                    wave = np.sin(7 * t + phase + rng.uniform(-0.26, 0.26))
                    v = start + span * t + rng.uniform(-0.007, 0.007)
                    d = s + arc * (0.097 * wave + rng.uniform(-0.049, 0.049))
                    h = -0.023 + arc * height * (1 + 0.21 * wave + rng.uniform(-0.147, 0.165))
                    p, n = self.sample(d, v, h)
                    facing = _unit(n + 1.21 * Z)
                    width = rng.uniform(0.0014, 0.0032) * (0.24 + 0.76 * arc)
                    tint = rng.uniform(0.68, 1.37) * np.array([46, 30, 21])
                    fibres.filament(p, facing, width, tint)


def _loose_knot(head, camera, hairline):
    scalp = _LooseKnot(head, camera, hairline)
    rng = np.random.default_rng(120731)
    sections, fibres = _Mesh(), _Wisps()
    scalp.foundation(sections)
    scalp.locks(sections, rng)
    scalp.details(fibres, rng)
    scalp.tendrils(sections, fibres, rng)
    _Knot(scalp).add(sections, fibres, rng)
    scalp.leading_locks(sections, fibres, rng)
    fibres.rootlets(scalp, rng)
    scalp.tracery(fibres, rng)
    scalp.halo(fibres, rng)
    scalp.wisps(fibres, rng)
    albedo, normal = _strand_maps(seed=16471)
    body = sections.finish("HairSections", 0.677, albedo)
    body.update(normalMap=normal, normalScale=0.33, groom="loose-knot", closedBrush=True)
    return [body, fibres.finish("HairWisps", 0.72)]


def hair(head, camera, hairline, style):
    """Use a calibrated source camera and a left-to-right hairline trace."""
    if style == "loose-knot":
        return _loose_knot(head, camera, hairline)
    if style not in ("textured", "ponytail"):
        raise ValueError("Choose textured, loose-knot or ponytail")
    textured = style == "textured"
    rng = np.random.default_rng(730201 if textured else 841452)
    sections, fibres = _Mesh(), _Wisps()
    scalp = _Collected(head, camera, hairline, textured)
    scalp.foundation(sections)
    scalp.locks(sections, rng)
    scalp.details(fibres, rng)
    scalp.temple(sections)
    back = _LowKnot(scalp) if textured else _Tail(scalp)
    back.add(sections, fibres, rng)
    scalp.leading_locks(sections, fibres, rng)
    fibres.rootlets(scalp, rng)
    scalp.tracery(fibres, rng)
    if textured:
        _coils(scalp, fibres, rng)
    else:
        scalp.halo(fibres, rng)
        scalp.flyaways(fibres, rng)
        back.wisps(fibres, rng)
    albedo, normal = _material(textured)
    body = sections.finish("HairSections", 0.77 if textured else 0.623, albedo)
    body.update(normalMap=normal, normalScale=0.37, groom=style, closedBrush=True)
    fly = fibres.finish("HairWisps", 0.72)
    fly["colors"] = np.rint(fly["colors"] * [0.74, 0.89, 1.03]).clip(0, 255).astype("u1")
    return [body, fly]
