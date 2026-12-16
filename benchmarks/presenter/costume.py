"""Mira's folded, rib-knit turtleneck. Units are decimetres, +Z faces camera."""

from functools import lru_cache
import numpy as np
from cast import YARNS
from throat import extension, skin_part, collar_lip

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
def _knit(rib, yarn, *, crew=False):
    """Periodic fine merino. Model stitch height separately from dyed yarn."""
    n = 320
    y, x = (np.mgrid[:n, :n].astype(np.float32) + 0.5) / n
    rng = np.random.default_rng(1041 + int(rib))
    fine = rng.standard_normal((n, n)).astype(np.float32)
    # A strand takes up dye along its length. Neighbours share some
    # fibres, and a few yarns have a slightly different thickness.
    slub = fine.copy()
    for k in (1, 2, 4, 7):
        slub = 0.50 * slub + 0.25 * (np.roll(slub, k, 0) + np.roll(slub, -k, 0))
    for k in (1, 2):
        slub = 0.50 * slub + 0.25 * (np.roll(slub, k, 1) + np.roll(slub, -k, 1))
    slub = (slub - slub.mean()) / slub.std()
    # Two needles per subtle raised rib, with slubs and tiny purls.
    u = 16 * x + 0.022 * np.sin(_tau * (x + 2 * y)) + 0.021 * np.sin(_tau * (7 * x - 3 * y))
    v = 23 * y + 0.081 * np.sin(_tau * (4 * x - 2 * y)) + 0.046 * np.cos(_tau * (9 * x + 5 * y))
    u += 0.056 * np.sin(_tau * (3 * x + y)) + 0.018 * np.sin(_tau * (13 * x + 2 * y))
    v += 0.055 * np.sin(_tau * (6 * x + 4 * y))
    if yarn == "slate":
        # Fewer courses and wales give the heavier marl a larger loop.
        # Both changes are integral so the tile remains periodic.
        u -= (4 if rib else 2) * x
        v -= 4 * y
    wale = 0.5 + 0.5 * np.cos(_tau * (u + 0.021 * np.sin(_tau * v)))
    needle = ((2 * u + 0.5) % 1) - 0.5
    phase = v - 1.24 * np.sqrt(needle**2 + 0.002)
    twist = 0.5 + 0.5 * np.cos(_tau * phase)
    loop = (0.5 + 0.5 * np.cos(_tau * needle)) ** 0.7
    # Adjacent yarns sit at slightly different heights and take up dye
    # unevenly. Keep the color contrast small enough for distant portraits.
    # Warp the loops slowly across the course, leaving a fine V at every stitch.
    ridge = _bell(abs(needle), 0.212 + 0.09 * np.sin(_tau * phase), 0.115)
    loft = (0.39 if rib else 0.16) * (wale - 0.5) + (0.53 + 0.47 * wale) * (
        loop * 0.26 + twist * 0.42 + ridge * 0.15
    )
    loft += 0.058 * np.sin(_tau * (phase * 3 + needle)) + 0.049 * fine + 0.055 * slub
    marl = 0.015 * np.cos(_tau * (x - 2 * y)) + 0.012 * np.cos(_tau * (6 * x + 3 * y))
    marl += 0.009 * np.sin(_tau * (13 * x - 7 * y)) + 0.012 * np.sin(_tau * (11 * x + y))
    if yarn == "slate":
        dye = np.array([53.0, 75.0, 87.0]) if rib else np.array([51.0, 73.0, 85.0])
        nap = [102.0, 120.0, 131.0]
        marl += 0.048 * slub + 0.024 * fine + 0.033 * (loop - 0.5)
    elif yarn == "forest":
        dye = np.array([25.0, 39.0, 31.0]) if rib else np.array([24.0, 38.0, 30.0])
        nap = [55.0, 66.0, 58.0]
    elif yarn == "mulberry":
        dye = np.array([119.0, 58.0, 69.0]) if rib else np.array([116.0, 56.0, 67.0])
        nap = [107.0, 64.0, 74.0]
    else:
        dye = np.array([20.0, 77.0, 83.0]) if rib else np.array([19.0, 75.0, 81.0])
        nap = [31.0, 76.0, 79.0]
    sheen = (loft - 0.30) * 0.171 + 0.016 * fine + 0.031 * slub + marl
    shade = (0.063 if rib else 0.036) * ((1.0 - wale) ** 2 - 0.375)
    if crew:
        # Model alternating legs and the recessed return of each loop.
        # Use the same phase as the relief so these shadows track the yarn.
        crossed = (loop - loop.mean()) * (0.65 + 0.35 * twist)
        under = (twist - 0.5) * (1.02 - 0.52 * loop)
        crossing = 0.23 * crossed + 0.18 * under + 0.047 * slub + 0.022 * fine
        if yarn == "slate":
            sheen = 0.82 * sheen + 0.56 * crossing
        elif yarn != "teal":
            sheen += crossing
        loft += 0.49 * crossing
        if yarn == "mulberry":
            dye = [76.0, 41.0, 48.0] if rib else [88.0, 48.0, 55.0]
            nap = [116.0, 85.0, 95.0]
        elif yarn == "forest":
            dye = [21.0, 35.0, 29.0] if rib else [21.0, 35.0, 28.0]
            nap = [52.0, 77.0, 67.0]
    color = _rgb(dye + (sheen - shade)[..., None] * nap)
    return color, _normal_tex(loft, 1.19 if rib else 0.97, 1.11)


