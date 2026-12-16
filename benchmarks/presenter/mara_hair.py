"""Mara's brushed-back knot. Native bind coordinates are Y up, in decimetres."""

import numpy as np
from scipy.interpolate import CubicSpline, PchipInterpolator

from hair import PI, X, Y, Z, _Coil, _Mesh, _Parting, _comb, _ease, _gauss, _strand_maps, _unit


class _Brush(_Parting):
    """Brush up from the forehead, then collect behind the crown."""

    part = 0.092

    def __init__(self, head, *, swept=True):
        super().__init__(head)
        self.swept = swept
        # Fitted angles in the head's ellipsoid chart, from nape to nape.
        # The central roots descend gently between two unequal temple arcs.
        self.hairline = PchipInterpolator(
            [-PI, -2.7, -2.19, -2.045, -1.9, -1.65, -1.55, -1.43, -1.36, -1.22, -1.10,
             -0.954, -0.742, -0.543, -0.385, -0.201, 0.047, 0.219, 0.354, 0.462, 0.632,
             0.777, 0.970, 1.10, 1.26, 1.38, 1.44, 1.55, 1.65, 1.9, 2.045, 2.19, 2.7, PI],
            [2.106, 2.11, 1.993, 1.815, 1.653, 1.618, 1.666, 1.882, 1.898, 1.79, 1.687,
             1.6, 1.514, 1.39, 1.333, 1.297, 1.364, 1.326, 1.297, 1.348, 1.42,
             1.522, 1.57, 1.65, 1.748, 1.863, 1.847, 1.666, 1.618, 1.653, 1.815, 1.993, 2.11, 2.106],
        )

        # Combed height at the crown (decimetres). The two banks carry
        # different amounts of slack over the ears and forehead.
        self.height = PchipInterpolator(
            [-PI, -1.85, -1.43, -1.16, -0.97, -0.82, -0.59, -0.50, -0.36, -0.19, -0.03,
             0.12, 0.28, 0.53, 0.72, 0.97, 1.22, 1.45, 1.74, 2.10, PI],
            [0.072, 0.079, 0.092, 0.074, 0.080, 0.104, 0.137, 0.118, 0.182, 0.167, 0.153,
             0.191, 0.145, 0.125, 0.165, 0.100, 0.091, 0.081, 0.095, 0.072, 0.072],
        )

    @staticmethod
    def _sweep(s, v):
        """Follow the low left wave and the tighter, rightward forelock."""
        # Fan out over the temples, then return to the gathering pole.
        fan = _ease((v - 0.008) / 0.361) * (1 - _ease((v - 0.43) / 0.34))
        side = _gauss((s + 0.02) / 1.23) * (1 - _ease((abs(s) - 0.91) / 0.53))
        swing = 0.426 + 0.051 * _ease((s + 0.04) / 0.26)
        spread = swing * np.tanh((s - 0.068) / 0.164) * side * fan
        # Turn the narrow forelock to the right, then back over the left wave.
        rise = _ease(v / 0.109)
        bend = 0.049 * _gauss((s - 0.043) / 0.37) * _gauss((v - 0.129) / 0.115)
        bend -= 0.048 * _gauss((s + 0.117) / 0.33) * _gauss((v - 0.305) / 0.141)
        bend += 0.048 * _gauss((s - 0.61) / 0.34) * _gauss((v - 0.292) / 0.108)
        return spread + rise * bend

    @staticmethod
    def _compression(s, v):
        """Draw the two ridges together over the crown, staggering their crests."""
        gathered = 0.029 * _gauss((s - 0.041) / 0.253) + 0.010 * _gauss(s / 1.17)
        gathered += 0.019 * _gauss((abs(s) - 1.42) / 0.48)
        ridge = 0.009 * np.cos(18 * s + 11 * v + 1.1 * np.sin(9 * s - 13 * v))
        return (gathered - ridge * _gauss(s / 1.38)) * _ease(v / 0.25) * (1 - _ease((v - 0.52) / 0.25))

    def sample(self, d, v, offset=0, root_delta=0, coverage=1, *, crossing=False):
        d, v = np.broadcast_arrays(d, v)
        s = (self.part + d + PI) % (2 * PI) - PI
        if self.swept:
            s += self._sweep(s, v)
        opening = self.hairline(s)
        opening += 0.004 * np.sin(28 * s - 0.3) + 0.003 * np.sin(61 * s + 0.4)
        a = (opening + (1.58 - opening) * _ease(v / 0.82)) * (1 - v) + 0.073 * v + root_delta
        # The fitted root chart is fixed. Move the gathering pole rearward
        # with the comb, leaving room behind the crown for a low coil.
        tilt = 0.33 + 0.63 * _ease(v / 0.95)
        pole = np.cos(tilt)[..., None] * Y - np.sin(tilt)[..., None] * Z
        fore = np.sin(tilt)[..., None] * Y + np.cos(tilt)[..., None] * Z
        drift = 0.084 * np.sin(3 * s + 5 * v) + 0.034 * np.sin(5 * s - 11 * v)
        b = s + np.sin(PI * v) * (drift - 0.061 * np.cos(s)) + 0.079 * v * v
        tangent = np.cos(b)[..., None] * fore + np.sin(b)[..., None] * X
        q = np.cos(a)[..., None] * pole + np.sin(a)[..., None] * tangent
        radius = self.radius(q.reshape(-1, 3)).reshape(d.shape)
        p = self.origin + self.size * q * radius[..., None]
        n = _unit(q / self.size)

        front = _gauss((s + 0.12) / 1.02)
        height = self.height(s)
        height += 0.032 * _gauss((abs(s) - 1.54) / 0.27) * _gauss((v - 0.14) / 0.103)
        height += 0.018 * _gauss((abs(s) - 1.37) / 0.22) * _gauss((v - 0.245) / 0.06)
        ripple = 0.014 * np.sin(12 * s + 4 * v) + 0.008 * np.cos(22 * s - 7 * v)
        height += ripple * (0.51 + 0.49 * front)
        height *= 0.86 + 0.15 * np.sin(PI * v) + 0.059 * np.sin(14 * v + 3 * s)
        height *= 1 - 0.52 * _ease((v - 0.57) / 0.38)
        seam = np.exp(-np.abs(d) / 0.019) * (1 - _ease((v - 0.44) / 0.24))
        if self.swept:
            height -= self._compression(s, v)
            if crossing:
                # Sweep the lock across the valley. The paired foundation lips
                # underneath it must still seat on skin for strand generation.
                seam = 0
        lift = height * (1 - seam) * (1 - np.exp(-10.6 * v))
        lift -= 0.016 * np.exp(-43 * v) + 0.008 * seam
        return p + n * (lift * coverage + offset)[..., None], n

    def tendrils(self, sections, fibres, rng):
        """Pull the temple locks behind the ear. Let a few loose ends escape."""
        for side in (-1, 1):
            t = np.linspace(0, 1, 27)
            u = np.linspace(-1, 1, 5)[:, None]
            v = 0.011 + 0.47 * t
            d = side * (1.14 + 0.17 * np.sin(PI * t) + u * (0.009 + 0.018 * np.sin(PI * t)))
            p, n = self.sample(d - self.part, v, -0.009 + 0.031 * np.sin(PI * t) * (1 - 0.7 * u * u))
            sections.sheet(p, n, 0.32 + 0.024 * u, 0.03 + 0.78 * t)
            # A tucked root at the temple. The longer side falls behind the
            # ear then curls forward and tapers out beside the jaw.
            start, _ = self.sample(np.array(1.71 * side - self.part), np.array(0.16), -0.014)
            path = np.array([[0.739, -0.033, -0.20], [0.759, -0.214, -0.19],
                             [0.734, -0.483, -0.16], [0.791, -0.634, -0.08],
                             [0.713, -0.798, -0.04], [0.647, -0.947, -0.103]])
            path[:, 0] *= side
            if side > 0:
                path[:, 1] *= 0.81
            line = CubicSpline(np.linspace(0, 1, len(path) + 1), np.vstack((start, self.origin + path)))
            for _ in range(7):
                wave = rng.uniform(0, 2 * PI) + t * rng.uniform(8, 15)
                p = line(t * rng.uniform(0.68, 1.08))
                p[:, 0] += rng.uniform(0.011, 0.059) * np.sin(wave) * _ease(t / 0.31)
                width = rng.uniform(0.0011, 0.0022) * (1 - 0.91 * t**1.55)
                fibres.filament(p, _unit(side * X * 0.72 + Z), width, np.array([50, 34, 24]))

    def leading_locks(self, sections, fibres, rng):
        """Two loose bends lead up and over the crown."""
        for sign in (-1, 1):
            t = np.linspace(0, 1, 29)
            u = np.linspace(-1, 1, 7)[:, None]
            v = 0.013 + 0.80 * t
            arc = np.sin(PI * t)
            if self.swept:
                if sign < 0:
                    d = -0.224 - 0.092 * _gauss((v - 0.206) / 0.074) + 0.036 * np.sin(14 * v)
                else:
                    d = 0.018 + 0.031 * np.sin(10 * v - 1.4) - 0.093 * _gauss((v - 0.289) / 0.153)
                width = 0.049 + 0.063 * _ease(v / 0.13) * (1 - _ease((v - 0.37) / 0.40))
            else:
                d = sign * (0.186 + 0.12 * np.sin(7 * t + sign) + 0.045 * np.sin(14 * t))
                width = 0.023 + 0.079 * arc**0.71
            offset = -0.014 + (0.036 - 0.021 * u * u) * arc**0.67
            p, n = self.sample(d + u * width, v, offset, crossing=sign > 0)
            sections.sheet(_comb(p, 0.62), n, 0.317 + 0.068 * u, 0.021 + 0.96 * t)
            for _ in range(18):
                lane = rng.uniform(-1.4, 1.4)
                lift = -0.012 + rng.uniform(0.044, 0.083) * arc**0.83
                p, n = self.sample(d + lane * width + 0.031 * np.sin(12 * t + lane), v, lift, crossing=sign > 0)
                diam = rng.uniform(0.0012, 0.0036) * (0.11 + 0.89 * arc**0.63)
                fibres.filament(p, _unit(n + 0.4 * Z), diam, rng.uniform(0.67, 1.33) * np.array([49, 33, 25]))

    def flyaways(self, fibres, rng):
        for sign in (-1, 1):
            t = np.linspace(0, 1, 16)
            arc = np.sin(PI * t)
            for _ in range(24):
                s = sign * rng.uniform(1.03, 1.71)
                d = s - self.part + rng.uniform(-0.12, 0.12) * np.sin(2 * PI * t)
                v = rng.uniform(0.013, 0.23) + rng.uniform(0.11, 0.37) * t
                h = -0.011 + (0.057 + 0.15 * rng.random() ** 2) * arc**1.2
                p, n = self.sample(d, v, h)
                w = rng.uniform(0.0010, 0.0025) * (0.19 + 0.81 * arc**0.71)
                fibres.filament(p, _unit(n + 0.94 * Z), w, rng.uniform(0.68, 1.39) * np.array([47, 32, 23]))

    def halo(self, fibres, rng):
        """Small free loops at the crown and over each ear, tucked at both ends."""
        t = np.linspace(0, 1, 16)
        arc = np.sin(PI * t)
        for side in (-1, 1):
            for i in range(23):
                if i < 11:
                    s = self.part + side * rng.uniform(0.008, 0.12 if i < 4 else 0.64)
                    v = rng.uniform(0.225, 0.369) + rng.uniform(0.223, 0.367) * t
                    h = rng.uniform(0.053, 0.154)
                else:
                    s = side * rng.uniform(1.25, 1.78)
                    v = rng.uniform(0.039, 0.172) + rng.uniform(0.108, 0.314) * t
                    h = rng.uniform(0.087, 0.257)
                phase = rng.uniform(-PI, PI)
                d = s - self.part + arc * (rng.uniform(-0.122, 0.197) + 0.068 * np.sin(9 * t + phase))
                lift = -0.019 + h * arc**1.6 * (1 + 0.23 * np.sin(8 * t + phase))
                p, n = self.sample(d, v, lift, crossing=True)
                width = rng.uniform(0.00089, 0.00196) * (0.17 + 0.83 * arc**0.53)
                tint = rng.uniform(0.72, 1.41) * np.array([50, 34, 24])
                facing = _unit(n + 0.93 * Z)
                tangent = _unit(np.gradient(_comb(p, 0.71), axis=0))
                across = _unit(np.cross(tangent, facing))
                # Skip edge-on spirals which would flip a free ribbon inside out.
                if np.min(np.sum(across[1:] * across[:-1], axis=1)) > 0.39:
                    fibres.filament(p, facing, width, tint)


class _Knot(_Coil):
    axis = _unit(np.array([-0.073, 0.55, -0.84]))
    across = _unit(np.cross(axis, Z))
    fore = _unit(np.cross(across, axis))

    def __init__(self, scalp):
        self.center = scalp.origin + [-0.031, 0.526, -1.01]


def hair(head, *, swept=True):
    """Return both guide primitives. Set swept=False for the original part."""
    rng = np.random.default_rng(120731)
    sections, fibres = _Mesh(), _Mesh()
    scalp = _Brush(head, swept=swept)
    scalp.foundation(sections)
    scalp.locks(sections, rng)
    scalp.details(fibres, rng)
    scalp.tendrils(sections, fibres, rng)
    _Knot(scalp).add(sections, fibres, rng)
    scalp.leading_locks(sections, fibres, rng)
    scalp.rootlets(fibres, rng)
    scalp.tracery(fibres, rng)
    scalp.flyaways(fibres, rng)
    if swept:
        scalp.halo(fibres, rng)
    albedo, normal = _strand_maps(seed=16471)
    body = sections.finish("HairSections", 0.655, albedo)
    body.update(normalMap=normal, normalScale=0.31, groom="mara")
    return [body, fibres.finish("HairWisps", 0.72)]
