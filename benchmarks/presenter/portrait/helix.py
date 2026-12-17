"""Optional upper ear contour fit on the adult donor. Distances are millimetres."""

import numpy as np

from .fit import _safe_blend, _width, project
from .texture import _smooth


def _trace(rgb, columns, centre, scale):
    """First sustained transition to a warm rim. Missing evidence stays missing."""
    h, w = rgb.shape[:2]
    low, high = round(centre - 10 * scale), round(centre + 4 * scale)
    result = np.full(len(columns), np.nan)
    if low < 0 or high >= h or np.any((columns < 0) | (columns >= w)):
        return result
    red, green, blue = rgb[low : high + 1, columns].astype(float).transpose(2, 0, 1)
    warm = red - green
    rim = (warm > np.maximum(20, 0.12 * red)) & (green - blue >= 4) & (red > 85)
    n = max(3, round(scale))
    runs = np.lib.stride_tricks.sliding_window_view(rim, n, axis=0).all(axis=2)
    for j, y in enumerate(np.argmax(runs, axis=0)):
        if y >= n and warm[y + n - 1, j] - warm[y - n, j] > 10:
            result[j] = low + y
    return result


def _height(uv, edges, columns):
    # Transpose the existing horizontal silhouette scan. Negative sense
    # selects the uppermost edge intersection in oriented image coordinates.
    scan = np.column_stack((np.zeros(len(columns)), columns))
    return _width(uv[:, ::-1], edges, scan, -np.ones(len(columns)))


def _safe(before, after, donor):
    """Check all absolute pose triangles and certify the donor-to-fit area bound."""
    def normal(corners):
        a, b, c = corners.transpose(2, 0, 1, 3)
        return np.cross(b - a, c - a)

    a, b = normal(before), normal(after)
    start, end = np.linalg.norm(a, axis=2), np.linalg.norm(b, axis=2)
    if not np.all((end > 0.65 * start) & (end < 1.6 * start) & ((a * b).sum(2) > 0.9 * start * end)):
        return False
    return _safe_blend(donor, after, 0.32)


def _errors(before, after, trace):
    use = np.isfinite(trace)
    if not use.any():
        return dict(columns=0)
    return dict(
        columns=int(use.sum()),
        beforePx=float(np.mean(abs(before[use] - trace[use]))),
        afterPx=float(np.mean(abs(after[use] - trace[use]))),
    )


def refine(meshes, donor, keys, source, camera, marks, rgb):
    """Lift exposed crests once, after the standard fold relief. No changes on a failed side."""
    ids = np.asarray(keys)
    index = {i: k for k, i in enumerate(keys)}
    quads = np.array([[index[i] for i, _ in face] for face in source["f"]])
    tri = quads[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
    uv, depth = project(meshes[0], camera)
    centre = meshes[0, index[882]] + [0, -89.5, 3.2]

    def side(name, sign, crest, flank, lobe, attachment):
        ear, lower = marks[name + "Ear"], marks[name + "Lobe"]
        if any(p["set"] != "fit" or not p["visible"] or p["confidence"] < 0.4 for p in (ear, lower)):
            return dict(skipped="Need visible fitted ear and lobe anchors")
        top = index[crest]
        scale = camera["f"] / (1000 * depth[top])
        if not 2 <= scale <= 30 or any(
            np.linalg.norm(uv[index[k]] - point["xy"]) > 3 * scale
            for k, point in ((flank, ear), (lobe, lower))
        ):
            return dict(skipped="Check image scale and fitted ear anchors")
        region = (ids >= crest) & (ids <= lobe)
        inside = tri[region[tri].all(1)]
        edges = np.column_stack((inside.ravel(), np.roll(inside, -1, axis=1).ravel()))
        # Four fit columns one millimetre apart. Read the halfway columns
        # only after choosing the deformation and confirming its geometry.
        x, y = uv[top]
        columns = np.rint(x - sign * scale * np.arange(-1, 3, 0.5)).astype(int)
        if len(np.unique(columns)) != len(columns):
            return dict(skipped="Insufficient independent columns")
        before = _height(uv, edges, columns)
        trace = _trace(rgb, columns[::2], y, scale)
        gap = (before[::2] - trace) / scale
        lift = np.median(gap)
        if not (0.5 <= lift <= 8 and np.max(abs(gap - lift)) <= 3.5):
            return dict(skipped="No consistent exposed rim above the mesh")

        # Move a small cap of cartilage with a smooth falloff. Preserve the
        # paired landmarks, posterior scalp attachment and all other regions.
        distance = np.linalg.norm(donor[0] - donor[0, top], axis=1)
        field = (1 - _smooth(distance, 2, 11)) * region
        field[[index[k] for k in (flank, lobe, attachment)]] = 0
        moved = field > 0
        local = tri[moved[tri].any(1)]
        original = meshes[:, local]
        for fraction in (1.0, 0.75, 0.5, 0.25):
            amount = float(fraction * min(lift, 3.8))
            dy = amount * field
            # Stay strictly inside the region excluded from hair._Parting.
            sx, sy, sz = (meshes[0, moved] - centre).T
            if not np.all((sy + dy[moved] < 14.5) & (sz < 11.5) & (sz > -30.2)
                          & ((abs(sx) >= 72) | (sz > -13.2))):
                continue
            trial = original.copy()
            trial[..., 1] += dy[local]
            if not _safe(original, trial, donor[:, local]):
                continue
            candidate = meshes[0].copy()
            candidate[:, 1] += dy
            after = _height(project(candidate, camera)[0], edges, columns)
            fit = _errors(before[::2], after[::2], trace)
            if fit["afterPx"] >= fit["beforePx"]:
                continue
            meshes[:, moved, 1] += dy[moved]
            hold = _trace(rgb, columns[1::2], y, scale)
            return dict(liftMm=amount, fit=fit, hold=_errors(before[1::2], after[1::2], hold))
        return dict(skipped="No safe local improvement")

    return dict(
        method="upper-helix/v1",
        right=side("right", -1, 5414, 5440, 5769, 5761),
        left=side("left", 1, 12013, 12044, 12366, 12358),
    )