@lru_cache(None)
def _stitch(yarn, *, crew=False):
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
    dye, shine = {
        "slate": ([51, 73, 85], [37, 45, 48]),
        "forest": ([24, 38, 30], [26, 34, 29]),
        "mulberry": ([116, 56, 67], [34, 23, 26]),
        "teal": ([19, 75, 81], [18, 25, 25]),
    }[yarn]
    if crew and yarn == "mulberry":
        dye = [88, 48, 55]
    if crew and yarn == "forest":
        dye = [21, 35, 28]
    return _rgb(np.array(dye) + h[..., None] * shine), _normal_tex(h, 1.9, 0.70)


def _fabric(name, p, uv, n, grade, yarn, *, rib=False, seam=False, crew=False):
    tex, bump = _stitch(yarn, crew=crew) if seam else _knit(rib, yarn, crew=crew)
    if crew and rib and yarn == "slate":
        # Keep the slate marl. Packed ribs gather more light-blocking nap.
        grade = 0.774 * grade
    tint = np.clip(grade, 0, 1)[..., None] * np.ones(3) * 255.0
    mesh = _grid(name, p, uv=uv, texture=tex, normals=n, colors=tint, rough=0.875 if rib else 0.89)
    mesh.update(normalMap=bump, normalScale=0.68 if rib else (0.44 if seam else 0.57))
    return mesh


def _throat(head, neck, skin):
    p = extension(head, neck)
    mesh = _grid("Neck", p)
    mesh["positions"] = p.reshape(-1, 3)
    mesh["normals"] = _close(_normals(p[:, :-1])).reshape(-1, 3)
    return skin_part(mesh, skin)


def _pose(p):
    x, y, z = np.moveaxis(p, -1, 0)
    # A turned chest and unequal shoulder heights, with the head still
    # facing forward. The cloth rotates as a unit at the shoulder joins.
    release = _smooth((5.915 - y) / 0.88)
    # The shoulder on the viewer's right comes forward. Keep the fold
    # against the throat still, with the turn passing through the lower
    # roll and the clavicles. A small lateral shift carries the rib cage.
    wing = _smooth((np.hypot(x, z - 0.19) - 0.70) / 0.69)
    turn = wing + (1 - wing) * _smooth((5.56 - y) / 0.72)
    yaw = -0.127 * release - 0.152 * turn
    lean = -0.069 * _smooth((5.43 - y) / 1.54)
    reach = 0.025 * release + 0.040 * _smooth((5.36 - y) / 1.2)
    reach += 0.029 * turn * _smooth((x - 0.48) / 0.83)
    roll = 0.074 * release - 0.012 * turn
    return np.stack(
        (
            x * np.cos(yaw) + (z - 0.19) * np.sin(yaw) + 0.012 * (5.9 - y) + lean,
            y - roll * x - 0.020 * release * np.sin(2.4 * x + 0.4),
            0.19 + (z - 0.19) * np.cos(yaw) - x * np.sin(yaw) + reach,
        ),
        axis=-1,
    )


