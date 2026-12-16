"""Individual brow hairs attached to Mira's skin. Coordinates are decimetres."""

import numpy as np
from head import SOURCE
from cast import MIRA
from meshfile import unit

COUNT = 400  # per side
MM = 0.01
U = np.array([0.0, 0.12, 0.34, 0.61, 0.84, 1.0])


def smoothstep(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def guide(side, rng, actor=MIRA):
    """Grow outwards, with an upright fan at the nose and a sparse outer tail."""
    # Sample follicles by local fullness. Break up regular rows and outlines.
    grid = np.linspace(-0.062, 1.012, 201)
    density = np.interp(
        grid,
        [-0.062, 0.00, 0.066, 0.18, 0.32, 0.48, 0.64, 0.77, 0.86, 0.966],
        [0.035, 0.38, 0.92, 1.0, 0.94, 0.79, 0.62, 0.42, 0.25, 0.025],
    )
    cdf = np.cumsum(density)
    phase = (np.arange(COUNT) + rng.random(COUNT)) / COUNT
    t = np.interp(phase, cdf / cdf[-1], grid)
    fan = 1 - smoothstep((t - 0.015) / 0.195)
    tail = smoothstep((t - 0.58) / 0.37)
    stray = rng.random(COUNT) < 0.063
    noise = lambda: rng.standard_normal(COUNT)
    row = (np.arange(COUNT) * 0.61803398875 + rng.random()) % 1
    row = (2 * row - 1) * (1 - 0.57 * fan) - 0.51 * fan
    row += noise() * (0.124 + 0.063 * tail + 0.29 * stray)

    # Lower hairs rise into the body. The upper layer folds over them.
    end = row * 0.59 + 0.13 + 0.21 * noise() - 0.12 * tail
    end += fan * (0.89 + 0.11 * noise()) + 0.28 * stray * noise()
    bow = 0.13 + 0.11 * noise() + 0.07 * fan
    length = np.clip(5.85 + 0.98 * noise(), 3.25, 8.1) * MM
    dx = length * (1 - 0.76 * fan) * (1 - 0.39 * tail)
    along = t[:, None] + dx[:, None] / 0.405 * (U - (0.09 + 0.63 * fan[:, None]) * U * (1 - U))
    across = row[:, None] + (end - row)[:, None] * U + bow[:, None] * np.sin(np.pi * U)
    x = side * (0.112 + 0.405 * along)
    # Follow the underlying brow pigment with a little left/right variation.
    center = 7.433 + actor.arch * np.sin(2.93 * along) + 0.025 * along - 0.028 * along**4 + 0.018 * x
    center += 0.0021 * np.sin(12 * along + side) - 0.0034 * np.exp(-(((along - 0.34) / 0.25) ** 2))
    width = actor.thickness + 0.009 * np.sin(4 * along + 0.44) - 0.014 * along
    y = center + across * np.maximum(0.008, width)
    # Embed the root cap. Each fibre arcs off the skin by a fraction of a mm.
    lift = rng.uniform(0.12, 0.38, (COUNT, 1))
    tip = rng.uniform(0.15, 0.44, (COUNT, 1)) + stray[:, None] * 0.27
    relief = MM * (0.145 - 0.23 * np.exp(-22 * U) + lift * np.sin(np.pi * U) + (tip - 0.145) * U)
    diameter = np.clip(0.104 + 0.021 * noise() - 0.012 * tail - 0.025 * stray, 0.068, 0.145)
    radius = MM * 0.5 * diameter[:, None] * np.array([0.74, 0.96, 1.0, 0.91, 0.56])
    # Pigment varies across follicles. The finer ends pick up warmer light.
    tone = np.clip(noise() + 1.15 * stray + 0.27 * tail, -1.8, 2.75)
    brown = np.asarray(actor.brow_rgb) + tone[:, None] * [11, 7, 5]
    gradient = np.array([0.76, 0.85, 0.94, 1.0, 1.13, 1.34])
    rgb = brown[:, None] * gradient[None, :, None]
    colors = np.repeat(rgb, [4, 4, 4, 4, 4, 1], axis=1).reshape(-1, 3)
    return np.stack((x, y), axis=-1), relief, radius, np.rint(colors).astype(np.uint8)


def bind(points, quads, xy):
    """Project onto the visible face with the same diagonals as the skin."""
    triangles = quads[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
    p = points[triangles]
    flat = xy.reshape(-1, 2)
    mask = (
        (p[:, :, 2].max(1) > 0.9)
        & (p[:, :, :2].max(1) >= flat.min(0)).all(1)
        & (p[:, :, :2].min(1) <= flat.max(0)).all(1)
    )
    a, b, c = p[mask].transpose(1, 0, 2)
    e, f = b - a, c - a
    det = e[:, 0] * f[:, 1] - e[:, 1] * f[:, 0]
    front = det > 1e-12
    triangles = triangles[mask][front]
    a, e, f, det = (v[front] for v in (a, e, f, det))
    ids, weights = [], []
    for start in range(0, len(flat), 256):
        coords = flat[start : start + 256]
        x, y = (coords[:, None] - a[None, :, :2]).transpose(2, 0, 1)
        s = (x * f[:, 1] - y * f[:, 0]) / det
        t = (y * e[:, 0] - x * e[:, 1]) / det
        z = a[:, 2] + s * e[:, 2] + t * f[:, 2]
        z[(s < -1e-9) | (t < -1e-9) | (s + t > 1 + 1e-9)] = -np.inf
        row, col = np.arange(len(coords)), z.argmax(1)
        if np.min(z[row, col]) < 0.9:
            raise ValueError("Brow guide missed the forehead")
        ids.append(triangles[col])
        u, v = s[row, col], t[row, col]
        weights.append(np.stack((1 - u - v, u, v), axis=-1))
    return np.concatenate(ids), np.concatenate(weights)


def strands(points, quads, ids, weights, relief, radius):
    """Transport all six stations through the same underlying face deformation."""
    a, b, c, d = points[quads].transpose(1, 0, 2)
    quad_normals = np.cross(c - a, d - b)
    surface = np.zeros_like(points)
    for vertex in quads.T:
        np.add.at(surface, vertex, quad_normals)

    def attach(values):
        return np.einsum("ij,ijk->ik", weights, values[ids]).reshape(COUNT, len(U), 3)

    normal = unit(attach(unit(surface)))
    center = attach(points) + normal * relief[:, :, None]
    tangent = unit(np.gradient(center, U, axis=1))
    across = unit(np.cross(normal, tangent))
    up = np.cross(tangent, across)
    axes = np.stack((across, up, -across, -up), axis=2)[:, :-1]
    distance = np.linalg.norm(np.gradient(center, U, axis=1), axis=-1)
    taper = np.gradient(np.column_stack((radius, np.zeros(COUNT))), U, axis=1) / distance
    rings = center[:, :-1, None] + axes * radius[:, :, None, None]
    normals = unit(axes - taper[:, :-1, None, None] * tangent[:, :-1, None])

    def with_tip(values, tips):
        return np.concatenate((values.reshape(COUNT, -1, 3), tips[:, -1:]), axis=1).reshape(-1, 3)

    return with_tip(rings, center), with_tip(normals, tangent)


def topology():
    # Four sides, five sections, a point and a buried root cap.
    faces = [(0, 2, 1), (0, 3, 2)]
    for k in range(4):
        for base in range(0, 16, 4):
            a, b = base + k, base + (k + 1) % 4
            faces.extend([(a, b, b + 4), (a, b + 4, a + 4)])
        faces.append((16 + k, 16 + (k + 1) % 4, 20))
    return (np.array(faces)[None] + 21 * np.arange(2 * COUNT)[:, None, None]).reshape(-1, 3)


def brows(head, brow, *, actor=MIRA):
    order = sorted(head)
    index = {i: k for k, i in enumerate(order)}
    quads = np.array([[index[i] for i, _ in face] for face in SOURCE["f"]])
    rest, raised = (np.array([mesh[i] for i in order], dtype=float) for mesh in (head, brow))
    rng = np.random.default_rng(53411)
    base, normals, posed, shifted, colors = [], [], [], [], []
    for side in (-1, 1):
        xy, relief, radius, pigment = guide(side, rng, actor)
        binding = bind(rest, quads, xy)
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
