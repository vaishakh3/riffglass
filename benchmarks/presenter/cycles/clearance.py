"""Conservative separation of triangle meshes with linear shape weights.

All distances are in mm. A witness is an unresolved pair, not proof of
intersection. Passing requires a separating axis for every swept pair.
"""

from typing import NamedTuple

import numpy as np


MARGIN = 0.01
# Conservative padding for float32 positions and morph products in this
# metre-scale presenter. This is in addition to the requested clearance.
PAD = 0.0001
MAX_SPLITS = 12


def require(ok, message):
    if not ok:
        raise ValueError(message)


class Mesh(NamedTuple):
    points: np.ndarray  # vertex x (rest, deltas...) x xyz
    faces: np.ndarray
    radii: np.ndarray  # triangle x corner


def mesh(points, faces, radii=None):
    """Compact each material independently without changing triangle numbers."""
    ids, inverse = np.unique(faces, return_inverse=True)
    require(len(ids) and ids[0] >= 0 and ids[-1] < len(points), "Invalid triangle index")
    p = np.asarray(points[ids], dtype=float)
    r = np.zeros_like(faces, dtype=float) if radii is None else radii[faces]
    require(np.isfinite(p).all() and np.isfinite(r).all() and (r >= 0).all(), "Invalid mesh bound")
    return Mesh(p, inverse.reshape(-1, 3), r)


def boxes(model, weights):
    """Enclose all intervals by their endpoint extrema. Stream the keys."""
    require(len(weights) and np.isfinite(weights).all(), "Expected finite motion keys")
    require(model.points.shape[1] == weights.shape[1], "Mismatched shape weights")
    values = model.points.transpose(1, 0, 2).reshape(weights.shape[1], -1)
    low = np.full(values.shape[1], np.inf)
    high = -low
    for begin in range(0, len(weights), 16):
        xyz = weights[begin : begin + 16] @ values
        low = np.minimum(low, xyz.min(0))
        high = np.maximum(high, xyz.max(0))
    r = model.radii[:, :, None]
    return (
        (low.reshape(-1, 3)[model.faces] - r).min(1),
        (high.reshape(-1, 3)[model.faces] + r).max(1),
    )


def near(a, b, margin):
    """Broad phase with bounded blocks and a hard failure on excess work."""
    require(np.isfinite(margin) and margin >= 0, "Expected a nonnegative finite margin")
    lo, hi = a
    lower, upper = b
    columns = np.flatnonzero(((upper + margin >= lo.min(0)) & (lower - margin <= hi.max(0))).all(1))
    if not len(columns):
        return np.empty((0, 2), dtype=int)
    rows = np.flatnonzero(
        ((hi + margin >= lower[columns].min(0)) & (lo - margin <= upper[columns].max(0))).all(1)
    )
    found = []
    count = 0
    for start in range(0, len(columns), 32):
        col = columns[start : start + 32]
        hit = np.ones((len(rows), len(col)), dtype=bool)
        for k in (2, 1, 0):
            hit &= hi[rows, k, None] + margin >= lower[col, k]
            hit &= lo[rows, k, None] - margin <= upper[col, k]
        count += np.count_nonzero(hit)
        require(count <= 300_000, "Too many candidate triangle pairs to certify")
        i, j = np.nonzero(hit)
        if len(i):
            found.append(np.column_stack((rows[i], col[j])))
    return np.concatenate(found) if found else np.empty((0, 2), dtype=int)


def _axes(p, planar=False):
    left, right = p[:, :3], p[:, 3:]
    a = np.roll(left, -1, axis=1) - left
    b = np.roll(right, -1, axis=1) - right
    u = np.cross(a[:, 0], a[:, 1])[:, None]
    v = np.cross(b[:, 0], b[:, 1])[:, None]
    groups = [u, v, np.cross(a[:, :, None], b[:, None, :]).reshape(-1, 9, 3)]
    if planar:
        # Coplanar triangles may separate only along an in-plane edge normal.
        groups += [np.cross(a, u), np.cross(b, v)]
    return np.concatenate(groups, axis=1)


def _gap(lo, hi):
    return np.maximum(
        lo[..., :3].min(-1) - hi[..., 3:].max(-1),
        lo[..., 3:].min(-1) - hi[..., :3].max(-1),
    )


