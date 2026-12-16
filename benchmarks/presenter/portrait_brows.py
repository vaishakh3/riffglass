"""Fit tapered brow fibres to two annotated arches on a registered portrait."""

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

from brows import COUNT, U, strands, topology
from complexion import norms
from head import SOURCE
from meshfile import unit


def _sample(field, xy):
    return map_coordinates(field, xy[..., ::-1].transpose(2, 0, 1), order=1, mode="nearest")


def _chart(image, outline, side):
    """Local coordinates run from the nose towards each temple."""
    points = np.asarray(outline, dtype=float)
    if points.ndim != 2 or points.shape[1] != 2 or len(points) < 5:
        raise ValueError("Expected a visible, traced brow")
    x, y = points.T
    span = np.ptp(x)
    if span < 16 or not np.isfinite(points).all():
        raise ValueError("Expected a visible, traced brow")
    if (points < 0).any() or (points >= image.shape[1::-1]).any():
        raise ValueError("Brow outline extends outside the portrait")
    origin = np.array([side * (side * x).min(), 0.5 * (y.min() + y.max())])
    step = span / 200 * np.array([side, 1])
    ring = (points - origin) / step
    if np.max(abs(ring[:, 1])) > 70:
        raise ValueError("Expected a near-frontal brow")
    origin -= [step[0] * 16, step[1] * 85]
    ring += [16, 85]
    v, u = np.mgrid[:171, :233]
    pix = origin + np.stack((u, v), axis=2) * step
    rgb = np.stack([_sample(image[..., k], pix) for k in range(3)], axis=2).astype(float)
    # Intersect each column with the closed annotation. A manual trace can
    # have vertical segments or more than two intersections at the head.
    inside = np.zeros_like(u, bool)
    for (x0, y0), (x1, y1) in zip(ring, np.roll(ring, -1, axis=0)):
        if x0 != x1:
            inside ^= ((u >= x0) != (u >= x1)) & (v < y0 + (u - x0) * ((y1 - y0) / (x1 - x0)))
    if inside.sum() < 800:
        raise ValueError("Expected a filled brow region")
    lum = rgb @ [0.40, 0.45, 0.15]
    # Estimate skin brightness from the rim of the traced region, keeping
    # the different shading gradients at the bridge and outer canthi.
    surround = (~inside) * gaussian_filter(inside.astype(float), 7)

    def blur(a):
        return gaussian_filter(a, (10, 14))

    skin = blur(lum * surround) / np.maximum(blur(surround), 1e-8)
    base = np.percentile(lum[inside], 1)
    density = np.clip((skin - lum) / np.maximum(skin - base, 18), 0, 0.9)
    mass = -np.log1p(-density) * inside
    if mass.sum() < 0.12 * inside.sum():
        raise ValueError("No dark hairs in the traced region")
    # A structure tensor of the high-frequency detail recovers local
    # orientations even where the upper and lower growth patterns differ.
    blade = gaussian_filter(lum, 0.55) - gaussian_filter(lum, 2.8)
    gy, gx = np.gradient(blade)
    xx, xy, yy = (gaussian_filter(a, 2.7) for a in (gx * gx, gx * gy, gy * gy))
    direction = np.stack([yy - xx, -2 * xy], axis=2)
    return origin, step, rgb, mass, direction


