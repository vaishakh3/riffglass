"""Ribbed crew neck for fitted portraits. Lengths in decimetres, +Z forward."""

import numpy as np

from costume import _close, _fabric, _grid, _length, _normals, _smooth, _unit
import throat
from meshfile import smooth


def shoulders(rows, rise, band):
    # The first row is the lower seam of the binding. Set the shoulder
    # slope from the trapezius to the acromion, then join the existing
    # raglan cut above the armholes. Preserve the width of the body.
    rows[:7] = [
        # width, front, back, front height, side, nape, yoke half-width
        [0.760, 0.803, -0.366, 5.520, 5.882, 5.90, 0.429],
        [0.800, 0.813, -0.391, 5.477, 5.860, 5.88, 0.460],
        [0.853, 0.825, -0.416, 5.418, 5.830, 5.85, 0.492],
        [0.924, 0.836, -0.445, 5.353, 5.795, 5.815, 0.527],
        [1.013, 0.843, -0.483, 5.301, 5.753, 5.774, 0.569],
        [1.103, 0.848, -0.522, 5.255, 5.708, 5.730, 0.615],
        [1.177, 0.855, -0.565, 5.216, 5.668, 5.691, 0.660],
    ]
    # Rest of the raised shoulder, blending into the unchanged sternum.
    k = np.arange(7, 20)
    carry = _smooth((20 - k) / 13)
    rows[k, 3] += 0.086 * carry
    rows[k, 4] += 0.354 * carry
    rows[k, 5] += 0.269 * carry
    rows[k, 1] += 0.108 * carry
    lift = rise * _smooth((20 - np.arange(20)) / 13)
    rows[:20, 3:6] += lift[:, None] * [0.086, 0.18, 0.114]
    # Ease the yoke into the raised rib along the shoulder.
    rows[:6, 4:6] += (0.002 + 0.039 * rise) * _smooth(1 - np.arange(6)[:, None] / 6)
    # A narrower binding sits higher on the sternum. Carry its lower
    # join gradually into the chest without altering shoulder slope.
    rows[:7, 3] += band * 0.076 * (1 - 0.7 * rise) * _smooth(1 - np.arange(7) / 7)


def _opening(a, rise, band):
    s, c = np.sin(a), np.cos(a)
    # Narrow the opening over the sides, holding front depth constant.
    tx = 0.573 - (0.049 + 0.040 * rise) * _smooth((0.71 - c) / 0.54)
    return np.stack((tx * s, throat.crew_lip(a, rise, band), 0.262 + 0.511 * c), axis=-1)


def _stitch(a, b):
    """Zipper the 46 donor segments to the finer binding, including its welts."""
    result = []
    i = j = 0
    n, m = len(a) - 1, len(b) - 1
    while i < n or j < m:
        # Triangulate in angular order. Of the two possible next diagonals
        # prefer the one most nearly aligned to the course below it.
        if i < n and (j == m or a[i + 1] - b[j] < b[j + 1] - a[i]):
            result.append((i, j + n + 1, i + 1))
            i += 1
        else:
            result.append((i, j + n + 1, j + n + 2))
            j += 1
    return np.asarray(result, dtype=np.int32)


def _extension(head, neck, skin, rise, band, rim, angle):
    # Use the same seam and tangent at the jaw as the upper neck chart.
    cut = throat.extension(head, neck)[0, :-1]
    a = np.unwrap(throat._azimuth(cut))
    t = np.linspace(0, 0.76, 16)[:, None]
    close = _opening(a, rise, band)
    y = (1 - t) * cut[:, 1] + t * close[:, 1]
    q = throat._section(a, y)
    # Fade the stair steps in the donor cut by blending the per-column
    # parameter with height relative to a smooth anatomical section.
    start = 6.048 + 0.074 * _smooth((0.59 - np.cos(a)) / 0.55)
    flare = 0.62 * t + 0.38 * np.maximum(0, (start - y) / (start - close[:, 1]))
    q += (flare * flare)[..., None] * (close - throat._section(a, close[:, 1]))
    q[0] = cut
    p = _close(q)
    part = _grid("Neck", p)
    part["positions"] = p.reshape(-1, 3)
    part["normals"] = _close(_normals(q)).reshape(-1, 3)
    # Follow the coarse angular chart down to the binding. Move the UV cut
    # only as far as the nearest stitch of the finer row.
    n = part["normals"].reshape(p.shape).copy()
    throat.skin_part(part, skin)
    n[0] = part["normals"][: p.shape[1]]
    # Taper the change of normal from the exact upper cut.
    avg = n[1:, :-1]
    avg[:] = 0.52 * avg + 0.24 * (np.roll(avg, 1, axis=1) + np.roll(avg, -1, axis=1))
    n[1:, -1] = avg[:, 0]
    n = _unit(n[0] + _smooth(t / 0.19)[..., None] * (n - n[0]))
    order = np.argmin(abs(np.angle(np.exp(1j * (angle[:-1] - a[0])))))
    b = np.unwrap(np.roll(angle[:-1], -order))
    b += round((a[0] - b[0]) / (2 * np.pi)) * 2 * np.pi
    a = np.r_[a, a[0] + 2 * np.pi]
    b = np.r_[b, b[0] + 2 * np.pi]
    seam = np.roll(rim[:-1], -order, axis=0)
    seam = np.vstack((seam, seam[0]))
    stitch = _stitch(a, b) + p.size // 3 - len(a)
    part["triangles"] = np.vstack((part["triangles"], stitch))
    part["positions"] = np.vstack((part["positions"], seam))
    # Smooth only the final interval. The exact lip is a material seam.
    slope = smooth(part["positions"], part["triangles"])
    slope[-len(b) - len(a)] = slope[-len(b) - 1]
    slope[-1] = slope[-len(b)]
    part["normals"] = np.vstack((n[:-1].reshape(-1, 3), slope[-len(a) - len(b) :]))
    u = np.r_[np.tile(a, len(p)), b]
    part["uv"] = np.column_stack((u / (2 * np.pi) + 0.5, (6.74 - part["positions"][:, 1]) / 1.30))
    part["texture"], part["normalMap"] = throat._maps(skin, crew=(rise, band))
    return part