def _collar(yarn):
    # Double layer around the folded edge, a soft bias fold and an
    # underturned lower hem. Radius offsets are in decimetres.
    profile = np.array(
        [
            [0.25, -0.127],
            [0.123, -0.079],
            [0.050, -0.049],
            [0.016, -0.031],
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
    # Compression from the raised shoulder folds one side more than the other.
    bias = t + 0.13 * np.sin(th + 0.24)
    pleat += (0.020 * _bell(bias, 0.31, 0.111) - 0.011 * _bell(bias, 0.448, 0.094)) * _bell(th, -0.86, 0.49)
    pleat += (0.011 * _bell(bias, 0.67, 0.132) - 0.008 * _bell(bias, 0.545, 0.084)) * _bell(th, 0.84, 0.52)
    ripple = (
        0.011 * np.sin(3 * th + 2 * t) + 0.007 * np.cos(5 * th - 4 * t) + 0.004 * np.sin(8 * th + 5 * t)
    )
    bulge = pleat + profile[:, 1:2] + ripple + (0.052 - 0.031 * s * s) * t**2
    ease = t**1.95 * (1 + 0.84 * t * (1.0 - t))
    x = (0.523 * (1 - ease) + w * ease + bulge) * s + 0.008 * (1.0 - t)
    y = (
        collar_lip(th) * (1 - t)
        + (base_y + 0.012 - 0.018 * s * s) * t
        + 0.013 * np.sin(3 * th - 1.35 * t) * np.sin(np.pi * t)
    )
    z = (0.224 + 0.514 * c) * (1 - ease) + base_z * ease + bulge * c
    # The upper turn hugs the sides more closely than the lower folded hem.
    snug = 1.0 - _smooth(t / 0.44)
    x -= (0.051 - 0.009 * s) * s**3 * snug
    z -= 0.019 * c**3 * snug
    p = _pose(np.stack((x, y, z), axis=-1))
    p[:, -1] = p[:, 0]
    u = 7 * (a / _tau + 0.5) + 0.066 * np.sin(th * 2 + 0.73 * t) + 0.036 * np.sin(3 * th - 2.15 * t)
    u += 0.032 * np.sin(1.8 * th + 0.5) * np.sin(_tau * t) * np.cos(a / 2) ** 2
    uv = np.stack((u, _length(p) / 0.374), axis=2)
    n = _close(_normals(p[:, :-1]))
    # Subtle self-occlusion in furrows, stronger inside the collar.
    shade = 0.993 - 0.046 * _bell(wave, 0.64, 0.094) - 0.040 * _bell(t, 0.31, 0.12)
    shade -= 0.11 * _smooth((t - 0.930) / 0.078)
    shade[:4] *= np.array([0.43, 0.56, 0.77, 0.93])[:, None]
    shade[-2:] *= np.array([0.82, 0.66])[:, None]
    return _fabric("Roll", p, uv, n, shade, yarn, rib=True)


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


def _body(yarn, *, crew=False, rise=0.0, band=0.0):
    # Add contour samples around the clavicles and upper sleeve folds.
    sections = _sections()
    if crew:
        from crew import shoulders

        shoulders(sections, rise, band)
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
    # The near sleeve pushes an oblique ridge in towards the sternum.
    # Its tucked edge fades sooner than the adjacent, looser fabric.
    draw = 4.651 + 0.56 * x - 0.163 * x * x
    fold += 0.044 * _bell(y, draw, 0.109) * _bell(x, 0.722, 0.58)
    fold -= 0.025 * _bell(y, draw - 0.119, 0.077) * _bell(x, 0.866, 0.412)
    gather = 4.718 + 0.61 * (x - 1.06)
    fold += (0.031 * _bell(y, gather, 0.099) - 0.021 * _bell(y, gather + 0.12, 0.071)) * _bell(
        x, 1.268, 0.368
    )
    # The opposite seam pulls down in a wider, shallower arc.
    slack = 4.926 - 0.404 * (x + 0.75) + 0.143 * (x + 0.75) ** 2
    fold += 0.034 * _bell(y, slack, 0.126) * _bell(x, -0.630, 0.417)
    fold -= 0.019 * _bell(y, slack + 0.122, 0.089) * _bell(x, -0.646, 0.314)
    fold += (
        0.018 * np.sin(13.8 * ax + 2.26 * y + 0.46 * x) * _bell(ax, 1.413, 0.437) * _bell(y, 4.91, 0.314)
    )
    fold += 0.007 * np.sin(7 * x - 4 * y) * _bell(y, 4.461, 0.51)
    z += fold * frontness
    p = _pose(np.stack((x, y, z), axis=-1))
    if crew:
        # Relax the upper torso near the opening, preserving the arm pose.
        q = np.stack((x, y, z), axis=-1)
        p = q + _smooth((5.59 - y) / 1.05)[..., None] * (p - q)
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
    if crew:
        grade -= 0.114 * np.exp(-row[:, None] / 0.65)
    else:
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
                yarn,
                seam=True,
                crew=crew,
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
        panels.append(_fabric(name, pos, uv, nf[:, b : cursor + 1], grade[:, inds], yarn, crew=crew))
    return panels + welt


def costume(head, neck, skin, *, mulberry=False, forest=False, yarn=None, crew=False, rise=0.0, band=0.0):
    """Return a fitted neck and full merino sweater. Units are decimetres."""
    if type(forest) is not bool or (forest and mulberry):
        raise ValueError("Use forest=True for a forest sweater without mulberry")
    if yarn is None:
        yarn = "forest" if forest else ("mulberry" if mulberry else "teal")
    elif yarn not in YARNS or forest or mulberry:
        raise ValueError("Choose one sweater yarn without legacy dye flags")
    if type(crew) is not bool:
        raise ValueError("Expected a boolean for crew")
    for key, v in (("rise", rise), ("band", band)):
        if type(v) not in (int, float) or not 0 <= v <= 1 or (v and not crew):
            raise ValueError(f"Expected {key} between 0 and 1 on a crew neck")
    if crew:
        from crew import pullover

        return pullover(head, neck, skin, yarn, _body(yarn, crew=True, rise=rise, band=band), rise, band)
    return [_throat(head, neck, skin), _collar(yarn), *_body(yarn)]
