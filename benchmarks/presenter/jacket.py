"""Open, softly washed chore jacket and ivory rib mock neck. Decimetres, +Y up, +Z forward."""

from functools import lru_cache
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter
from costume import (
    _bell,
    _close,
    _collar,
    _grid,
    _length,
    _normal_tex,
    _normals,
    _pose,
    _rgb,
    _sections,
    _smooth,
    _throat,
    _unit,
)

_TAU = 2 * np.pi


@lru_cache(None)
def _mill(denim):
    """The visible weave and tangent-space relief share one repeat."""
    n = 352 if denim else 192
    y, x = (np.mgrid[:n, :n].astype(float) + 0.5) / n
    rng = np.random.default_rng(25047 + denim)

    def noise(scale):
        z = gaussian_filter(rng.standard_normal((n, n)), scale, mode="wrap")
        return z / z.std()

    fibre = noise(0.42)
    tuft = noise((3.4, 0.68))
    wear = noise((11.5, 3.1))
    if denim:
        # 3/1 right-hand twill. The paler weft emerges between the
        # indigo warp floats. Offset the diagonal one pick at each end.
        warp = 56 * x + 0.049 * np.sin(_TAU * (3 * y + x)) + 0.023 * np.sin(_TAU * (15 * y - 2 * x))
        pick = 48 * y + 0.055 * np.cos(_TAU * (4 * x - y)) + 0.043 * np.sin(_TAU * (14 * x + 7 * y))
        width = (warp + 0.5) % 1 - 0.5
        row = (pick + 0.5) % 1 - 0.5
        cross = (np.floor(warp + 0.5) + np.floor(pick + 0.5)) % 4
        weft = (cross == 0) * _bell(width, 0, 0.44) * _bell(row, 0, 0.41)
        float_yarn = (0.5 + 0.5 * np.cos(_TAU * warp)) ** 0.47
        cord = np.cos(_TAU * (warp + pick + 0.35) / 4)
        relief = 0.41 * (float_yarn - 0.58) + 0.22 * weft + 0.172 * cord + 0.073 * tuft + 0.086 * fibre
        salt = 0.072 * fibre + 0.054 * tuft + 0.062 * wear + 0.046 * cord + 0.072 * float_yarn
        dye = [78.0, 108.0, 143.0] + salt[..., None] * [57, 65, 71] + weft[..., None] * [51, 45, 37]
        return _rgb(dye), _normal_tex(relief, 1.23, 1.08)
    rib = 12 * x + 0.021 * np.sin(_TAU * (6 * x + 3 * y)) + 0.032 * np.sin(_TAU * (x + 5 * y))
    needle = (2 * rib + 0.5) % 1 - 0.5
    course = 19 * y - 1.075 * np.sqrt(needle**2 + 0.004) + 0.082 * np.cos(_TAU * (7 * x - 4 * y))
    loop = _bell(abs(needle), 0.21 + 0.059 * np.cos(_TAU * course), 0.105)
    ridge = 0.5 + 0.5 * np.cos(_TAU * rib)
    pile = 0.27 * ridge + 0.28 * loop + 0.14 * np.cos(_TAU * course) + 0.063 * fibre + 0.045 * tuft
    cream = [236.0, 227.0, 207.0] + (0.054 * wear + 0.038 * tuft + 0.036 * fibre + 0.26 * (pile - 0.25))[
        ..., None
    ] * [58, 64, 69]
    return _rgb(cream), _normal_tex(pile, 1.26, 1.06)


def _panel(name, p, u, v, tint, *, denim=True, side=1, loop=False, strength=0.51):
    n = _close(_normals(p[:, :-1])) if loop else _normals(p, False) * side
    flip = slice(None, None, side)
    uv = np.stack(np.broadcast_arrays(u, v), axis=2)
    grade = np.broadcast_to(tint, p.shape[:2])[..., None]
    shade = grade * ([0.938, 0.991, 1.0] if denim else [1.0, 1.0, 1.0])
    color, normal = _mill(denim)
    out = _grid(
        name,
        p[:, flip],
        uv=uv[:, flip],
        normals=n[:, flip],
        rough=0.79 if denim else 0.87,
        texture=color,
        colors=255 * shade[:, flip],
    )
    out.update(normalMap=normal, normalScale=strength)
    return out, n