def _collar(outer, a, yarn, rise, band):
    # A separate course around the opening, stitched into the skin and
    # sewn onto all four panels and their inlaid welts at the lower seam.
    edge = _opening(a, rise, band)
    # Profile starts below the visible lip and rolls forward over its crown.
    t = np.r_[0.0, 0.002, 0.007, 0.016, 0.027, 0.042, 0.064, np.linspace(0.091, 0.94, 20), 0.98, 1.0][
        :, None
    ]
    s, c = np.sin(a), np.cos(a)
    # Lift the turned edge along the outer normal of the upper chest.
    axis = outer - edge
    ring = np.stack((0.573 * c, np.zeros_like(c), -0.511 * s), axis=-1)
    up = np.cross(axis, ring)
    up /= np.linalg.norm(up, axis=-1, keepdims=True)
    relief = np.r_[
        0.0, 0.005, 0.010, 0.014, 0.017, 0.019, 0.020, 0.019, np.full(18, 0.017), 0.013, 0.005, 0.0
    ][:, None]
    wave = np.sin(t * np.pi)
    relief = relief + wave * (0.0037 * np.sin(5 * a + 1.5 * t) + 0.0018 * np.cos(9 * a - 0.5 * t))
    p = edge + t[..., None] * axis + relief[..., None] * up
    side = _smooth((0.74 - c) / 0.50) * _smooth((c + 1.0) / 0.68)
    # Turn the rib up at the sides, running out in front of the neck.
    stand = side * (0.32 + 0.68 * rise)
    lift = (1 - np.exp(-t * 24)) * (1 - t)
    front = _smooth((c - 0.2) / 0.2)
    back = _smooth((0.2 - c) / 0.55)
    p[:, :, 0] += s * lift * ((0.009 + 0.017 * rise) * front - 0.061 * stand)
    p[:, :, 1] += lift * (0.150 * stand + 0.025 * rise * back)
    p[:, :, 2] -= c * lift * 0.015 * stand
    p[-1] = outer
    p[:, -1] = p[:, 0]
    u = 13 * (a - a[0]) / (2 * np.pi) + 0.018 * np.sin(4 * a + t)
    uv = np.stack((u, _length(p) / 0.374), axis=-1)
    grade = np.full_like(t + a, 0.984)
    grade[:6] *= np.array([0.64, 0.72, 0.80, 0.85, 0.90, 0.96])[:, None]
    grade[-3:] *= np.array([0.98, 0.97, 0.96])[:, None]
    return _fabric("Roll", p, uv, _close(_normals(p[:, :-1])), grade, yarn, rib=True, crew=True)


def pullover(head, neck, skin, yarn, panels, rise, band):
    strips = []
    for i in range(4):
        for piece in (panels[4 + i], panels[i]):
            strips.append(piece["positions"].reshape(37, -1, 3)[0, :-1])
    outer = np.vstack([*strips, strips[0][:1]])
    # Infer course coordinates from the known elliptical yoke section.
    x, _, z = outer.T
    angles = np.unwrap(np.arctan2(x / 0.76, (z - 0.2185) / (0.5845 * (1 + 0.19 * (x / 0.76) ** 2))))
    angles[-1] = angles[0] + 2 * np.pi
    rib = _collar(outer, angles, yarn, rise, band)
    exposed = _extension(head, neck, skin, rise, band, rib["positions"][: len(outer)], angles)
    for panel in (rib, *panels):
        panel["crew"] = True
    return [exposed, rib, *panels]
