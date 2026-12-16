"""Additional structure in the resting face, baked into ordinary glTF textures."""

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

from lid_rings import SEAMS


def _fade(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def _bell(t, w):
    return np.exp(-((t / w) ** 2))


def _pores(rng):
    # A frontal patch in millimetres. Oversample small pits before looking
    # them up at the actual surface points. The larger openings are rarer.
    patch = np.zeros((184 * 8, 144 * 8), dtype=np.float32)
    for count, radius in ((17400, 0.123), (4800, 0.184)):
        dots = np.zeros_like(patch)
        np.add.at(dots.ravel(), rng.integers(dots.size, size=count), rng.uniform(0.45, 1.24, count))
        sigma = 8 * radius
        patch += (2 * np.pi * sigma**2) * gaussian_filter(dots, (1.07 * sigma, sigma / 1.07))
    # A soft shoulder around each opening keeps the mean relief near zero.
    return np.minimum(1.45, patch - gaussian_filter(patch, 2.4))


def _fields(x, y, z, lip, lid, mark, corners, pits, tissue):
    """Coordinates and height in mm, pigment and roughness in byte units."""
    side = np.abs(x)
    front = _fade((z - 93) / 17) * _fade((62 - side) / 13)
    front *= _fade((y - 632) / 12) * _fade((800 - y) / 16)
    front *= (1 - _fade(lid / 0.65)) * (1 - _fade(mark / 0.1))
    cheek = _bell(side - 33, 20) * _bell(y - 705, 14)
    nose = _bell(x, 14) * _bell(y - 705, 14)
    orbital = _bell(side - 30, 19) * _bell(y - 727, 10)

    # Sample distinct bands in a rotated rest-space lattice. Using absolute
    # coordinates keeps them continuous across strip and UV boundaries.
    a = 0.8 * x - 0.6 * (y - 700)
    b = 0.6 * x + 0.8 * (y - 700)
    c = z - 120

    def variation(mm, offset):
        uvw = (a / mm + offset, (0.8 * b + 0.6 * c) / mm, (0.8 * c - 0.6 * b) / mm)
        return 1.83 * map_coordinates(tissue, uvw, order=1, mode="grid-wrap")

    grain, pigment, flush = variation(0.46, 5), variation(1.06, 29), variation(3.27, 47)
    flush *= 0.24 + 0.80 * cheek + 0.57 * nose
    # Allow the chart a little more length towards the temples.
    at = ((y - 620) * 8, (x * (1 + x * x / 25000) + 72) * 8)
    pores = map_coordinates(pits, at, order=1, mode="nearest")
    pores *= (0.49 + 0.52 * cheek + 0.67 * nose) * (1 - 0.79 * orbital) * (1 - lip)

    # Follow the existing vermilion furrows. Break up the dry ridges and
    # taper them on the wet lining. Keep the original seam and lip colour.
    phase = 5.37 * x + 1.22 * np.sin(1.87 * x) + 0.16 * y
    vermilion = _fade(lip * 1.9) * (1 - 0.83 * _fade((lip - 0.91) / 0.09))
    grooves = vermilion * np.maximum(0, np.sin(phase + 0.21 * pigment)) ** 3
    grooves *= np.clip(0.72 + 0.28 * pigment + 0.09 * grain, 0.05, 1.0)

    # The outer canthus moves slightly with the performer's sculpt.
    cx, cy = (np.where(x < 0, left, right) for left, right in corners.T)
    along = side - np.abs(cx)
    arc = y - cy + 0.19 * along + 0.012 * along**2 + 0.07 * pigment
    crease = _fade(along / 2.1) * _bell(along - 3.5, 4.0) * _bell(arc, 0.23)
    crease *= np.clip(0.74 + 0.18 * pigment, 0.12, 1.0)

    height = 0.0035 * grain * (1 - 0.56 * lip) - 0.021 * pores - 0.023 * grooves - 0.025 * crease
    value = 0.81 * pigment + 0.58 * grain - 5.3 * pores - 3.6 * grooves - 3.2 * crease
    roughness = 1.6 * grain + 1.2 * pigment + 6.1 * pores + 4.8 * grooves + 2.2 * crease
    return front, height, value, flush, roughness


def _slopes(x, y, z, height):
    # Express the relief gradient per physical millimetre in an orthogonal
    # tangent frame. UV edges need not be equal in length or perpendicular.
    dv, du = zip(*(np.gradient(p) for p in (x, y, z)))
    along = np.sqrt(sum(d * d for d in du))
    shear = sum(a * b for a, b in zip(du, dv)) / np.maximum(0.06, along)
    length2 = sum(d * d for d in dv)
    across = np.sqrt(np.maximum(0, length2 - shear**2))
    # Fade out on degenerate or stretched samples at UV island boundaries.
    valid = _fade((np.minimum(along, across) - 0.06) / 0.05)
    valid *= _fade((0.62 - np.maximum(along, np.sqrt(length2))) / 0.21)
    v, u = np.gradient(height)
    u /= np.maximum(0.06, along)
    v = (v - shear * u) / np.maximum(0.06, across)
    # glTF image rows increase downwards. The tangent frame's green points up.
    return valid, -u, v


def portrait_maps(base, coordinates, head, seed, normal_scale, *, strip=64):
    """Double the original bake. One row of overlap keeps derivatives continuous."""
    if not isinstance(strip, int) or strip < 1:
        raise ValueError("Use a positive strip height")
    rng = np.random.default_rng([seed, 0xD34])
    pits = _pores(rng)
    tissue = rng.standard_normal((67, 73, 79), dtype=np.float32)
    corners = np.array([head[seam[0][-1]][:2] for seam in SEAMS], dtype=np.float32) * 100
    height, width = (2 * n for n in base[0].shape[:2])

    def enlarge(image, mode):
        return np.array(Image.fromarray(image).resize((width, height), mode))

    color, surface, normal = (enlarge(image, Image.Resampling.BICUBIC) for image in base)
    planes = [enlarge(plane, Image.Resampling.BILINEAR) for plane in coordinates]
    for dim in planes[:3]:
        dim *= 100  # head coordinates are in decimetres
    for start in range(0, height, strip):
        end = min(start + strip, height)
        top = max(0, start - 1)
        rows = slice(top, end + 1)
        core = slice(start - top, end - top)
        rest = [plane[rows] for plane in planes]
        mask, bump, value, flush, rough = _fields(*rest, corners, pits, tissue)
        valid, du, dv = _slopes(*rest[:3], bump)
        weight = mask * valid
        rgb = color[rows].astype(np.float32)
        for i, redness in enumerate((0.76, -1.56, -1.18)):
            rgb[..., i] += weight * (value * (0.4 + 0.004 * rgb[..., i]) + redness * flush)
        color[start:end] = np.rint(np.clip(rgb[core], 0, 255))
        gloss = surface[rows, :, 1] + weight * rough
        # Retain the original 0.286 to 0.71 roughness range after resampling.
        surface[start:end, :, 1] = np.rint(np.clip(gloss[core], 73, 181))

        # Add slopes to the saved directions, then encode unit normals.
        n = normal[rows].astype(np.float32) - 127.5
        n /= np.maximum(1, n[:, :, 2:])
        n[:, :, 0] += weight * du / normal_scale
        n[:, :, 1] += weight * dv / normal_scale
        n /= np.linalg.norm(n, axis=2, keepdims=True)
        normal[start:end] = np.rint(127.5 * (1 + n[core]))
    return color, surface, normal