def _trunk(row, angle, layer):
    # Both layers use the fitted shoulder and upper arm sections.
    sections = _sections()
    width, front, back, yf, ys, yb, seam = [np.interp(row, np.arange(len(s)), s) for s in sections.T]
    c, s = np.cos(angle), np.sin(angle)
    width = width + layer * 0.116
    x = width * s
    ax = abs(x)
    y = ys + np.where(c >= 0, yf - ys, yb - ys) * c * c
    y += layer * (0.046 + 0.021 * s * s) * _smooth((5.18 - row) / 5.18)
    z = 0.5 * (front + back) + (0.5 * (front - back) + layer * 0.118) * c * (1 + 0.19 * s * s)
    near = np.clip(3 * c, 0, 1)
    low = _smooth((5 - y) / 1.11)
    z += near * (
        0.079 * _bell(ax, 0.72, 0.49) * _bell(y, 3.82, 0.68)
        + 0.024 * _bell(x, 0.08, 0.32) * _bell(y, 4.74, 0.42)
    )
    z += (
        np.tanh(4 * c)
        * low
        * (
            0.070 * _bell(ax, 1.86 + 0.11 * layer, 0.26)
            - (0.162 - 0.055 * layer) * _bell(ax, seam + 0.16 * layer, 0.188)
        )
    )
    return x, y, z, near


def _ivory():
    # Retain the original hidden return and contact lip. Draw the ribbing
    # down to a fine tuck where it joins the smoother body of the jersey.
    roll = _collar(False)["positions"].reshape(29, 113, 3)[:9].astype(float)
    a = np.linspace(-np.pi, np.pi, 113)[None, :]
    row = np.r_[0.8, 1.0, 1.22, 1.6, 2.3, np.arange(3, 21), 22.0, 24.0, 27.0, 30.0][:, None]
    x, y, z, near = _trunk(row, a, 0.0)
    pleat = 0.018 * _bell(x, 0.12, 0.31) * np.sin(9 * x + 3.3 * y) + 0.011 * np.sin(6 * x - 2.1 * y)
    z += near * pleat * _smooth((row - 1.0) / 4.0)
    body = _pose(np.stack((x, y, z), axis=-1))
    body[:, -1] = body[:, 0]
    t = np.array([0.09, 0.19, 0.31, 0.43, 0.56, 0.69, 0.81, 0.89, 0.936, 0.97, 1.0])[:, None]
    drape = roll[-1] * (1 - t[..., None]) + body[0] * t[..., None]
    bias = 0.014 * np.sin(2 * a + 0.28) + 0.008 * np.cos(5 * a - 5 * t)
    slack = (bias - 0.026) * np.sin(np.pi * t) + 0.010 * _bell(t, 0.91, 0.046)
    drape[..., 0] += slack * np.sin(a)
    drape[..., 2] += slack * np.cos(a)
    drape[-1] = body[0]
    drape[:, -1] = drape[:, 0]
    band = np.concatenate((roll, drape))
    u = 9 * (a / _TAU + 0.5) + 0.026 * np.sin(5 * a + 3 * band[..., 1])
    tint = 0.942 + 0.018 * np.cos(5 * a - 3 * band[..., 1])
    tint[:5] *= np.array([0.36, 0.54, 0.71, 0.88, 0.967])[:, None]
    tint[-3:] *= np.array([0.985, 0.96, 0.865])[:, None]
    knit, n = _panel("Binding", band, u, _length(band) / 0.356, tint, denim=False, loop=True, strength=0.61)
    u = 14 * (a / _TAU + 0.5) + 0.046 * np.cos(7 * a + 2 * y)
    tint = 0.963 - 0.159 * _smooth((abs(x) - 0.195) / 0.234) - 0.101 * _bell(row, 0.8, 0.42) + 0.62 * pleat
    shirt, m = _panel("Jersey", body, u, _length(body) / 0.248, tint, denim=False, loop=True, strength=0.29)
    seam = _unit(n[-1] + m[0])
    knit["normals"][-113:] = seam
    shirt["normals"][:113] = seam
    return [knit, shirt]


