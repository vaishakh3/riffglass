"""Mira's folded, rib-knit turtleneck. Units are decimetres, +Z faces camera."""

from functools import lru_cache
import numpy as np

_tau = 2 * np.pi


def _unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-10)


def _bell(x, centre, spread):
    return np.exp(-(((x - centre) / spread) ** 2))


def _rgb(arr):
    return np.clip(np.rint(arr), 0, 255).astype(np.uint8)


def _normals(p, loop=True):
    # Rows go down, columns go towards the viewer's right on the front.
    across = np.roll(p, -1, 1) - np.roll(p, 1, 1) if loop else np.gradient(p, axis=1)
    return _unit(np.cross(np.gradient(p, axis=0), across))


def _grid(name, p, *, rough=0.83, uv=None, texture=None, colors=None, color="#ffffff", normals=None):
    rows, cols = p.shape[:2]
    i = np.arange(p.shape[0] * p.shape[1], dtype=np.int32).reshape(rows, cols)[:-1, :-1].flatten()
    tris = np.stack((i, i + cols, i + cols + 1, i, i + cols + 1, i + 1), axis=1).reshape(-1, 3)
    out = dict(
        name="Outfit" + name,
        positions=p.reshape(-1, 3).astype(np.float32),
        triangles=tris,
        roughness=rough,
        color=color,
    )
    if normals is not None:
        out["normals"] = normals.reshape(-1, 3).astype(np.float32)
    if uv is not None:
        out.update(uv=uv.reshape(-1, 2).astype(np.float32), texture=texture)
    if colors is not None:
        out["colors"] = _rgb(colors).reshape(-1, 3)
    return out


def _close(p):
    return np.concatenate((p, p[:, :1]), axis=1)


def _length(p):
    return np.vstack(
        (np.zeros((1, p.shape[1])), np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=-1), axis=0))
    )


def _smooth(v):
    t = np.clip(v, 0, 1)
    return t * t * (3.0 - 2.0 * t)


def _normal_tex(height, sx, sy):
    gx = (np.roll(height, 1, axis=1) - np.roll(height, -1, axis=1)) * sx * 0.5
    gy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * sy * 0.5
    return _rgb((_unit(np.stack((gx, gy, np.ones_like(gx)), axis=-1)) + 1) * 127.5)


@lru_cache(None)
def _knit(rib):
    """Periodic fine merino. Model stitch height separately from dyed yarn."""
    n = 320
    y, x = (np.mgrid[:n, :n].astype(np.float32) + 0.5) / n
    rng = np.random.default_rng(1041 + int(rib))
    fine = rng.standard_normal((n, n)).astype(np.float32)
    # Two needles per subtle raised rib, with slubs and tiny purls.
    u = 16 * x + 0.022 * np.sin(_tau * (x + 2 * y)) + 0.021 * np.sin(_tau * (7 * x - 3 * y))
    v = 23 * y + 0.081 * np.sin(_tau * (4 * x - 2 * y)) + 0.046 * np.cos(_tau * (9 * x + 5 * y))
    wale = 0.5 + 0.5 * np.cos(_tau * (u + 0.012 * np.sin(_tau * v)))
    needle = ((2 * u + 0.5) % 1) - 0.5
    phase = v - 1.24 * np.sqrt(needle**2 + 0.002)
    twist = 0.5 + 0.5 * np.cos(_tau * phase)
    loop = (0.5 + 0.5 * np.cos(_tau * needle)) ** 0.7
    # Adjacent yarns sit at slightly different heights and take up dye
    # unevenly. Keep the color contrast small enough for distant portraits.
    loft = (0.45 if rib else 0.21) * (wale - 0.5) + (0.48 + 0.52 * wale) * (loop * 0.33 + twist * 0.33)
    loft += 0.077 * np.sin(_tau * (phase * 3 + needle)) + 0.081 * fine
    marl = 0.015 * np.cos(_tau * (x - 2 * y)) + 0.012 * np.cos(_tau * (6 * x + 3 * y))
    marl += 0.009 * np.sin(_tau * (13 * x - 7 * y)) + 0.012 * np.sin(_tau * (11 * x + y))
    dye = np.array([20.0, 77.0, 83.0]) if rib else np.array([19.0, 75.0, 81.0])
    sheen = (loft - 0.25) * 0.125 + 0.020 * fine + marl
    shade = (0.063 if rib else 0.036) * ((1.0 - wale) ** 2 - 0.375)
    color = _rgb(dye + (sheen - shade)[..., None] * [31.0, 76.0, 79.0])
    return color, _normal_tex(loft, 1.19 if rib else 0.97, 1.11)


