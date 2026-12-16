"""Regroup the existing Cycles brow curves over the moving forehead.

The original glTF cross sections still supply every follicle, shaft diameter
and base colour. Fit the combed shafts once in canonical millimetres, then
evaluate the same barycentric bindings in posed metres at every shutter tap.
"""

import numpy as np

from lashes import _anchors, _center, _ease, _rings, _unit


def _arch(root, actor):
    """Coordinates in this performer's brow guide, including its asymmetry."""
    x, y = root.T
    t = (abs(x) - 11.2) / 40.5
    line = 743.3 + 100 * actor.arch * np.sin(2.93 * t) + 2.5 * t - 2.8 * t**4 + 0.018 * x
    line += 0.21 * np.sin(12 * t + np.sign(x)) - 0.34 * np.exp(-(((t - 0.34) / 0.25) ** 2))
    width = 100 * actor.thickness + 0.9 * np.sin(4 * t + 0.44) - 1.4 * t
    return t, (y - line) / np.maximum(0.8, width)


def _families(root, direction, rng):
    """Gather nearby follicles with a compatible heading. Keep outliers single."""
    heads = np.flatnonzero(rng.random(len(root)) < 0.216)
    if not len(heads):
        return np.arange(len(root))
    offset = root[:, None] - root[heads]
    d2 = np.sum(offset * offset, axis=-1) + 4.0 * (1 - direction @ direction[heads].T)
    i = np.arange(len(root))
    closest = d2.argmin(axis=1)
    return np.where(d2[i, closest] < 2.8, heads[closest], i)


def _comb(path, actor, diameter, red, rng):
    root = path[:, 0]
    t, row = _arch(root, actor)
    head = 1 - _ease((t - 0.016) / 0.185)
    tail = _ease((t - 0.488) / 0.433)
    edge = _ease((abs(row) - 0.53) / 0.62)
    side = np.sign(root[:, 0])
    n = len(root)
    guide = path[:, 1:] - root[:, None]
    length = np.linalg.norm(guide[:, -1], axis=1)
    if not np.all(np.isfinite(length) & (length > 0.0)):
        raise ValueError("Degenerate brow guide")
    family = _families(root, _unit(guide[:, -1]), rng)
    body = np.clip(rng.standard_normal(n)[family], -1.6, 1.6)
    # Keep the sparse tail from turning into a few heavy dots.
    body *= 1 - 0.35 * tail
    short = rng.random(n) < 0.125 + 0.16 * edge + 0.078 * head + 0.039 * tail

    # The native fan stands at the bridge and flattens towards the temples.
    # Share the sweep of a neighbour, preserving differences in length.
    arc = guide / length[:, None, None]
    arc = 0.115 * arc + 0.885 * arc[family]
    tangent = _unit(arc[:, -1])
    up = np.column_stack((-tangent[:, 1], tangent[:, 0])) * side[:, None]
    aim = np.sum((root[family] - root) * up, axis=1)
    turn = 0.056 * head - 0.065 * row * (1 - head) * (1 - tail)
    turn += rng.uniform(-0.125, 0.125, n)[family] + 0.024 * side
    bow = rng.uniform(-0.027, 0.044, n)[family]
    length *= rng.uniform(0.948, 1.116, n)[family] + 0.038 * body - 0.076 * tail
    length *= np.where(short, rng.uniform(0.61, 0.86, n), 1.0)
    u = np.array([0.12, 0.34, 0.61, 0.84, 1.0])
    # Approach the common shaft, then split at the tips.
    gather = 0.964 * _ease(u / 0.69) - 0.323 * _ease((u - 0.69) / 0.33)
    reach = 0.205 * length
    bend = np.clip(aim, -reach, reach)[:, None] * gather
    bend += length[:, None] * (turn[:, None] * u + bow[:, None] * np.sin(np.pi * u))
    bend += rng.uniform(-0.39, 0.39, (n, 1)) * u**3
    xy = root[:, None] + arc * length[:, None, None] + bend[:, :, None] * up[:, None]

    # Short emerging growth sits lower. Longer upper hairs catch the window.
    peak = rng.uniform(0.29, 0.62, n) * (1 - 0.19 * short)
    end = rng.uniform(0.23, 0.53, n) + 0.17 * edge * (row > 0)
    lift = 0.064 * (1 - u) + peak[:, None] * np.sin(np.pi * u) + end[:, None] * u

    # Couple the weight and pigment of neighbouring hairs without flattening
    # the original variation across the arch or between the two performers.
    width = diameter * (0.813 + 0.258 * body - 0.094 * edge - 0.110 * head - 0.159 * tail)
    width *= np.where(short, 0.55, 1.0)
    radius = 0.5 * np.clip(width, 22e-6, 133e-6)[:, None] * np.array([0.69, 1, 0.98, 0.84, 0.48, 0.035])
    tone = 0.766 - 2.04 * (red - 0.044) + 0.065 * body
    tone -= 0.086 * short + 0.046 * tail + 0.037 * head + 0.018 * edge
    return xy * 0.001, lift * 0.001, radius, np.clip(tone, 0.46, 0.91)


class BrowFibres:
    def __init__(self, source, detail, actor, *, seed=630528):
        model = source.actors["brows"]
        rings, tips = _rings(model)
        self.roots = rings[:, 0]
        path = _center(model.vertices.astype(float), rings, tips)
        diameter = np.linalg.norm(model.vertices[rings[:, 2, 0]] - model.vertices[rings[:, 2, 2]], axis=1)
        red = model.colors[rings[:, 3, 0], 0]
        rng = np.random.default_rng([seed, actor.seed])
        xy, self.lift, self.radius, self.pigment = _comb(1000 * path[..., :2], actor, diameter, red, rng)

        # These quads retain their original linear triangles through subdivision,
        # lid following and orbital relief. The lateral tails recede further than
        # the lash margin, so use their own minimum forehead depth.
        q = detail.to_glb[detail.quads[detail.brow_quads]]
        triangles = q[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
        self.faces, self.weights = _anchors(
            source.actors["face"].vertices.astype(float), triangles, xy.reshape(-1, 2), min_depth=0.103
        )

    def positions(self, frame):
        face = frame.poses["face"]
        root = frame.poses["brows"].vertices[self.roots].mean(axis=1)

        def sample(values):
            return np.einsum("ij,ijk->ik", self.weights, values[self.faces]).reshape(len(root), -1, 3)

        shaft = sample(face.vertices) + self.lift[..., None] * _unit(sample(face.normals))
        return np.concatenate((root[:, None], shaft), axis=1)
