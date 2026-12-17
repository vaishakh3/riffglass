"""Finite-window irradiance on the recessed iris, in native head axes (metres).

Compare two flux maps from the same emitted rays. The first uses Cycles'
straight transparent shadow path. The other uses the moving cornea and
Snell's law. Apply their ratio to the stroma only. Traced camera refraction,
reflections, the pupil and opaque limbus stay on their existing paths.
"""

from functools import lru_cache

import numpy as np

from tearfilm_soft import _ease, _unit, aperture


_IOR = 1.336
_CELL = 0.00050  # metres in the iris plane
_SIZE = 33


@lru_cache(maxsize=8)
def _aperture(*, portrait=False, iris_scale=1.0):
    # Four samples on each original globe cell. Follow its two triangles,
    # including the original UV aperture profile from tearfilm_soft.shade.
    v, u = np.mgrid[0.25:20:0.5, 0.25:48:0.5]
    r = np.hypot((u - 24) * 32.4 / 48, (v - 10) * 19 / 20) / (6.1 * iris_scale)
    inner, outer = aperture(portrait)
    mask = _ease((outer - r) / (outer - inner))
    v, u = v[mask > 0], u[mask > 0]
    i, j = u.astype(int), v.astype(int)
    a, b = u - i, v - j
    s = np.maximum(0.0, a + b - 1.0)
    weights = np.stack((1.0 - a - b + s, a - s, b - s, s), 1)
    ids = (49 * j + i)[:, None] + [0, 1, 49, 50]
    # Interpolate the smooth optical normals bilinearly across each cell.
    smooth = np.stack(((1 - a) * (1 - b), a * (1 - b), (1 - a) * b, a * b), 1)
    return ids, weights, smooth, 0.25 * mask[mask > 0]


def _surface(grid, normals, *, portrait=False, iris_scale=1.0):
    ids, barycentric, smooth, coverage = _aperture(portrait=portrait, iris_scale=iris_scale)

    def sample(field, weights):
        return (weights[:, :, None] * field.reshape(-1, 3)[ids]).sum(1)

    # The fitted patch is separable in x and y, including during a glance.
    dx, dy = (grid.reshape(-1, 3)[ids[:, 3]] - grid.reshape(-1, 3)[ids[:, 0]])[:, :2].T
    n = _unit(sample(normals, smooth))
    area = coverage * dx * dy / np.maximum(0.1, n[:, 2])
    return sample(grid, barycentric), n, area


def windows(scene, apex, rotation, shift):
    """Use diffuse lights, before the reflection-only eye card is enlarged."""
    rays, weights = [], []
    # Stratified area quadrature, in the light's own local plane.
    x, y = np.mgrid[-1:2, -1:2] / 3.0
    for obj in scene.objects:
        if obj.type != "LIGHT" or obj.hide_render or not obj.visible_diffuse:
            continue
        light = obj.data
        if light.type != "AREA" or light.shape != "RECTANGLE":
            continue
        power = light.energy * light.diffuse_factor * np.dot(light.color, [0.2126, 0.7152, 0.0722])
        if power <= 0:
            continue
        matrix = np.asarray(obj.matrix_world, float)
        # Blender to native, then into moving head axes.
        m = matrix[[0, 2, 1]] * np.array([[1.0], [1.0], [-1.0]])
        center = (m[:, 3] - shift) @ rotation - apex
        u, v, normal = m[:, :3].T @ rotation
        d = center + (x.ravel() * light.size)[:, None] * u + (y.ravel() * light.size_y)[:, None] * v
        toward = _unit(d)
        # Radiance * projected solid angle. Common 1/pi cancels in the ratio.
        w = power * (toward @ normal) / (len(d) * np.maximum((d * d).sum(1), 1e-10))
        # Fade behind the head so a sample entering the aperture cannot pop.
        w *= _ease((toward[:, 2] - 0.05) / 0.10)
        valid = w > 0
        rays.extend(toward[valid])
        weights.extend(w[valid])
    return np.asarray(rays).reshape(-1, 3), np.asarray(weights)