def _guide(image, outline, side, rng):
    origin, step, rgb, mass, direction = _chart(image, outline, side)
    # Sample the middle of each shaft. Inverse CDFs place more hairs at
    # dark strokes without forcing all of them to grow from a lower edge.
    cumulative = mass.cumsum(axis=0)
    total = cumulative[-1].cumsum()
    phase = (np.arange(COUNT) + rng.random(COUNT)) / COUNT
    i = np.searchsorted(total, total[-1] * phase, side="right")
    rows = (np.arange(COUNT) * 0.61803398875 + rng.random()) % 1
    j = (cumulative[:, i] <= (rows * cumulative[-1, i])).sum(axis=0)
    center = np.column_stack((i, j)) + rng.uniform(-0.5, 0.5, (COUNT, 2))
    t = (center[:, 0] - 16) / 200

    def angle(p):
        a, b = (_sample(direction[:, :, k], p) for k in (0, 1))
        return 0.5 * np.arctan2(b, a)

    def axis(a):
        return np.stack([np.cos(a), np.sin(a)], axis=-1)

    def noise():
        return rng.standard_normal((COUNT, 1))

    heading = angle(center[:, None]) + 0.060 * noise()
    heading = np.clip(heading, -1.42, 1.23)
    # Near the bridge, the upright fan requires shorter shafts. Preserve
    # a few strays along the top edge and taper the sparse outer ends.
    length = np.clip(26 + 4.1 * noise(), 17, 35)
    length *= (1 - 0.32 * np.exp(-((t / 0.12) ** 2)) - 0.29 * t**5)[:, None]
    p = center[:, None] + axis(heading) * length[..., None] * np.array([[-0.27], [0.27]])
    angle1, angle2 = angle(p).T
    # Average the two neighbouring tangents and turn at half rate along
    # the chord. Reject flips between opposite directions of the same line.
    heading += 0.47 * np.clip(0.5 * (angle1 + angle2)[:, None] - heading, -0.3, 0.3)
    curve = 0.59 * np.clip(angle2 - angle1, -0.5, 0.5)[:, None] + 0.065 * noise()
    # Place the curve's thick portion at the sampled stroke. Use the
    # same six stations and square cross-sections as the native groom.
    u = U - 0.44
    path = center[:, None] + (length * u)[..., None] * axis(heading + u * curve)
    points = origin + path * step
    height = rng.uniform(0.26, 0.56, (COUNT, 1))
    tip = rng.uniform(0.22, 0.52, (COUNT, 1))
    rise = 0.135 - 0.24 * np.exp(-25 * U) + height * np.sin(np.pi * U) + (tip - 0.135) * U
    tail = np.clip((t[:, None] - 0.64) / 0.36, 0, 1)
    diameter = np.clip(0.121 + 0.019 * noise() - 0.018 * tail, 0.064, 0.151)
    radius = 0.005 * diameter * [0.7, 0.97, 1, 0.85, 0.51]
    tone = np.percentile(rgb[mass > 0], 5, axis=0)
    rgb = np.clip(tone + noise() * [10, 7, 5] + tail * [6, 4, 2], 5, 184)
    gradient = np.array([0.78, 0.86, 0.94, 1, 1.13, 1.32])
    rgb = rgb[:, None] * gradient[None, :, None]
    colors = np.repeat(rgb, [4, 4, 4, 4, 4, 1], axis=1).reshape(-1, 3)
    return points, rise * 0.01, radius, np.rint(colors).astype(np.uint8), mass.sum() * step[1] ** 2


def _project(rest, cam):
    c = (rest * 100 - [0, 727, 130]) @ cam["R"].T + cam["t"]
    depth = -c[..., 2]
    if not np.all(depth > 0):
        raise ValueError("Portrait crosses the camera plane")
    xy = cam["principal"] + c[..., :2] * [cam["f"], -cam["f"]] / depth[..., None]
    return xy, depth


