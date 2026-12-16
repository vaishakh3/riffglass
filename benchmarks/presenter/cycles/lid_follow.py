"""Optional display correction for the presenter lids, in native metres.

The SDK supplies the current globe and both lid curves. Deform their skin
before subdivision so the tear film, lash anchors and brows see one pose.
"""

import numpy as np

from tearfilm_soft import _front


def _fade(x):
    t = np.clip(x, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _curve(edge, x):
    order = np.argsort(edge[:, 0])
    return np.interp(x, edge[order, 0], edge[order, 1])


class LidFollow:
    """Build a rest-space falloff for each bank. Re-evaluate on any SDK sample."""

    def __init__(self, source, eyes, detail):
        actor = source.actors["face"]
        pupil = source.actors["eyes"].vertices
        self.inverse = actor.inverse[list(actor.joints).index("head")]
        brow = np.isin(detail.canonical, detail.quads[detail.brow_quads])
        self.sides = []
        bind = actor.vertices.astype(float)
        x, y, z = (bind * 1000).T
        for side, row, grid in zip((-1, 1), eyes.seams, eyes.grids):
            seam = bind[row] * 1000.0
            a = x * side
            inner, outer = side * seam[0, [0, -1], 0]
            # Leave the punctum, caruncle and both canthi at their original
            # anchors. The upper peak lies nasal to the lower one.
            left, right = inner + 1.85, outer - 0.85
            hi, lo = [_curve(edge, x) for edge in seam]
            height = np.maximum(hi - lo, 1.5)
            upper = _fade((y - lo) / height) * _fade((hi + 8.4 - y) / 7.3)
            lower = _fade((hi - y) / height) * _fade((y - lo + 6.8) / 5.9)

            def envelope(peak):
                return _fade((a - left) / (peak - left)) * _fade((right - a) / (right - peak))

            front = _fade((z - 115.0) / 8.6)
            front[brow] = 0.0
            upper *= front * envelope(inner + 0.407 * (outer - inner))
            lower *= front * envelope(inner + 0.578 * (outer - inner))
            ids = np.flatnonzero((upper + lower) > 0.0)
            coeff = np.column_stack((upper[ids], -lower[ids]))
            # The globe's centre is fixed. Subtract the bind pupil, not the
            # lens, so an inspection camera never steers the expression.
            self.sides.append((ids, coeff, row, grid, side, float(pupil[grid[10, 24], 1])))

    def __call__(self, snapshot):
        eye = snapshot.poses["eyes"]
        face = snapshot.poses["face"]
        blink = np.clip(face.weights.get("blink", 0.0), 0.0, 1.0)
        if blink >= 1.0:
            return snapshot
        cheek = np.clip(face.weights.get("cheek", face.weights.get("smile", 0.0)), 0.0, 1.0)
        brow = np.clip(face.weights.get("brow", 0.0), 0.0, 1.0)
        transform = face.joints["head"] @ self.inverse
        rotation, shift = transform[:3, :3], transform[:3, 3]
        result = face.vertices.copy()
        for ids, coeff, row, indices, side, bind_y in self.sides:
            lids = (face.vertices[row] - shift) @ rotation
            grid = (eye.vertices[indices] - shift) @ rotation
            lift = (grid[10, 24, 1] - bind_y) * 1000
            # Millimetres. Relax the lower lid away from the smile. Vertical
            # fixation pulls the upper margin along more than the lower one.
            upper = 0.86 + 0.045 * side + 0.38 * (brow - 0.14) - 0.20 * (cheek - 0.20) + 0.42 * lift
            lower = 0.67 - 0.030 * side - 0.39 * (cheek - 0.20) - 0.16 * lift
            scale = (1.0 - blink) * (1.0 - 0.45 * blink)
            change = coeff * [upper, lower] * (0.001 * scale)
            # Keep the free margin's measured depth over the moving globe.
            x = (face.vertices[ids] - shift) @ rotation[:, 0]
            dz = np.zeros(len(ids))
            for edge, dy in zip(lids, change.T):
                y = _curve(edge, x)
                dz += _front(grid, x, y + dy) - _front(grid, x, y)
            result[ids] += change.sum(1)[:, None] * rotation[:, 1] + dz[:, None] * rotation[:, 2]
        changed = face._replace(vertices=result)
        return snapshot._replace(poses=dict(snapshot.poses, face=changed))