# The two rows close together at 11.7 form the topstitched chest yoke.
_ROW = np.r_[
    0.0,
    0.35,
    0.7,
    1.0,
    1.48,
    2.0,
    2.75,
    3.5,
    4.0,
    5.0,
    6.0,
    7.0,
    8.0,
    9.0,
    10.0,
    10.7,
    11.06,
    11.34,
    11.52,
    11.66,
    11.81,
    12.0,
    12.4,
    12.9,
    np.arange(13.5, 20, 0.5),
    np.arange(20, 31),
]
_BAND = np.array(
    [
        0.0,
        0.007,
        0.014,
        0.024,
        0.032,
        0.045,
        0.071,
        0.104,
        0.145,
        0.186,
        0.218,
        0.241,
        0.252,
        0.266,
        0.278,
        0.291,
        0.303,
        0.316,
    ]
)


def _jacket(side):
    row = _ROW[:, None]
    width = np.interp(row, np.arange(len(_sections())), _sections()[:, 0]) + 0.116
    # The unfastened sides splay a little at the neck. The near side
    # travels across the torso as the shoulder comes forward.
    edge = 0.302 + 0.038 * side + 0.106 * _bell(row, 4.6, 6.2) + 0.026 * np.sin(0.39 * row + 1.44 * side)
    start = np.arcsin(edge / width)
    # Keep the folded placket and its parallel welt at physical width.
    arc = width * (1.012 - 0.053 * _smooth((row - 7) / 5))
    trim = start + _BAND[None, :] / arc
    rest = trim[:, -1:] + (np.pi - trim[:, -1:]) * np.linspace(0, 1, 57)[None, 1:]
    angle = side * np.concatenate((trim, rest), axis=1)
    x, y, z, near = _trunk(row, angle, 1.0)
    s, c = np.sin(angle), np.cos(angle)
    d = (angle * side - start) * arc
    ax = abs(x)
    offset = 0.032 * (1 - _smooth((d - 0.278) / 0.036))
    offset -= 0.012 * _bell(d, 0.271, 0.013) + 0.008 * _bell(d, 0.031, 0.015)
    offset += 0.007 * _bell(d, 0.017, 0.013) - 0.011 * _bell(d, 0.315, 0.022)
    yoke = _smooth((d - 0.275) / 0.071)
    offset += yoke * (0.013 * _bell(row, 11.42, 0.25) - 0.014 * _bell(row, 11.78, 0.17))
    # Long folds radiate from the arm and the comparatively stiff facing.
    draw = 4.58 + 0.56 * x - 0.128 * x * x
    tension = (0.054 * _bell(y, draw, 0.133) - 0.030 * _bell(y, draw - 0.158, 0.092)) * _bell(
        x, 1.04, 0.491
    )
    tuck = 4.75 - 0.38 * (x + 0.8) + 0.13 * (x + 0.8) ** 2
    tension += (0.047 * _bell(y, tuck, 0.154) - 0.027 * _bell(y, tuck + 0.138, 0.102)) * _bell(
        x, -0.984, 0.462
    )
    tension += (
        0.029 * np.sin(11 * ax + 2.33 * y + 0.71 * x) * _bell(ax, 1.435, 0.48) * _bell(y, 4.75, 0.452)
    )
    tension += 0.034 * _bell(d, 0.425, 0.101) * np.sin(6 * y + 2.97 * x)
    tension -= 0.023 * _bell(d, 0.585, 0.086) * np.cos(3.4 * y + 0.7 * x)
    tension += 0.017 * np.sin(9 * x + 2.4 * y) * _bell(y, 4.165, 0.681)
    offset += tension * near
    # Soft edge roll and a sparse ripple caused by topstitch tension.
    rumple = 0.0047 * np.sin(39 * y + 4 * x) + 0.0031 * np.sin(73 * y - 2 * x)
    offset += rumple * (_bell(d, 0.045, 0.044) + _bell(d, 0.263, 0.072))
    offset *= 0.14 + 0.86 * _smooth(row / 1.5)
    z += c * offset
    x += s * offset
    p = _pose(np.stack((x, y, z), axis=-1))
    # The centre back is common to both fronts.
    p[:, -1] = _pose(np.stack((0 * x[:, -1], y[:, -1], z[:, -1]), axis=-1))
    fade = 0.685 + 0.023 * np.sin(11 * x - 2 * y) + 0.039 * np.sin(3 * x + 7 * y)
    fade += 0.107 * _bell(d, 0.017, 0.022) + 0.098 * _bell(d, 0.250, 0.019) - 0.108 * _bell(d, 0.284, 0.012)
    fade += yoke * (0.081 * _bell(row, 11.41, 0.396) - 0.078 * _bell(row, 11.83, 0.217))
    fade += 0.87 * tension - 0.078 * _bell(d, 0.349, 0.044)
    fade += 0.059 * _bell(y, 5.15, 0.203) * _bell(ax, 1.296, 0.562)
    fade -= 0.137 * _smooth((5.49 - row) / 4.5) * _bell(d, 0.28, 0.56)
    u = np.cumsum(np.linalg.norm(np.diff(p, axis=1, prepend=p[:, :1]), axis=-1), axis=1)
    v = _length(p)
    panel, n = _panel("Denim" + ("L" if side < 0 else "R"), p, side * u / 0.338, v / 0.322, fade, side=side)
    return panel, p, n, angle * side


