"""Continuous bind surface for the two neck meshes. Coordinates are in decimetres."""

from functools import lru_cache
import numpy as np
from scipy.ndimage import gaussian_filter

_AXIS = 0.277
_TAU = 2 * np.pi


def _smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def _bell(t, width):
    return np.exp(-((t / width) ** 2))


def _unit(v):
    return v / np.maximum(1e-12, np.linalg.norm(v, axis=-1, keepdims=True))


def _azimuth(p):
    return np.arctan2(p[..., 0], p[..., 2] - _AXIS)


def _tendon(a, y):
    # The sternal head of the SCM narrows towards the sternum.
    return abs(a) - (0.55 + 1.38 * (y - 5.90) + 0.043 * np.sin(a))


def collar_lip(a):
    # The folded edge sits a little lower at her throat than at her nape.
    return (
        5.887
        - 0.098 * np.cos(a)
        - 0.018 * np.cos(2 * a + 0.63)
        + 0.022 * np.sin(3 * a - 0.62)
        - 0.018 * np.sin(a)
        + 0.015 * np.cos(4 * a - 0.61)
        - 0.009 * np.sin(5 * a + 0.42)
    )


def crew_lip(a, rise, band):
    """Rest height of the crew neck binding. Keep clear of the jaw cut."""
    s = np.sin(a)
    front = np.maximum(0, np.cos(a)) ** 2
    return 5.931 - (0.227 - 0.101 * band) * front + 0.016 * s + rise * (0.069 + 0.061 * s**2)


def _section(a, y):
    # Intersect the same rays through the two meshes with an elliptical
    # throat. The nape inclines forwards and the head counters the turn
    # in the shoulders. Angles stay ordered across the irregular cut.
    s, c = np.sin(a), np.cos(a)
    dx = 0.011 * _bell(y - 5.912, 0.218) - 0.012 * _bell(y - 6.25, 0.173)
    rx = 0.394 + 0.035 * _smooth((5.994 - y) / 0.234) + 0.042 * _smooth((y - 5.987) / 0.34)
    rx += 0.084 * _smooth((5.755 - y) / 0.301)
    front = 0.665 + 0.206 * (y - 5.80) + 0.124 * _smooth((y - 6.02) / 0.334)
    back = -0.158 + 0.22 * (y - 6.05) - 0.015 * _bell(y - 6.125, 0.124)
    rz = 0.5 * (front - back)
    dz = 0.5 * (front + back) - _AXIS
    k = (s / rx) ** 2 + (c / rz) ** 2
    b = s * dx / rx**2 + c * dz / rz**2
    r = (b + np.sqrt(b * b + k * (1 - (dx / rx) ** 2 - (dz / rz) ** 2))) / k

    # Tendon, broader clavicular head and the two shallow hollows beside it.
    t = _tendon(a, y)
    scm = (0.024 + 0.004 * s) * _bell(t, 0.174) + 0.010 * _bell(t - 0.133, 0.249)
    scm -= 0.010 * _bell(t + 0.231, 0.144) + 0.009 * _bell(t - 0.386, 0.202)
    r += scm * _smooth((y - 5.765) / 0.147) * _smooth((6.40 - y) / 0.173)
    r -= 0.013 * _bell(t - 0.391, 0.251) * _bell(y - 5.895, 0.109)
    # Larynx, paired strap muscles and the dip above the sternum.
    mid = a - 0.021 + 0.024 * np.sin(7 * y)
    r += 0.016 * _bell(mid, 0.173) * _bell(y - 6.026, 0.097)
    r += 0.007 * _bell(abs(mid) - 0.156, 0.077) * _bell(y - 5.94, 0.136)
    r -= 0.010 * _bell(mid, 0.143) * _bell(y - 5.851, 0.057)
    # The root flares into the clavicles. Gently compress the soft
    # tissue under the rolled edge, with a little more room on her left.
    d = y - collar_lip(a)
    r += (0.016 - 0.006 * s) * _smooth((0.137 - d) / 0.14) * _smooth((y - 5.56) / 0.18)
    r += 0.003 * _bell(d - 0.033, 0.047) * _bell(abs(a) - 0.74, 0.462)
    r -= 0.0013 * _bell(d + 0.007, 0.027)
    return np.stack((s * r, y, _AXIS + c * r), axis=-1)


def sculpt_neck(points):
    """Keep the lips and eyes unchanged. Finish the blend below the jaw."""
    indices = [i for i, p in points.items() if p[1] < 6.37 and p[2] < 0.97]
    p = np.array([points[i] for i in indices])
    w = _smooth((6.37 - p[:, 1]) / 0.14) * _smooth((0.97 - p[:, 2]) / 0.18)
    fitted = _section(_azimuth(p), p[:, 1])
    return {**points, **dict(zip(indices, p + w[:, None] * (fitted - p)))}


def extension(head, neck):
    """The first ring is the actual unrounded cut. Lower rings approach level."""
    cut = np.array([head[i] for i in neck])
    a = np.unwrap(_azimuth(cut))
    if np.diff(a).mean() < 0:
        cut, a = cut[::-1], a[::-1]
    y = np.array(
        [
            6.056,
            6.033,
            6.009,
            5.984,
            5.957,
            5.928,
            5.899,
            5.870,
            5.841,
            5.811,
            5.781,
            5.746,
            5.708,
            5.660,
            5.598,
            5.481,
        ]
    )[:, None]
    y = y + (cut[:, 1] - 6.056) * _smooth((y - 5.811) / 0.245)
    p = _section(a[None, :], y)
    p[0] = cut
    return np.concatenate((p, p[:, :1]), axis=1)