def _bind(rest, quads, cam, points):
    """Intersect image rays with the front-facing skin and recover 3D weights."""
    xy, depth = _project(rest, cam)
    tri = quads[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
    p = xy[tri]
    flat = points.reshape(-1, 2)
    keep = (p.max(axis=1) >= flat.min(axis=0)).all(1) & (p.min(axis=1) <= flat.max(axis=0)).all(1)
    a, b, c = p[keep].transpose(1, 0, 2)
    u, v = b - a, c - a
    det = u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]
    front = det < -1e-9
    tri = tri[keep][front]
    a, u, v, det = (k[front] for k in (a, u, v, det))
    result, weights = [], []
    if not len(a):
        raise ValueError("Brow guide missed the forehead")
    for start in range(0, len(flat), 128):
        sample = flat[start : start + 128]
        x, y = (sample[:, None] - a).transpose(2, 0, 1)
        s = (x * v[:, 1] - y * v[:, 0]) / det
        t = (u[:, 0] * y - u[:, 1] * x) / det
        w = np.stack((1 - s - t, s, t), axis=-1) / depth[tri]
        z = np.where((w >= -1e-10).all(axis=2), w.sum(axis=2), 0)
        row, col = np.arange(len(sample)), z.argmax(1)
        if (z[row, col] <= 0).any():
            raise ValueError("Brow guide missed the forehead")
        result.append(tri[col])
        weights.append(w[row, col] / z[row, col, None])
    return np.concatenate(result), np.concatenate(weights)


def brows(head, brow, cam, annotation, image, *, seed=53411):
    """Fit the two oriented pixel contours and return the native raise pose.

    Both head dictionaries use decimetres. The calibrated portrait camera
    uses millimetres at the same origin as portrait registration.
    """
    order = sorted(head)
    index = {i: k for k, i in enumerate(order)}
    quads = np.array([[index[i] for i, _ in face] for face in SOURCE["f"]])
    rest, raised = (np.array([mesh[i] for i in order], dtype=float) for mesh in (head, brow))
    rgb = np.asarray(image)
    if rgb.ndim != 3 or rgb.shape[2] < 3 or rgb.dtype != np.uint8:
        raise ValueError("Expected oriented RGB pixels in sRGB")
    outlines = annotation["contours"]["brows"]
    if len(outlines) != 2:
        raise ValueError("Expected both brow contours")
    rng = np.random.default_rng(seed)
    skin = quads[SOURCE["regions"]["skin"]]
    normal = norms(head, order, quads)
    base, normals, posed, shifted, colors = [], [], [], [], []
    for side, outline in zip((-1, 1), outlines, strict=True):
        xy, relief, radius, pigment, demand = _guide(rgb, outline, side, rng)
        idx, weights = _bind(rest, skin, cam, xy)
        # Each station lifts away from its skin triangle. Correct the
        # projected drift of these lifted points, strongest at the tail.
        surface = np.einsum("ij,ijk->ik", weights, rest[idx])
        direction = np.einsum("ij,ijk->ik", weights, normal[idx])
        center = surface + unit(direction) * relief.reshape(-1, 1)
        pixels, depth = _project(center, cam)
        if (side * center[:, 0] < 0.018).any() or (center[:, 2] < 0.90).any():
            raise ValueError("Brow guide crossed the midline or missed the forehead")
        binding = _bind(rest, skin, cam, 2 * xy - pixels.reshape(xy.shape))
        # Infer how much projected hair to allocate per side. Both meshes
        # have the same number of follicles, but the arches need not be
        # equally dense. Limit variation to biologically plausible diameters.
        scale = 200 * cam["f"] / depth.reshape(relief.shape)
        width = np.column_stack((radius, np.zeros(COUNT))) * scale
        length = np.linalg.norm(np.diff(xy, axis=1), axis=-1)
        coverage = np.sum(length * (width[:, 1:] + width[:, :-1])) * 0.5
        radius *= np.clip(1.15 * demand / coverage, 0.87, 1.09)
        for points, positions, directions in [(rest, base, normals), (raised, posed, shifted)]:
            p, n = strands(points, quads, *binding, relief, radius)
            positions.append(p)
            directions.append(n)
        colors.append(pigment)
    return [
        dict(
            name="Brows",
            positions=np.concatenate(base),
            normals=np.concatenate(normals),
            poses={"brow": np.concatenate(posed)},
            poseNormals={"brow": np.concatenate(shifted)},
            triangles=topology(),
            color="#ffffff",
            colors=np.concatenate(colors),
            roughness=0.59,
        )
    ]