@lru_cache(None)
def _stitch():
    """Inside-out raglan welt with two rows of matching fine thread."""
    y, x = (np.mgrid[:128, :128].astype(np.float32) + 0.5) / 128.0
    u, v = x, y * 10
    line = _bell(u, 0.5, 0.087)
    loop = 0.0
    for side in (-1, 1):
        a = (v + 0.08 * side) % 1 - 0.5
        d = u - 0.5 - side * (0.232 + 0.031 * np.cos(_tau * a))
        loop += _bell(d, 0, 0.046) * np.exp(-((a / 0.38) ** 6))
    h = 0.44 * loop - 0.40 * line + 0.06 * np.cos(_tau * (3 * u + 0.12 * np.sin(_tau * v)))
    return _rgb(np.array([19, 75, 81]) + h[..., None] * [18, 25, 25]), _normal_tex(h, 1.9, 0.70)


def _fabric(name, p, uv, n, grade, rib=False, seam=False):
    tex, bump = _stitch() if seam else _knit(rib)
    tint = np.clip(grade, 0, 1)[..., None] * np.ones(3) * 255.0
    mesh = _grid(name, p, uv=uv, texture=tex, normals=n, colors=tint, rough=0.875 if rib else 0.89)
    mesh.update(normalMap=bump, normalScale=0.56 if rib else 0.44)
    return mesh


def _lip(a):
    # The folded edge sits a little lower at her throat than at her nape.
    return (
        5.887
        - 0.098 * np.cos(a)
        - 0.018 * np.cos(2 * a + 0.63)
        + 0.022 * np.sin(3 * a - 0.62)
        - 0.018 * np.sin(a)
    )


@lru_cache(None)
def _skin_tex(skin):
    """Soft pigmentation, collar contact and subtle transverse neck lines."""
    h, w = 128, 384
    v, u = np.mgrid[:h, :w].astype(np.float32) + 0.5
    y = 6.42 - 1.02 * v / h
    a = _tau * (u / w - 0.5)
    base = np.array([int(skin[i : i + 2], 16) for i in (1, 3, 5)])
    rng = np.random.default_rng(149)
    fleck = rng.standard_normal((h, w))
    blend = _smooth((6.064 - y) / 0.099)
    slope = 0.84 - 0.61 * (6.12 - y) + 0.013 * np.sin(a)
    scm = _bell(abs(a), slope, 0.17)
    d = np.maximum(0.0, y - _lip(a))
    # Warm reflected light and fine skin variation soften at the exact cut.
    contact = 0.17 * np.exp(-d / 0.046) + 0.035 * np.exp(-d / 0.17)
    hue = 0.009 * np.sin(8 * a + 12 * y) + 0.011 * np.cos(3 * a - 10 * y) + 0.010 * fleck
    hue += 0.009 * np.sin(21 * a + 37 * y) * np.cos(64 * y - 8 * a)
    hue += 0.021 * scm - 0.017 * _bell(abs(a), slope - 0.22, 0.16)
    curve = 5.90 + 0.031 * np.sin(2 * a + 0.45) - 0.022 * np.cos(a - 0.4)
    line = _bell(y, curve, 0.009) * _bell(a, 0.12, 0.73)
    hue += -0.025 * line + 0.012 * _bell(y, curve - 0.013, 0.014) * _bell(a, 0.15, 0.71)
    for k in range(15):
        size = rng.uniform(0.003, 0.009)
        hue -= (
            rng.uniform(0.018, 0.081)
            * _bell(a, rng.uniform(-1.4, 1.4), size * 2)
            * _bell(y, rng.uniform(5.79, 6.03), size)
        )
    hue -= contact
    variation = hue[..., None] * base + np.stack((1.7 + scm, -0.75 * line, -1.6 * scm), axis=-1)
    return _rgb(base + blend[..., None] * variation)