def unresolved(ab, weights, radii, margin):
    """Return the rows for which these fixed axes do not establish clearance."""
    if len(weights) <= 2:
        # A fixed signed projection that separates both endpoints separates
        # their entire linear interpolation, even as the triangles rotate.
        x = np.einsum("ivkc,tk->itvc", ab, weights)
        basis = np.broadcast_to(np.eye(3), (len(ab), 3, 3))
        axes = np.concatenate((basis, _axes(x.mean(1), planar=True)), axis=1)
        length = np.linalg.norm(axes, axis=2)
        projected = np.einsum("itvc,inc->itnv", x, axes)
        radius = radii[:, None, None, :] * length[:, None, :, None]
        lo, hi = projected - radius, projected + radius
        # The side must be consistent across endpoints. A swap crosses zero.
        fwd = lo[..., :3].min(-1) - hi[..., 3:].max(-1)
        rev = lo[..., 3:].min(-1) - hi[..., :3].max(-1)
        gap = np.maximum(fwd.min(1), rev.min(1))
        return (gap <= margin * length + 1e-10).all(1)

    # Independent weight ranges overestimate motion, cheaply excluding most
    # pairs. Refine the survivors on face normals, then crossed edges.
    low, high = weights.min(0), weights.max(0)
    mid, span = (low + high) * 0.5, (high - low) * 0.5
    points = np.einsum("ivkc,k->ivc", ab, mid)
    dev = np.einsum("ivkc,k->ivc", np.abs(ab), span) + radii[:, :, None]
    gap = _gap((points - dev).transpose(0, 2, 1), (points + dev).transpose(0, 2, 1))
    keep = (gap <= margin + 1e-10).all(1)
    if not keep.any():
        return keep
    axes = _axes(points[keep])
    active_axes = np.arange(len(axes))
    for group in (axes[:, :2], axes[:, 2:]):
        ids = np.flatnonzero(keep)
        if not len(ids):
            break
        n = group[active_axes]
        length = np.linalg.norm(n, axis=2)
        xyz = ab[ids].reshape(len(ids), -1, 3)
        proj = (n @ xyz.transpose(0, 2, 1)).reshape(len(ids), n.shape[1], 6, -1)
        center = proj @ mid
        radius = np.abs(proj) @ span + radii[ids, None, :] * length[:, :, None]
        gap = _gap(center - radius, center + radius)
        selected = (gap <= margin * length + 1e-10).all(1)
        keep[ids] = selected
        active_axes = active_axes[selected]
    return keep


class Witness(NamedTuple):
    key: int
    first: int
    second: int


def check_pair(a, b, candidates, weights, margin=MARGIN):
    """Cover every consecutive key pair, grouping similar intervals first."""
    require(len(weights) and np.isfinite(weights).all(), "Expected finite motion keys")
    require(np.isfinite(margin) and margin >= 0, "Invalid clearance")

    def scan(indices, rows, segment=None, depth=0):
        if not len(rows):
            return None
        if segment is None:
            end = np.minimum(indices + 1, len(weights) - 1)
            segment = weights[np.union1d(indices, end)]
        remain = []
        for begin in range(0, len(rows), 384):
            block = rows[begin : begin + 384]
            i, j = block.T
            ab = np.concatenate((a.points[a.faces[i]], b.points[b.faces[j]]), axis=1)
            radii = np.column_stack((a.radii[i], b.radii[j]))
            keep = unresolved(ab, segment, radii, margin)
            if keep.any():
                remain.append(block[keep])
        if not remain:
            return None
        failed = np.concatenate(remain)
        del remain
        if len(indices) == 1:
            if len(segment) == 2 and depth < MAX_SPLITS and not np.array_equal(*segment):
                mid = segment.mean(0)
                return scan(indices, failed, np.stack((segment[0], mid)), depth + 1) or scan(
                    indices, failed, np.stack((mid, segment[1])), depth + 1
                )
            return Witness(int(indices[0]), *map(int, failed[0]))
        channel = np.argmax(np.ptp(segment, axis=0))
        order = np.argsort(weights[indices, channel] + weights[indices + 1, channel])
        middle = len(indices) // 2
        return scan(indices[order[:middle]], failed) or scan(indices[order[middle:]], failed)

    return scan(np.arange(max(1, len(weights) - 1)), candidates)
