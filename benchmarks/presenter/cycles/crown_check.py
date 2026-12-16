"""Closure, normals and interproximal gaps of the captured presenter rig."""

from itertools import combinations

import numpy as np

from clearance import MARGIN, PAD, boxes, check_pair, mesh, near, require


def _shells(tri, count):
    """Split a closed, consistently wound mesh without assuming glTF vertex order."""
    edges = np.vstack([tri[:, [k, (k + 1) % 3]] for k in range(3)]).astype(np.int64)
    a, b = edges.T
    directed = np.sort(a * count + b)
    require(
        len(tri) and a.min() >= 0 and a.max() < count and (a != b).all()
        and (np.diff(directed) > 0).all() and np.array_equal(directed, np.sort(b * count + a)),
        "Open, doubled or inconsistently wound oral surface",
    )
    links = {}
    for i, j in edges.tolist():
        links.setdefault(i, []).append(j)
    while links:
        todo, found = [next(iter(links))], []
        while todo:
            v = todo.pop()
            if v in links:
                found.append(v)
                todo.extend(links.pop(v))
        yield tri[np.isin(tri[:, 0], found)]


def _targets(oral, part):
    tri = part.faces
    ids = np.unique(tri)
    normals = oral.normals.astype(float)
    points = oral.vertices.astype(float) * 1000
    base = points[tri] - points[tri[:, [1, 2, 0]]]
    lengths = np.linalg.norm(base, axis=2)
    targets = [("rest", (0, 0)), *zip(oral.shapes, oral.deltas, strict=True)]
    for key, (dp, dn) in targets:
        p = points + np.asarray(dp, dtype=float) * 1000
        n = normals + dn
        require(
            np.allclose(np.linalg.norm(n[ids], axis=1), 1, atol=1e-5, rtol=0),
            f"Unexpected normal length on {part.name}/{key}",
        )
        a, b, c = p[tri].transpose(1, 0, 2)
        area = np.cross(b - a, c - a)
        require(
            (np.sum(area[:, None, :] * n[tri], axis=2) > 0).all(),
            f"Degenerate or reversed triangle on {part.name}/{key}",
        )
        if part.name != "OralTongue":
            diff = p[tri] - p[tri[:, [1, 2, 0]]]
            require(
                np.allclose(np.linalg.norm(diff, axis=2), lengths, atol=PAD, rtol=0),
                f"Non-rigid dental target on {part.name}/{key}",
            )


def _distance(a, b):
    """Minimum distance of paired, already separated, nondegenerate triangles."""
    def dot(x, y):
        return np.sum(x * y, axis=-1)

    closest = np.inf
    for p, q in ((a, b), (b, a)):
        origin, u, v = q.transpose(1, 0, 2)
        u, v = u - origin, v - origin
        n = np.cross(u, v)
        for point in p.transpose(1, 0, 2):
            # Closest point inside a face, or on one of its boundary segments.
            d = point - origin
            r = dot(np.cross(d, v), n) / dot(n, n)
            t = dot(np.cross(u, d), n) / dot(n, n)
            valid = (r >= 0) & (t >= 0) & (r + t <= 1)
            h = np.abs(dot(d, n)) / np.linalg.norm(n, axis=1)
            closest = min(closest, h[valid].min(initial=np.inf))
            for i in range(3):
                w = point - q[:, i]
                e = q[:, (i + 1) % 3] - q[:, i]
                s = np.clip(dot(w, e) / dot(e, e), 0, 1)
                closest = min(closest, np.linalg.norm(w - s[:, None] * e, axis=1).min())

    # Interior edge-to-edge minima. Parallel edges use the endpoint cases above.
    for i in range(3):
        for j in range(3):
            d = b[:, j] - a[:, i]
            u = a[:, (i + 1) % 3] - a[:, i]
            v = b[:, (j + 1) % 3] - b[:, j]
            n = np.cross(u, v)
            n2 = dot(n, n)
            inv = np.divide(1.0, n2, out=np.zeros_like(n2), where=n2 > 0)
            r = dot(np.cross(d, v), n) * inv
            t = dot(np.cross(d, u), n) * inv
            valid = (n2 > 0) & (r >= 0) & (t >= 0) & (r <= 1) & (t <= 1)
            h = np.abs(dot(d, n)) * np.sqrt(inv)
            closest = min(closest, h[valid].min(initial=np.inf))
    return closest


def _deformation(points, weights):
    """Enclose relative motion by a common affine map plus a residual ball.

    Each blended matrix is linear on a key interval. Its operator norm is
    convex, so endpoint bounds on its deviation from identity suffice.
    """
    centered = points - points.mean(0)
    rest, moves = centered[:, 0], centered[:, 1:]
    fit, _, rank, _ = np.linalg.lstsq(rest, moves.reshape(len(rest), -1), rcond=None)
    require(rank == 3, "Dental arch does not span three dimensions")
    errors = moves - (rest @ fit).reshape(moves.shape)
    residual = np.linalg.norm(errors, axis=2).max(0) @ np.abs(weights[:, 1:]).max(0)
    matrices = fit.reshape(3, -1, 3).transpose(1, 0, 2)
    blended = np.einsum("tk,kij->tij", weights[:, 1:], matrices)
    stretch = np.linalg.norm(blended, ord=2, axis=(1, 2)).max()
    require(stretch < 1 and residual < PAD, "Unresolved relative motion within the arch")
    return stretch, 2 * (residual + PAD)


def verify_arches(oral, points, weights):
    static = np.ones((1, 1))
    for part in oral.parts:
        shells = list(_shells(part.faces, len(points)))
        _targets(oral, part)
        for tri in shells:
            p = points[np.unique(tri), 0]
            a, b, c = (points[tri, 0] - p.mean(0)).transpose(1, 0, 2)
            require(np.sum(a * np.cross(b, c)) > 0, f"Inward winding on {part.name}")
        if part.name == "OralTongue":
            require(len(shells) == 1, "Expected a single tongue")
            continue

        # The cuff deliberately overlaps the roots. Only the crowns must be
        # mutually disjoint. Independent checks against other parts use both.
        crowns = [s for s in shells if len(s) == 480 and len(np.unique(s)) == 242]
        require(len(crowns) == 8 and len(shells) == 9, "Missing crown or gingival cuff")
        crowns.sort(key=lambda t: points[np.unique(t), 0, 0].mean())
        stretch, pad = _deformation(points[np.unique(part.faces)], weights)
        required = (MARGIN + pad) / (1 - stretch)
        models = [mesh(points[:, :1], t) for t in crowns]
        bounds = [boxes(m, static) for m in models]
        gaps = []
        for i, j in combinations(range(8), 2):
            a, b = models[i], models[j]
            close = near(bounds[i], bounds[j], required)
            require(
                check_pair(a, b, close, static, required) is None,
                f"Unresolved crown separation on {part.name} {i + 1}/{j + 1}",
            )
            if j == i + 1:
                pairs = near(bounds[i], bounds[j], 0.5)
                require(len(pairs), "Missing interproximal contact")
                distance = np.inf
                for start in range(0, len(pairs), 2048):
                    ia, ib = pairs[start : start + 2048].T
                    d = _distance(a.points[a.faces[ia], 0], b.points[b.faces[ib], 0])
                    distance = min(distance, d)
                require(
                    distance * (1 + stretch) + pad < 0.5,
                    f"Gap too wide on {part.name} {i + 1}/{j + 1}",
                )
                gaps.append(distance)
        print(part.name, "rest gaps (mm)", np.round(gaps, 4), flush=True)