# Only the quads touching the boundary of Mira's 46-point neck opening.
# Retaining these indices allows an exact normal match after facial fitting.
_CUT = np.array(
    [
        (756, 754, 755, 757),
        (770, 768, 769, 771),
        (791, 796, 794, 790),
        (795, 1038, 793, 799),
        (768, 770, 778, 777),
        (754, 756, 771, 769),
        (755, 820, 821, 757),
        (820, 826, 827, 821),
        (821, 827, 828, 822),
        (827, 833, 834, 828),
        (833, 839, 840, 834),
        (839, 845, 846, 840),
        (845, 851, 852, 846),
        (1031, 857, 858, 1033),
        (790, 794, 798, 792),
        (815, 1039, 1038, 795),
        (796, 791, 1039, 815),
        (1052, 1031, 1033, 1041),
        (1037, 1036, 777, 929),
        (766, 768, 777, 1036),
        (851, 1052, 1041, 852),
        (3692, 3693, 1037, 929),
        (799, 793, 3693, 3692),
        (7475, 7476, 7474, 7473),
        (7489, 7490, 7488, 7487),
        (7507, 7506, 7509, 7511),
        (7510, 7513, 7508, 7730),
        (7487, 7496, 7497, 7489),
        (7473, 7488, 7490, 7475),
        (7474, 7476, 7532, 7531),
        (7531, 7532, 7538, 7537),
        (7532, 7533, 7539, 7538),
        (7538, 7539, 7545, 7544),
        (7544, 7545, 7551, 7550),
        (7550, 7551, 7557, 7556),
        (7556, 7557, 7563, 7562),
        (7723, 7725, 858, 857),
        (7506, 792, 798, 7509),
        (7527, 7510, 7730, 7731),
        (7511, 7527, 7731, 7507),
        (7744, 7733, 7725, 7723),
        (7729, 7631, 7496, 7728),
        (7485, 7728, 7496, 7487),
        (7562, 7563, 7733, 7744),
        (10360, 7631, 7729, 10361),
        (7513, 10360, 10361, 7508),
    ]
)