def _visibility(points, lids, toward):
    """Project the moving upper and lower margins onto incoming rays."""
    slope = toward[:, :2] / toward[:, 2:]
    visible = np.ones((len(points), len(toward)))
    for sign, edge in zip((1, -1), lids):
        edge = edge[edge[:, 0].argsort()]
        dz = np.interp(points[:, 0], edge[:, 0], edge[:, 2]) - points[:, 2]
        t = np.maximum(dz[:, None], 0.0)
        x = points[:, 0:1] + t * slope[:, 0]
        y = points[:, 1:2] + t * slope[:, 1]
        gap = sign * (np.interp(x, edge[:, 0], edge[:, 1]) - y)
        visible *= _ease((gap + 0.00016) / 0.00068)
    return visible


def _snell(toward, normal, cosine):
    """Refract air into aqueous humour. Return reverse directions and unpolarized transmission."""
    q = np.sqrt(1.0 - (1.0 - cosine**2) / _IOR**2)
    bent = toward / _IOR + (q - cosine / _IOR)[..., None] * normal
    s = (cosine - _IOR * q) / (cosine + _IOR * q)
    p = (_IOR * cosine - q) / (_IOR * cosine + q)
    return bent, 1.0 - 0.5 * (s * s + p * p)


def _stencil(xy):
    uv = xy / _CELL + (_SIZE - 1) / 2
    ij = np.floor(uv).astype(int)
    x, y = (uv - ij).T
    base = ij[:, 0] + _SIZE * ij[:, 1]
    ids = base[:, None] + [0, 1, _SIZE, _SIZE + 1]
    weights = np.stack(((1 - x) * (1 - y), x * (1 - y), (1 - x) * y, x * y), 1)
    return ids, weights


def _flux(points, directions, energy):
    """Deposit incident energy on the 2.81 mm stroma plane in iris axes."""
    valid = (directions[..., 2] > 0.05) & (energy > 0)
    distance = (points[:, 2:3] + 0.00281) / np.maximum(directions[..., 2], 0.05)
    hit = points[:, None, :2] - directions[..., :2] * distance[..., None]
    valid &= (np.abs(hit) < (_SIZE - 1.01) / 2 * _CELL).all(-1)
    ids, weights = _stencil(hit[valid])
    flux = np.bincount(ids.ravel(), (weights * energy[valid, None]).ravel(), minlength=_SIZE**2)
    # One-cell RMS spread integrates the sampling footprint in physical
    # space. The grid covers the iris plus a 2.3 mm guard band on all sides.
    field = flux.reshape(_SIZE, _SIZE)
    kernel = np.array([1, 4, 6, 4, 1]) / 16.0
    for _ in range(2):
        padded = np.pad(field.T, ((0, 0), (2, 2)))
        field = np.lib.stride_tricks.sliding_window_view(padded, 5, axis=1) @ kernel
    return field.ravel() / _CELL**2


def gain(iris, grid, normals, pivot, lids, rays, weights, *, portrait=False, iris_scale=1.0):
    """Bound the ratio in deep shade, where a multiplicative correction is uncertain."""
    apex = grid[10, 24]
    front = _unit(apex - pivot)
    right = _unit(np.cross([0, 1, 0], front))
    basis = np.stack((right, np.cross(front, right), front)).T
    incoming = rays @ basis
    weights = weights * _ease((incoming[:, 2] - 0.05) / 0.10)
    direct = np.maximum(incoming[:, 2], 0.0) @ weights
    if direct <= 0:
        return np.ones(len(iris))
    points, normal, area = _surface(grid, normals, portrait=portrait, iris_scale=iris_scale)
    cosine = np.maximum(normal @ rays.T, 0.0)
    beam = _visibility(points, lids, rays) * cosine * area[:, None] * weights
    bent, transmitted = _snell(incoming, (normal @ basis)[:, None], cosine)
    local = (points - apex) @ basis
    straight = _flux(local, incoming[None], 0.964 * beam)
    focused = _flux(local, bent, transmitted * beam)
    xy = ((iris - apex) @ basis)[:, :2]
    ids, w = _stencil(xy)
    # Leave headroom for indirect room light and for occluders outside the
    # measured aperture. Deep black cannot be reconstructed by a ratio.
    a, b = ((field[ids] * w).sum(1) for field in (straight, focused))
    ratio = (b - a) / (a + 0.28 * direct)
    ratio *= _ease(direct / max(0.16 * weights.sum(), 1e-12))
    radius = np.linalg.norm(xy, axis=1)
    mask = _ease((radius - 0.00193) / 0.00051) * _ease((0.00566 * iris_scale - radius) / 0.00094)
    return 1.0 + np.clip(ratio, -0.50, 0.85) * mask