def _normals(p):
    # Differentiating the bind surface on both sides prevents hard lighting
    # breaks at the two independently triangulated charts.
    a, y = _azimuth(p), p[:, 1]
    h = 1.0e-4
    u = _section(a + h, y) - _section(a - h, y)
    v = _section(a, y + h) - _section(a, y - h)
    return _unit(np.cross(u, v))


def _crease(a):
    return 5.875 + 0.036 * np.sin(1.76 * a + 0.15) - 0.023 * np.cos(2.18 * a) + 0.004 * np.sin(9 * a)


@lru_cache(8)
def _maps(skin, *, crew=None):
    # Same map bytes along the cut. The irregular colour and microrelief
    # track the bind coordinates, including the exposed patch under the jaw.
    h, w = 128, 384
    v, u = np.mgrid[:h, :w].astype(float) + 0.5
    y = 6.74 - 1.30 * v / h
    a = _TAU * (u / w - 0.5)
    rng = np.random.default_rng(14713)

    def noise(width):
        r = gaussian_filter(rng.standard_normal((h, w)), width, mode="wrap")
        return r / r.std()

    grain = noise(0.42)
    mottle = noise(2.27)
    vein = noise(6.91)
    front = _smooth((2.3 - abs(a)) / 0.68)
    t = _tendon(a, y)
    target = _bell(t, 0.156)
    hollow = _bell(t + 0.216, 0.142) + 0.73 * _bell(t - 0.355, 0.164)
    muscle = (0.026 * target - 0.033 * hollow) * _bell(y - 6.005, 0.229)
    band = y - _crease(a) + 0.002 * mottle
    furrow = _bell(band, 0.009) * (_bell(a - 0.33, 0.59) + 0.63 * _bell(a + 0.76, 0.43))
    furrow += 0.62 * _bell(band - 0.087 + 0.016 * np.sin(4 * a), 0.009) * _bell(a + 0.46, 0.49)
    # Collar occlusion follows the rolled edge and softens within a few mm.
    d = y - collar_lip(a)
    if crew is not None:
        # Preserve both maps, including the derivative stencil, above
        # the 46-edge cut. Only the lower chart sees the shorter binding.
        d += _smooth((6.008 - y) / 0.046) * (collar_lip(a) - crew_lip(a, *crew))
    contact = np.exp(-np.maximum(d, 0.0) / 0.039)
    collar = _bell(d - 0.032 - 0.004 * vein, 0.009) * _bell(a - 0.06, 0.947)
    line = furrow + 0.83 * collar
    color = np.asarray(list(bytes.fromhex(skin.lstrip("#"))), float)
    shade = muscle - 0.166 * contact - 0.068 * line + 0.015 * _bell(band + 0.012, 0.009)
    shade -= 0.051 * _bell(y - 5.857, 0.067) * _bell(a, 0.188)
    for _ in range(23):
        x = rng.uniform(-1.36, 1.36)
        z = rng.uniform(5.768, 6.242)
        r = rng.uniform(0.0035, 0.010)
        shade -= rng.uniform(0.056, 0.237) * _bell(a - x, r * 2.32) * _bell(y - z, r)
    variation = (1.94 * grain + 2.25 * mottle + 1.45 * vein)[..., None] * [1.0, 0.88, 0.85]
    variation += (0.083 * vein + 0.080 * mottle + 0.040 * grain)[..., None] * [3.0, -17.0, -18.0]
    variation += shade[..., None] * color + contact[..., None] * [8.0, -2.0, 1.0]
    gain = _smooth((6.39 - y) / 0.21)
    tex = color + gain[..., None] * variation
    relief = 0.132 * grain + 0.147 * noise(1.10) + 0.120 * mottle
    relief -= front * (0.51 * line + 0.24 * contact)
    v, u = np.gradient(relief * gain)
    bump = _unit(np.stack((-u, v, np.ones_like(u)), axis=-1))
    return np.rint(np.clip(tex, 0, 255)).astype(np.uint8), np.rint(127.5 * (bump + 1)).astype(np.uint8)


def skin_part(part, skin):
    """Finish either neck primitive, keeping seam normals and material identical."""
    p = part["positions"]
    w = (_smooth((6.27 - p[:, 1]) / 0.04) * _smooth((0.85 - p[:, 2]) / 0.09))[:, None]
    analytic = _normals(p)
    part["normals"] = _unit(w * analytic + (1 - w) * part["normals"])
    fixed = w[:, 0] == 1
    for k, n in part.get("poseNormals", {}).items():
        part["poses"][k][fixed] = p[fixed]
        part["poseNormals"][k] = _unit(w * analytic + (1 - w) * n)
    a = _azimuth(p)
    if part["name"] == "OutfitNeck":
        a = np.unwrap(a.reshape(16, -1), axis=1).ravel()
    else:
        # The upper mesh already has a UV cut along the nape.
        tri = part["triangles"]
        left = tri[np.mean(p[tri, 0], axis=1) < 0].ravel()
        a[left] = np.where(a[left] > 3.0, a[left] - _TAU, a[left])
    uv = np.column_stack((a / _TAU + 0.5, (6.74 - p[:, 1]) / 1.30))
    tex, bump = _maps(skin)
    part.update(color="#ffffff", uv=uv, texture=tex, normalMap=bump, normalScale=0.294, roughness=0.564)
    return part