def _sample(surface, r, c):
    # Interpolate on the drawn diagonal, including the edge of the last cell.
    i = np.minimum(np.floor(r).astype(int), len(surface) - 2)
    j = np.minimum(np.floor(c).astype(int), surface.shape[1] - 2)
    x, y = (r - i)[..., None], (c - j)[..., None]
    common = np.minimum(x, y)
    return (
        surface[i, j] * (1 - np.maximum(x, y))
        + surface[i + 1, j] * (x - common)
        + surface[i, j + 1] * (y - common)
        + surface[i + 1, j + 1] * common
    )


def _collar_cut(side, p, n, angle):
    # Walk the outer edge over the actual shoulder triangles, from the
    # front point to the centre back. Leave a few mm under the free edge.
    v = (angle[0] - angle[0, 0]) / (np.pi - angle[0, 0])
    keys = np.array(
        [
            [0.0, 13.81, 0.392, 0.343, 5.614, 0.799],
            [0.084, 11.03, 0.523, 0.456, 5.665, 0.711],
            [0.19, 8.85, 0.762, 0.540, 5.819, 0.526],
            [0.32, 7.03, 1.081, 0.586, 5.903, 0.345],
            [0.49, 5.51, 1.535, 0.583, 5.958, 0.145],
            [0.67, 4.75, 2.096, 0.461, 6.009, -0.137],
            [0.84, 4.32, 2.644, 0.248, 6.031, -0.315],
            [1.0, 4.16, np.pi, 0.0, 6.035, -0.388],
        ]
    )
    row, theta, x, y, z = PchipInterpolator(keys[:, 0], keys[:, 1:])(v).T
    theta += 0.043 * side * _bell(v, 0, 0.171)
    row += 0.163 * side * _bell(v, 0, 0.18)
    x += 0.038 * side * _bell(v, 0, 0.14)
    y -= 0.017 * side * _bell(v, 0, 0.23)
    root = _pose(np.stack((side * x, y, z), axis=-1))
    r = np.interp(row, _ROW, np.arange(len(_ROW)))
    az = np.stack([np.interp(row, _ROW, col) for col in angle.T], axis=1)
    col = np.array([np.interp(t, line, np.arange(len(line))) for t, line in zip(theta, az)])
    tip = _sample(p, r, col)
    outward = _unit(_sample(n, r, col))
    space = 0.036 + 0.013 * np.sin(_TAU * 2.25 * v) + 0.032 * _bell(v, 0, 0.117)
    tip += space[:, None] * outward
    # The small stand under the roll turns inside. Both layers share
    # the same outer fold line, including every vertex at the nape.
    h = np.array([0.0, 0.21, 0.49, 0.74, 0.93, 1.0])[:, None]
    stand = (1 - h[..., None]) * p[0] + h[..., None] * root
    stand[..., 1] += 0.022 * np.sin(np.pi * h) * _bell(v, 0.0, 0.134)
    shadow = 0.491 + 0.127 * np.sin(np.pi * h) + 0.145 * h
    base, _ = _panel(
        "Stand" + ("L" if side < 0 else "R"), stand, side * v[None, :] * 4.63, h, shadow, side=-side
    )
    t = np.array(
        [
            0.0,
            0.021,
            0.053,
            0.101,
            0.171,
            0.264,
            0.363,
            0.46,
            0.573,
            0.686,
            0.783,
            0.847,
            0.894,
            0.923,
            0.951,
            0.973,
            0.989,
            1.0,
        ]
    )[:, None]
    q = (1 - t[..., None]) * root + t[..., None] * tip
    roll = np.sin(np.pi * t)
    lift = 0.091 * roll + 0.052 * np.sin(2 * np.pi * t) * _bell(t, 0.19, 0.34)
    a = side * (0.611 + (np.pi - 0.611) * v)
    q[..., 0] += lift * np.sin(a)
    q[..., 2] += lift * np.cos(a)
    q[..., 1] += roll * (0.075 + 0.022 * np.cos(9 * v))
    q += outward[None, :, :] * (0.004 * np.sin(47 * v)[None, :] * roll)[..., None]
    fade = 0.713 + 0.039 * np.sin(12 * v + 3 * t) + 0.031 * np.cos(23 * v - 5 * t)
    fade += 0.114 * _bell(t, 0.987, 0.021) + 0.098 * _bell(v, 0.007, 0.014) + 0.097 * _bell(t, 0.028, 0.052)
    fade -= 0.078 * _bell(t, 0.932, 0.017) + 0.089 * _bell(v, 0.039, 0.013)
    # Grain runs round the collar, on a slight bias.
    u = np.cumsum(np.linalg.norm(np.diff(q, axis=1, prepend=q[:, :1]), axis=-1), axis=1)
    collar, normal = _panel(
        "Point" + ("L" if side < 0 else "R"),
        q,
        side * (u + 0.05 * t) / 0.338,
        _length(q) / 0.322,
        fade,
        side=side,
    )
    return base, collar, q, normal