def _throat(head, neck, skin):
    q = np.array([head[i] for i in neck], float)
    centre = 0.5 * (q.min(axis=0) + q.max(axis=0))
    centre[1] = 0.0
    a = np.arctan2(q[:, 0] - centre[0], q[:, 2] - centre[2])
    if np.diff(np.unwrap(a)).mean() < 0:
        a, q, neck = a[::-1], q[::-1], neck[::-1]
    rows = []
    # Upper return slips inside the moving head. Row four exactly matches
    # the neutral boundary and shares the head's area-weighted normals.
    for dy, scale in ((0.17, 0.81), (0.078, 0.942), (0.034, 0.983), (0.009, 0.993), (0.0, 1.0)):
        r = (q - centre) * [scale, 1.0, scale] + centre
        r[:, 1] += dy
        rows.append(r)
    for w, yy, rx, rz, z in (
        (0.20, 6.023, 0.477, 0.445, 0.286),
        (0.41, 5.988, 0.470, 0.441, 0.280),
        (0.63, 5.953, 0.462, 0.437, 0.274),
        (0.79, 5.915, 0.456, 0.433, 0.267),
        (0.93, 5.875, 0.451, 0.431, 0.259),
        (1.0, 5.833, 0.451, 0.432, 0.249),
        (1.0, 5.788, 0.455, 0.434, 0.236),
        (1.0, 5.738, 0.460, 0.437, 0.222),
        (1.0, 5.681, 0.471, 0.441, 0.210),
        (1.0, 5.602, 0.486, 0.447, 0.199),
        (1.0, 5.481, 0.512, 0.452, 0.180),
    ):
        y = yy + (q[:, 1] - 6.056) * (1.0 - w) ** 1.2
        # The sternocleidomastoid runs down and inward towards the clavicle.
        slope = 0.846 - 0.69 * (6.12 - y) + 0.029 * np.sin(a)
        muscle = (0.020 + 0.003 * np.sin(a)) * _bell(abs(a), slope, 0.158) * _bell(y, 5.89, 0.252)
        muscle -= 0.008 * _bell(abs(a), slope - 0.23, 0.123) * _bell(y, 5.873, 0.234)
        muscle += 0.013 * _bell(a, 0.00, 0.22) * _bell(y, 5.912, 0.122)
        muscle -= 0.003 * _bell(y, 5.889 + 0.024 * np.sin(a * 2 + 0.4), 0.018) * _bell(a, 0.0, 0.80)
        r = np.stack(
            (
                (rx * (1.0 - 0.081 * _bell(y, 6.09, 0.245)) + muscle) * np.sin(a) + 0.035 * (6.08 - y),
                y,
                z + (rz + muscle) * np.cos(a),
            ),
            axis=-1,
        )
        r[:, [0, 2]] = q[:, [0, 2]] * (1.0 - w) + w * r[:, [0, 2]]
        rows.append(r)
    p = np.asarray(rows)
    n = _normals(p)
    if all(i in head for i in _CUT.flat):
        vertices = np.array([[head[i] for i in face] for face in _CUT])
        face_n = np.cross(vertices[:, 2] - vertices[:, 0], vertices[:, 3] - vertices[:, 1])
        touching = (_CUT[None, :, :] == np.asarray(neck)[:, None, None]).any(axis=2)
        boundary = _unit(touching @ face_n)
        w = np.array(
            [0.0, 0.23, 0.70, 0.98, 1.0, 0.94, 0.78, 0.53, 0.26, 0.08, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
        )[:, None, None]
        n = _unit((1.0 - w) * n + w * boundary[None, :, :])
    p = _close(p)
    u = np.unwrap(np.append(a, a[0])) / _tau + 0.5
    uv = np.stack((np.broadcast_to(u, p.shape[:2]), (6.42 - p[..., 1]) / 1.02), axis=2)
    return _grid("Neck", p, normals=_close(n), uv=uv, texture=_skin_tex(skin), rough=0.63)


def _pose(p):
    x, y, z = np.moveaxis(p, -1, 0)
    # A turned chest and unequal shoulder heights, with the head still
    # facing forward. The cloth rotates as a unit at the shoulder joins.
    release = _smooth((5.915 - y) / 0.88)
    yaw = -0.127 * release
    reach = 0.025 * release + 0.040 * _smooth((5.36 - y) / 1.2)
    roll = 0.074 * release
    return np.stack(
        (
            x * np.cos(yaw) + (z - 0.19) * np.sin(yaw) + 0.012 * (5.9 - y),
            y - roll * x - 0.020 * release * np.sin(2.4 * x + 0.4),
            0.19 + (z - 0.19) * np.cos(yaw) - x * np.sin(yaw) + reach,
        ),
        axis=-1,
    )


def _collar():
    # Double layer around the folded edge, a soft bias fold and an
    # underturned lower hem. Radius offsets are in decimetres.
    profile = np.array(
        [
            [0.25, -0.116],
            [0.123, -0.079],
            [0.050, -0.056],
            [0.016, -0.036],
            [0.0, -0.015],
            [0.006, 0.007],
            [0.027, 0.023],
            [0.064, 0.031],
            [0.112, 0.028],
            [0.166, 0.017],
            [0.225, 0.007],
            [0.277, 0.003],
            [0.329, 0.000],
            [0.387, -0.002],
            [0.445, 0.001],
            [0.502, 0.003],
            [0.549, 0.002],
            [0.601, 0.000],
            [0.654, -0.002],
            [0.709, -0.004],
            [0.764, -0.002],
            [0.816, 0.001],
            [0.867, 0.005],
            [0.910, 0.008],
            [0.950, 0.010],
            [0.985, 0.005],
            [1.0, -0.014],
            [0.993, -0.049],
            [0.943, -0.141],
        ]
    )
    t = profile[:, 0:1]
    a = np.linspace(-np.pi, np.pi, 113)[None, :]
    th = a + 0.051 * np.sin(np.pi * t) + 0.038 * t * np.sin(a - 0.77)
    c, s = np.cos(th), np.sin(th)
    # Follow the same shoulder cross sections as the body, with an uneven
    # drape. Offset the edge slightly for the thickness of the folded yarn.
    sections = _sections()
    cut = 2.91 + 0.49 * np.sin(th + 0.18) + 0.33 * np.cos(2 * th + 0.52) + 0.12 * np.sin(5 * th - 0.29)
    w, front, back, yf, ys, yb, _ = [np.interp(cut, np.arange(len(sections)), line) for line in sections.T]
    base_y = ys + np.where(c >= 0.0, yf - ys, yb - ys) * c * c
    base_z = 0.5 * (front + back) + 0.5 * (front - back) * c * (1 + 0.19 * s * s)
    wave = t + (0.168 * np.sin(th - 0.32) + 0.061 * np.sin(2 * th + 0.58)) * np.sin(np.pi * t)
    pleat = 0.048 * _bell(wave, 0.45, 0.144) - 0.027 * _bell(wave, 0.633, 0.088)
    pleat *= 0.61 + 0.28 * np.sin(2 * th - 0.55) + 0.10 * np.cos(3 * th)
    pleat += (0.027 * _bell(wave, 0.78, 0.11) - 0.015 * _bell(wave, 0.36, 0.091)) * (
        0.52 + 0.48 * np.cos(th + 0.43)
    )
    ripple = (
        0.011 * np.sin(3 * th + 2 * t) + 0.007 * np.cos(5 * th - 4 * t) + 0.004 * np.sin(8 * th + 5 * t)
    )
    bulge = pleat + profile[:, 1:2] + ripple + (0.052 - 0.031 * s * s) * t**2
    ease = t**1.95 * (1 + 0.84 * t * (1.0 - t))
    x = (0.523 * (1 - ease) + w * ease + bulge) * s + 0.008 * (1.0 - t)
    y = (
        _lip(th) * (1 - t)
        + (base_y + 0.012 - 0.018 * s * s) * t
        + 0.013 * np.sin(3 * th - 1.35 * t) * np.sin(np.pi * t)
    )
    z = (0.224 + 0.514 * c) * (1 - ease) + base_z * ease + bulge * c
    p = _pose(np.stack((x, y, z), axis=-1))
    p[:, -1] = p[:, 0]
    uv = np.stack((np.broadcast_to(7 * (a / _tau + 0.5), c.shape), _length(p) / 0.374), axis=2)
    n = _close(_normals(p[:, :-1]))
    # Subtle self-occlusion in furrows, stronger inside the collar.
    shade = 0.993 - 0.046 * _bell(wave, 0.64, 0.094) - 0.040 * _bell(t, 0.31, 0.12)
    shade -= 0.11 * _smooth((t - 0.930) / 0.078)
    shade[:4] *= np.array([0.43, 0.56, 0.77, 0.93])[:, None]
    shade[-2:] *= np.array([0.82, 0.66])[:, None]
    return _fabric("Roll", p, uv, n, shade, rib=True)


def _sections():
    # Half breadth, front and back depth, three heights, half front panel.
    # Longer rows trace the clavicle, shoulder cap and upper arm.
    sections = np.array(
        [
            [0.488, 0.613, -0.25, 5.520, 5.748, 5.79, 0.311],
            [0.559, 0.660, -0.32, 5.386, 5.650, 5.71, 0.405],
            [0.628, 0.690, -0.37, 5.293, 5.581, 5.65, 0.468],
            [0.705, 0.710, -0.41, 5.238, 5.523, 5.60, 0.510],
            [0.811, 0.724, -0.45, 5.194, 5.453, 5.56, 0.551],
            [0.934, 0.735, -0.49, 5.159, 5.387, 5.51, 0.597],
            [1.077, 0.745, -0.54, 5.123, 5.329, 5.46, 0.655],
            [1.235, 0.755, -0.59, 5.087, 5.284, 5.40, 0.707],
            [1.366, 0.769, -0.63, 5.047, 5.249, 5.34, 0.758],
            [1.490, 0.785, -0.66, 5.011, 5.218, 5.27, 0.808],
            [1.603, 0.797, -0.69, 4.972, 5.193, 5.20, 0.856],
            [1.705, 0.813, -0.71, 4.925, 5.163, 5.14, 0.909],
            [1.792, 0.829, -0.73, 4.881, 5.125, 5.08, 0.964],
            [1.868, 0.851, -0.75, 4.828, 5.072, 5.02, 1.019],
            [1.935, 0.876, -0.77, 4.765, 4.995, 4.94, 1.080],
            [1.991, 0.903, -0.78, 4.695, 4.896, 4.85, 1.143],
            [2.035, 0.938, -0.79, 4.614, 4.789, 4.75, 1.208],
            [2.066, 0.976, -0.80, 4.517, 4.665, 4.63, 1.278],
            [2.092, 1.011, -0.81, 4.415, 4.541, 4.51, 1.338],
            [2.117, 1.047, -0.82, 4.308, 4.407, 4.38, 1.386],
            [2.135, 1.086, -0.83, 4.191, 4.27, 4.25, 1.418],
            [2.152, 1.125, -0.84, 4.070, 4.13, 4.12, 1.434],
            [2.169, 1.163, -0.85, 3.946, 3.98, 3.98, 1.438],
            [2.181, 1.199, -0.85, 3.812, 3.83, 3.83, 1.436],
            [2.187, 1.229, -0.85, 3.667, 3.67, 3.67, 1.426],
            [2.190, 1.246, -0.85, 3.501, 3.50, 3.50, 1.412],
            [2.193, 1.236, -0.85, 3.322, 3.32, 3.32, 1.393],
            [2.195, 1.193, -0.84, 3.143, 3.14, 3.14, 1.368],
            [2.195, 1.119, -0.83, 2.922, 2.92, 2.92, 1.344],
            [2.194, 1.034, -0.82, 2.665, 2.67, 2.67, 1.311],
            [2.190, 0.974, -0.81, 2.400, 2.40, 2.40, 1.293],
        ]
    )
    return sections


def _body():
    # Add contour samples around the clavicles and upper sleeve folds.
    sections = _sections()
    row = np.sort(np.r_[np.arange(len(sections)), 9.5, 12.5, 14.5, 16.5, 17.5, 18.5])
    width, front, back, yf, ys, yb, seam = [
        np.interp(row, np.arange(len(line)), line)[:, None] for line in sections.T
    ]
    join = np.arcsin(seam / width)
    spans = (52, 31, 24, 31)
    az = np.concatenate(
        (
            join * np.linspace(-1.0, 1.0, spans[0], endpoint=False)[None, :],
            np.pi / 2 + (np.pi / 2 - join) * np.linspace(-1.0, 1.0, spans[1], endpoint=False)[None, :],
            np.pi + join * np.linspace(-1.0, 1.0, spans[2], endpoint=False)[None, :],
            1.5 * np.pi + (np.pi / 2 - join) * np.linspace(-1.0, 1.0, spans[3], endpoint=False)[None, :],
        ),
        axis=1,
    )
    c, s = np.cos(az), np.sin(az)
    x = width * s
    ax = abs(x)
    y = ys + np.where(c >= 0.0, yf - ys, yb - ys) * c * c
    depth = (front - back) * 0.5
    z = 0.5 * (front + back) + depth * c * (1 + 0.19 * s * s)
    frontness = np.clip(c * 3, 0, 1)
    low = _smooth((5.00 - y) / 1.26)
    # Body volume under the knit. Lift one clavicle and leave a little
    # drape over the sternum. Keep the armhole curved into the upper arm.
    clavicle = 5.000 + 0.128 * ax - 0.028 * x
    z += frontness * (
        0.089 * _bell(ax, 0.73, 0.43) * _bell(y, 3.85, 0.69)
        + 0.028 * _bell(ax, 0.68, 0.49) * _bell(y, clavicle, 0.064)
        - 0.010 * _bell(ax, 0.62, 0.44) * _bell(y, clavicle - 0.095, 0.066)
        + 0.025 * _bell(x, 0.06, 0.41) * _bell(y, 4.79, 0.31)
    )
    z += np.tanh(5 * c) * low * (0.091 * _bell(ax, 1.806, 0.238) - 0.205 * _bell(ax, seam, 0.125))
    # The two sides of a pulled seam have unequal strain. The close pairs
    # of ridges and furrows relax into broader folds towards the sternum.
    d = ax - seam
    fold = -0.021 * _bell(d, 0.032, 0.055) * _bell(y, 4.55, 0.42)
    fold += 0.032 * _bell(d, 0.139, 0.092) * _bell(y, 4.51, 0.39)
    fold -= 0.031 * _bell(y, 4.44 + 0.52 * (ax - 1.38) + 0.065 * x, 0.048) * _bell(ax, 1.53, 0.243)
    fold += 0.030 * _bell(y, 4.35 + 0.52 * (ax - 1.38) + 0.064 * x, 0.076) * _bell(ax, 1.57, 0.291)
    fold -= 0.026 * _bell(y, 4.34 + 0.43 * (1.42 - ax) - 0.059 * x, 0.045) * _bell(ax, 1.234, 0.24)
    fold += 0.024 * _bell(y, 4.24 + 0.40 * (1.42 - ax) - 0.066 * x, 0.073) * _bell(ax, 1.183, 0.268)
    fold += 0.027 * _bell(y, 4.948 - 0.34 * (x + 0.60), 0.081) * _bell(x, -0.470, 0.278)
    fold -= 0.018 * _bell(y, 4.879 - 0.34 * (x + 0.60), 0.055) * _bell(x, -0.462, 0.276)
    fold += 0.023 * _bell(y, 4.924 + 0.38 * (x - 0.89), 0.083) * _bell(x, 0.795, 0.335)
    fold -= 0.014 * _bell(y, 4.839 + 0.36 * (x - 0.89), 0.080) * _bell(x, 0.801, 0.289)
    fold += (
        0.018 * np.sin(13.8 * ax + 2.26 * y + 0.46 * x) * _bell(ax, 1.413, 0.437) * _bell(y, 4.91, 0.314)
    )
    fold += 0.007 * np.sin(7 * x - 4 * y) * _bell(y, 4.461, 0.51)
    z += fold * frontness
    p = _pose(np.stack((x, y, z), axis=-1))
    n = _normals(p)

    # Use the very same vertices on the seam and the sleeve panels. The
    # inlaid welt is part of the surface so no loose overlaid strip can gap.
    starts = np.cumsum((0,) + spans[:-1])
    strips = []
    for idx, span in zip(starts, spans):
        path = p[:, idx]
        l, r = p[:, idx - 1] - path, p[:, (idx + 1) % sum(spans)] - path
        l *= np.minimum(0.77, 0.023 / np.linalg.norm(l, axis=1, keepdims=True))
        r *= np.minimum(0.77, 0.023 / np.linalg.norm(r, axis=1, keepdims=True))
        across = np.stack((l, l * 0.72, l * 0.36, np.zeros_like(l), r * 0.36, r * 0.72, r), axis=1)
        h = np.array([0.0, 0.0017, 0.0011, -0.0014, 0.0011, 0.0017, 0.0])
        trim = path[:, None, :] + across + n[:, idx : idx + 1] * h[None, :, None]
        strips.extend([trim, p[:, idx + 1 : idx + span]])
    full = np.concatenate(strips, axis=1)
    nf = _normals(full)
    full, nf = _close(full), _close(nf)
    # Contact follows the collar's drape. The larger, softly shaded folds
    # sit above the much finer yarn scale.
    grade = 0.989 - 0.012 * np.cos(6 * x + 2 * y) - 0.007 * np.sin(12 * x - 3 * y)
    attach = 2.91 + 0.49 * np.sin(az + 0.18) + 0.33 * np.cos(2 * az + 0.52) + 0.12 * np.sin(5 * az - 0.29)
    grade -= 0.177 * np.exp(-np.maximum(0.0, row[:, None] - attach - 0.18) / 1.127)
    grade -= 0.065 * _bell(d, 0.018, 0.057) * _bell(y, 4.47, 0.73)
    grade -= 0.041 * _bell(d, -0.077, 0.06) * _bell(y, 4.62, 0.590)
    grade -= 0.078 * _bell(ax, seam, 0.175) * low
    grade += np.clip(fold * 1.44, -0.056, 0.014) * frontness
    # Unroll each section separately so wales pass through each dart along
    # its own grain. A little UV drift follows local fabric tension.
    ufront = x * (1 + 0.079 * s * s) + 0.010 * np.sin(4 * y + 2 * x) + 0.23 * fold
    panel_names = ("Yoke", "R", "Back", "L")
    panels, welt = [], []
    cursor = 0
    for j, (name, idx, span) in enumerate(zip(panel_names, starts, spans)):
        a, b = cursor, cursor + 6
        cursor = b + span
        trim = full[:, a : b + 1]
        uv = np.stack(
            (
                np.broadcast_to([0.0, 0.14, 0.32, 0.5, 0.68, 0.86, 1.0], trim.shape[:2]),
                _length(trim) / 0.251,
            ),
            axis=-1,
        )
        welt.append(
            _fabric(
                "Lock" + str(j),
                trim,
                uv,
                nf[:, a : b + 1],
                np.broadcast_to(grade[:, idx : idx + 1], trim.shape[:2]),
                seam=True,
            )
        )
        pos = full[:, b : cursor + 1]
        inds = np.arange(idx, idx + span + 1) % sum(spans)
        if name in ("L", "R"):
            arm = np.unwrap(az[:, inds], axis=1)
            u = (arm - (1.5 if name == "L" else 0.5) * np.pi) * (0.8 * depth + 0.2 * width)
            v = _length(pos)
        else:
            u = ufront[:, inds] * (1 if name == "Yoke" else -1)
            v = 5.73 - pos[..., 1] + 0.063 * pos[..., 0]
        # Narrow the first and last course in proportion to the welt inset.
        for k, adj in ((0, 1), (-1, -2)):
            frac = np.linalg.norm(pos[:, k] - pos[:, adj], axis=1) / np.linalg.norm(
                p[:, inds[k]] - p[:, inds[adj]], axis=1
            )
            u[:, k] = u[:, adj] + (u[:, k] - u[:, adj]) * frac
        uv = np.stack((u / 0.381, v / 0.362), axis=-1)
        panels.append(_fabric(name, pos, uv, nf[:, b : cursor + 1], grade[:, inds]))
    return panels + welt


def costume(head, neck, skin):
    """Return a fitted neck and full merino sweater. Units are decimetres."""
    return [_throat(head, neck, skin), _collar(), *_body()]
