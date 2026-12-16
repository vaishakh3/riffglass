"""Conservative clearance for the circular cross sections of Catmull-Rom fibres.

The first span is embedded in the skin. Check the skin from control 1 to
the tip, and both globes along the entire fibre. Units are millimetres.
"""

import numpy as np


MARGIN_MM = 0.002


def _dot(a, b):
    return np.einsum("ij,ij->i", a, b)


def _closest(p, triangles):
    """Closest triangle point, including edges and collapsed triangles."""
    a, b, c = triangles.transpose(1, 0, 2)
    e, f, r = b - a, c - a, p - a
    normal = np.cross(e, f)
    det = _dot(normal, normal)
    u = _dot(np.cross(r, f), normal)
    v = _dot(np.cross(e, r), normal)
    inside = (det > 0) & (u >= 0) & (v >= 0) & (u + v <= det)
    h = np.divide(_dot(r, normal), det, out=np.zeros_like(det), where=inside)
    best = np.where(inside[:, None], p - h[:, None] * normal, a)
    for x, y in ((a, b), (b, c), (c, a)):
        d = y - x
        n = _dot(d, d)
        t = np.divide(_dot(p - x, d), n, out=np.zeros_like(n), where=n > 0)
        q = x + np.clip(t, 0, 1)[:, None] * d
        closer = _dot(q - p, q - p) < _dot(best - p, best - p)
        best[closer] = q[closer]
    return best


def _disk_gap(point, tangent, triangle):
    """Intersect one triangle with the tangent-normal plane at a witness."""
    if not np.any(tangent):
        return np.inf
    poly = triangle - point[:3]
    z = poly @ tangent
    cut = list(poly[z == 0])
    for i in range(3):
        if z[i - 1] * z[i] < 0:
            t = z[i - 1] / (z[i - 1] - z[i])
            cut.append(poly[i - 1] + t * (poly[i] - poly[i - 1]))
    if not cut:
        return np.inf
    # Repeated endpoints turn a point or a segment into a degenerate triangle.
    cut.extend([cut[-1]] * (3 - len(cut)))
    closest = _closest(np.zeros((1, 3)), np.array([cut]))
    return np.linalg.norm(closest) - point[3]


def _spans(points, radii):
    """Convert position and radius together with repeated Catmull-Rom ends."""
    if points.ndim != 3 or points.shape[1] < 2 or points.shape[2] != 3 or radii.shape != points.shape[:2]:
        raise ValueError("Invalid lash controls")
    p = np.concatenate((points, radii[..., None]), axis=-1)
    padded = np.pad(p, ((0, 0), (1, 1), (0, 0)), mode="edge")
    handle = (padded[:, 2:] - padded[:, :-2]) / 6.0
    a, d = p[:, :-1], p[:, 1:]
    spans = np.stack((a, a + handle[:, :-1], d - handle[:, 1:], d), axis=2)
    if not np.isfinite(spans).all() or (spans[..., 3] < 0).any():
        raise ValueError("Invalid cubic lash radius or control")
    return spans


def _halves(h):
    """Subdivide all four cubic coordinates at the middle of a span."""
    a, b, c, d = h.transpose(1, 0, 2)
    e, f, g = (a + b) / 2, (b + c) / 2, (c + d) / 2
    j, k = (e + f) / 2, (f + g) / 2
    mid = (j + k) / 2
    return np.stack((a, e, j, mid), 1), np.stack((mid, k, g, d), 1)


def _clearance(spans, triangles, ids, faces, frame, surface):
    """Only discard hulls that have a separating plane from the triangle."""
    count = spans.shape[1]
    margin = MARGIN_MM
    curves = spans.reshape(-1, 4, 4)[ids]
    left = np.zeros(len(ids))
    for depth in range(10):
        if not len(ids):
            return
        lo, hi = _halves(curves)
        mid = lo[:, -1]
        tri = triangles[faces]
        # Convexity bounds the entire segment and the radius between samples.
        # Any separating axis works. Try the normal from the nearest triangle
        # point to the curve midpoint, including at triangle edges and corners.
        axis = mid[:, :3] - _closest(mid[:, :3], tri)
        axis /= np.maximum(np.linalg.norm(axis, axis=1, keepdims=True), 1e-20)
        edge = np.einsum("nij,nj->ni", tri, axis).max(1)
        hull = np.einsum("nij,nj->ni", curves[:, :, :3], axis) - curves[:, :, 3]
        keep = hull.min(1) <= edge + margin
        if depth == 9 or keep.sum() > 65536:
            break
        ids, faces = np.tile(ids[keep], 2), np.tile(faces[keep], 2)
        left = np.concatenate((left[keep], left[keep] + 0.5 ** (depth + 1)))
        curves = np.concatenate((lo[keep], hi[keep]))

    if not keep.any():
        return
    # A sphere bound can be tight at a shaft end even if its disk is free.
    # Limit diagnostic work on severely intersecting geometry. Always fail
    # unresolved bounds. Report overlap only for an observed disk contact.
    candidates = np.flatnonzero(keep)
    k = candidates[0]
    detail = f"could not establish {margin * 1000:g} um clearance"
    for j in candidates[:128]:
        tangent = hi[j, 1, :3] - lo[j, 2, :3]
        gap = _disk_gap(mid[j], tangent, tri[j])
        if gap < 0:
            k = j
            detail = f"sampled radial overlap {-gap * 1000:.3f} um"
            break
    lash, span = divmod(ids[k], count)
    at = span + left[k] + 0.5 ** (depth + 1)
    raise ValueError(
        f"Frame {frame:g}, lash {lash}, control {at:.4f}, {surface} triangle {faces[k]}: {detail}"
    )