def _turn(name, edge, n, side, thickness):
    # Fold the last two millimetres into the underside and carry a shadow
    # along the facing. The frontmost vertices are the actual cut edge.
    distance = np.array([0.0, -0.28, -0.43, -0.42, -0.19, 0.07, 0.19, 0.29])
    depth = np.array([0.0, 0.10, 0.32, 0.64, 0.91, 1.0, 1.021, 1.06])
    shade = np.array([0.827, 0.776, 0.70, 0.629, 0.582, 0.519, 0.461, 0.408])
    n = _unit(gaussian_filter(n, (0.91, 0), mode="nearest"))
    tangent = _unit(gaussian_filter(_unit(np.gradient(edge, axis=0)), (0.79, 0), mode="nearest"))
    across = side * _unit(np.cross(n, tangent))
    if name.startswith("Hem"):
        thickness = thickness * (1 - 0.62 * _bell(np.arange(len(edge)), 17.0, 1.86))[:, None, None]
    points = edge[:, None] + thickness * (
        across[:, None] * distance[None, :, None] - n[:, None] * depth[None, :, None]
    )
    u = np.broadcast_to(np.linspace(0, 0.28, len(depth)), points.shape[:2])
    v = np.broadcast_to(_length(points)[:, :1], points.shape[:2]) / 0.322
    return _panel(name, points, u, v, shade, side=-side, strength=0.31)[0]


