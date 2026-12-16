"""Prepare compact hair guide data outside Blender, before any glTF remeshing."""

import numpy as np


def _blender(values, scale=1.0):
    return np.asarray(values[:, [0, 2, 1]] * (scale * np.array([1.0, -1.0, 1.0])), dtype="<f4")


def write_guides(path, primitives):
    """Save the authored hair grids, plus separate centrelines for its wisps."""
    items = {p["name"]: p for p in primitives}
    body, fly = items["HairSections"], items["HairWisps"]
    # Each grid has lanes across the comb, samples along the comb.
    # 0 = scalp, 1 = crown sections, 2 = temple curls, 3 = coil, 4 = coil folds,
    # 5 = crossing fold, 6 = the two front sweeps.
    layout = [(0, 28, 30), (0, 25, 30), (0, 17, 30)] * 2 + [(1, 5, 18)] * 38
    layout += [(2, 5, 27)] * 2 + [(3, 17, 21)] * 4 + [(4, 7, 27)] * 9 + [(5, 8, 31)] + [(6, 7, 29)] * 2
    start = face = 0
    for _, m, k in layout:
        end = face + 2 * (m - 1) * (k - 1)
        index = body["triangles"][face:end]
        if len(index) != end - face or index.min() != start or index.max() != start + m * k - 1:
            raise ValueError("The authored section layout has changed")
        start += m * k
        face = end
    if start != len(body["positions"]) or face != len(body["triangles"]):
        raise ValueError("Unassigned guide vertices")
    # Unmerged tapered ribbons have two lanes. Their lengths vary with the curl.
    guide, lengths = [], []
    pos = _blender(fly["positions"], 0.1)
    start = face = 0
    while start < len(pos):
        k = int(fly["triangles"][face].max()) - start
        end = face + 2 * (k - 1)
        index = fly["triangles"][face:end]
        if k < 2 or index.min() != start or index.max() != start + 2 * k - 1:
            raise ValueError("The authored wisp layout has changed")
        guide.append(pos[start : start + 2 * k].reshape(2, k, 3).mean(axis=0))
        lengths.append(k)
        start += 2 * k
        face = end
    if start != len(pos) or face != len(fly["triangles"]):
        raise ValueError("Unassigned wisp vertices")
    # The two stock grooms predate explicit comb metadata.
    groom = body.get("groom")
    extra = {"groom": np.array(groom)} if groom in ("mara", "textured", "ponytail", "loose-knot") else {}
    if body.get("closedBrush"):
        extra["closedBrush"] = np.array(True)
    np.savez(
        path,
        grids=np.array(layout, dtype="<i4"),
        xyz=_blender(body["positions"], 0.1),
        normals=_blender(body["normals"]),
        fibres=np.concatenate(guide),
        counts=np.array(lengths, dtype="<i4"),
        **extra,
    )