def _join(a, b, width, reverse=False):
    # Each mirrored panel keeps its own UV chart but shares one back seam.
    for key in ("positions", "normals", "colors"):
        left = a[key].reshape(-1, width, 3)[:, -1 if reverse else 0]
        right = b[key].reshape(-1, width, 3)[:, 0 if reverse else -1]
        middle = (left.astype(float) + right) * 0.5
        left[:] = right[:] = _unit(middle) if key == "normals" else middle


def _together(name, pieces):
    out = dict(name="Outfit" + name, color="#ffffff", roughness=pieces[0]["roughness"])
    for key in ("positions", "normals", "colors"):
        out[key] = np.concatenate([g[key] for g in pieces])
    offsets = np.cumsum([0] + [len(g["positions"]) for g in pieces])
    out["triangles"] = np.concatenate([p["triangles"] + i for i, p in zip(offsets, pieces)])
    return out


def _stitch(path, normal, rng, tone, step=0.032):
    length = np.cumsum(np.linalg.norm(np.diff(path, axis=0, prepend=path[:1]), axis=1))
    samples = np.arange(0.004, length[-1] - step, step)
    samples += rng.uniform(-0.00082, 0.00082, len(samples))
    at = samples[:, None] + step * np.array([0.0, 0.172, 0.625, 0.817])

    def follow(v):
        return np.stack([np.interp(at, length, q) for q in v.T], axis=-1)

    center = follow(path)
    n = _unit(follow(normal))
    across = _unit(np.cross(n, np.gradient(center, axis=1)))
    radius = rng.uniform(0.00188, 0.00247, len(samples))
    lift = np.array([-0.00225, -0.00014, -0.00014, -0.00225])
    theta = np.array([-1.45, -0.456, 0.456, 1.45])
    direction = np.sin(theta)[:, None] * across[:, :, None, :] + np.cos(theta)[:, None] * n[:, :, None, :]
    p = (
        center[:, :, None, :]
        + lift[None, :, None, None] * n[:, :, None, :]
        + direction * radius[:, None, None, None]
    )
    idx = np.arange(16).reshape(4, 4)[:-1, :-1].ravel()
    faces = np.stack((idx, idx + 4, idx + 5, idx, idx + 5, idx + 1), axis=1).reshape(-1, 3)
    faces = faces + 16 * np.arange(len(samples))[:, None, None]
    light = (
        rng.uniform(0.855, 1.084, len(samples))[:, None, None, None]
        * np.array([0.72, 1.0, 1.0, 0.72])[None, :, None, None]
    )
    color = _rgb(np.broadcast_to(light * tone, p.shape))
    return dict(
        positions=p.reshape(-1, 3).astype("f"),
        normals=direction.reshape(-1, 3).astype("f"),
        colors=color.reshape(-1, 3),
        triangles=faces.reshape(-1, 3),
        roughness=0.779,
    )


def _tailor(p, n, q, m, rng):
    # Parallel runs follow the facing, the sleeve yoke and the turned edge.
    cotton = [156, 118, 75]
    pieces = []
    for col in [4, 12]:
        pieces.append(_stitch(p[1:, col], n[1:, col], rng, cotton))
    for row in [16, 18]:
        pieces.append(_stitch(p[row, 17:38], n[row, 17:38], rng, [116, 108, 93], 0.0335))
    for row, col in [(14, 3), (12, 6)]:
        pieces.append(_stitch(q[row, col:], m[row, col:], rng, cotton))
        pieces.append(_stitch(q[: row + 1, col], m[: row + 1, col], rng, cotton))
    return pieces


def _snap(p, n, row):
    # A shallow pressed-brass dome, recessed channel, rolled rim and shank.
    theta = np.linspace(0.0, _TAU, 29)
    r, h, light = np.array(
        [
            [0.001, 0.029, 0.806],
            [0.018, 0.029, 0.84],
            [0.028, 0.028, 0.853],
            [0.036, 0.027, 0.87],
            [0.042, 0.024, 0.802],
            [0.044, 0.020, 0.49],
            [0.046, 0.020, 0.481],
            [0.049, 0.024, 0.861],
            [0.052, 0.026, 1.12],
            [0.057, 0.025, 1.08],
            [0.062, 0.022, 0.94],
            [0.064, 0.017, 0.82],
            [0.064, 0.008, 0.614],
            [0.061, -0.009, 0.42],
        ]
    ).T
    normal = _unit(n[row, 6:11].sum(axis=0))
    y = _unit(np.cross(normal, p[row, 10] - p[row, 6]))
    x = np.cross(y, normal)
    radial = np.cos(theta)[:, None] * x + np.sin(theta)[:, None] * y
    pts = p[row, 8] + normal * h[:, None, None] + r[:, None, None] * radial
    shade = light[:, None] * (1.0 + 0.038 * np.sin(9 * theta) + 0.061 * np.cos(3 * theta + 0.41))
    colors = shade[..., None] * [149, 112, 72]
    return _grid("Snap", pts, colors=colors, normals=_close(_normals(pts[:, :-1])), rough=0.43)


def _eyelet(p, n, row):
    # Buttonhole sewn into the opposite facing. The oval stitching
    # follows the local curvature of the cloth.
    theta = np.linspace(0.0, _TAU, 41)
    w, h, height, light = np.array(
        [
            [0.011, 0.0006, 0.003, 0.18],
            [0.064, 0.006, 0.003, 0.17],
            [0.068, 0.008, 0.002, 0.19],
            [0.073, 0.011, 0.005, 0.66],
            [0.078, 0.014, 0.006, 0.894],
            [0.081, 0.017, 0.004, 0.777],
            [0.085, 0.021, -0.001, 0.48],
        ]
    ).T
    u = 0.145 + w[:, None] * np.cos(theta)
    v = h[:, None] * np.sin(theta)
    arc = _length(p)[:, 8]
    i = np.interp(arc[row] - v, arc, np.arange(len(arc)))
    j = np.interp(u, _BAND, np.arange(len(_BAND)))
    dirs = _unit(_sample(n, i, j))
    pts = _sample(p, i, j) + dirs * height[:, None, None]
    shade = light[:, None] * (1.0 + 0.13 * np.cos(19 * theta))
    return _grid(
        "Eyelet",
        pts[:, ::-1],
        colors=shade[:, ::-1, None] * [98, 103, 109],
        normals=dirs[:, ::-1],
        rough=0.76,
    )


def jacket(head, neck, skin):
    """Alternative to costume(...). Wrap with the same add_inhale() call."""
    out = [_throat(head, neck, skin), *_ivory()]
    rows = [np.argmin(abs(_ROW - r)) for r in (14.0, 22.0, 28.0)]
    thread, snaps, eyelets = [], [], []
    rng = np.random.default_rng(523)
    for side, suffix in [(-1, "L"), (1, "R")]:
        body, p, n, a = _jacket(side)
        stand, blade, q, m = _collar_cut(side, p, n, a)
        out.extend([body, stand, blade])
        thread.extend(_tailor(p, n, q, m, rng))
        if side == 1:
            snaps.extend(_snap(p, n, r) for r in rows)
        else:
            eyelets.extend(_eyelet(p, n, r) for r in rows)
        facing = _turn("Facing" + suffix, p[:, 0], n[:, 0], side, 0.032)
        path = np.concatenate((q[:, 0], q[-1, 1:]))
        normal = np.concatenate((m[:, 0], m[-1, 1:]))
        hem = _turn("Hem" + suffix, path, normal, side, 0.022)
        out.extend([facing, hem])
    # Two fronts, their stands and turned points meet at the centre back.
    _join(out[3], out[8], 74)
    _join(out[4], out[9], 74, True)
    _join(out[5], out[10], 74)
    # The exposed hem strip runs around the outer corner of each point.
    for key in ("positions", "normals"):
        left, right = out[7][key][-8:], out[12][key][:-9:-1]
        mean = 0.5 * (left + right)
        left[:] = right[:] = _unit(mean) if key == "normals" else mean
    out.extend([_together("Thread", thread), _together("Brass", snaps), _together("Eyelets", eyelets)])
    return out
