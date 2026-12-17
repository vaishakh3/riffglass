"""One optional bind-space correction for near-frontal portraits with closed lips."""

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

from .alar import _fraction
from .diagnostics import _lip_transitions
from .fit import ANCHORS, project


# Sample a 16 mm strip at lip depth, at half-millimetre intervals.
_COLUMNS = np.arange(-8, 8.01, 0.5)


def _observe(rgb, centre, scale):
    """Seek dark troughs with a brighter neighbour one mm above AND below."""
    width, height = np.ceil(scale * np.array([12, 5])).astype(int)
    x, y = np.rint(centre).astype(int)
    if x < width or y < height:
        return None
    area = rgb[y - height : y + height + 1, x - width : x + width + 1]
    if area.shape != (2 * height + 1, 2 * width + 1, 3):
        return None
    # Keep red contrast in the measurement of dark or saturated lips.
    brightness = gaussian_filter(area @ [0.43, 0.44, 0.13], max(0.5, 0.18 * scale))
    rows = np.linspace(-3.5, 3.5, 141)
    grid = np.meshgrid(_COLUMNS * scale + centre[0] - x + width, rows * scale + centre[1] - y + height)
    strip = map_coordinates(brightness, grid[::-1], order=1)
    core = strip[20:-20]
    contrast = np.minimum(strip[40:], strip[:-40]) - core
    best = np.argmax(contrast - 0.5 * (core - core.min(0)), axis=0)
    return rows[best + 20], contrast[best, np.arange(len(best))]


def refine(meshes, index, source, camera, pixels, mark, lift, field):
    """Measure the neutral contact and move its entire lining in every absolute pose."""
    info = dict(method="visible-seam/v1", beforeMm=float(lift), afterMm=float(lift))
    if mark["set"] != "fit" or not mark["visible"] or mark["confidence"] < 0.5:
        return dict(info, skipped="Need a reliable central seam observation")
    centre, z = project(meshes[0, [index[i] for i in ANCHORS["seam"]]].mean(0), camera)
    scale = camera["f"] / (1000 * z)
    if not 2 < scale < 24 or np.linalg.norm(centre - mark["xy"]) > 2.5 * scale:
        return dict(info, skipped="Check mouth scale or central registration")
    strip = _observe(pixels, centre, scale)
    if strip is None:
        return dict(info, skipped="Mouth outside usable crop")

    # Resolve hidden lip edges by reciprocal depth. This grid is independent
    # of the trace used by the 256-column post-fit evaluation.
    xy, depth = project(meshes[0], camera)
    uv = ((xy - centre) / scale + [8, 2.5]) / [0.5, 0.025]
    edge = _lip_transitions(source, index, uv, depth, len(_COLUMNS), 200)
    if edge is None:
        return dict(info, skipped="Missing front-facing lip surface")
    model = (edge.argmax(0) + 0.5) * 0.025 - 2.5
    valid = edge.sum(0) == 1
    observed, contrast = strip
    use = valid & (contrast >= 12)
    info.update(visibleColumns=int(valid.sum()), contrastColumns=int(use.sum()))
    if not valid[15:18].all() or valid.sum() < len(valid) * 0.75:
        return dict(info, skipped="Need a closed neutral mouth")
    if min(use[_COLUMNS < -2].sum(), use[_COLUMNS > 2].sum()) >= 6:
        delta = model[use] - observed[use]
        step = float(np.median(delta))
        info.update(observation="paired-ridges", madMm=float(np.median(abs(delta - step))))
        if info["madMm"] > 0.55:
            return dict(info, skipped="Inconsistent dark ridges")
    else:
        # Low contrast. Register only the three central columns to the
        # visible fit mark rather than guessing the rest of the curve.
        step = float(np.median(model[15:18]) + (centre[1] - mark["xy"][1]) / scale)
        info.update(observation="central-mark")
    if abs(step) > 1.5:
        return dict(info, skipped="Contact too far from the observed seam")

    # Shrink the update with a zero-offset prior. Bound the total existing
    # control and reject a step that would distort a cell in any pose.
    trust = mark["confidence"]
    requested = np.clip(lift + step * trust / (trust + 0.36), -0.6, 0.6)
    info.update(rawMm=step, requestedMm=float(requested))
    if abs(requested - lift) < 1e-8:
        return dict(info, skipped="Already aligned or at the control limit")
    quads = np.asarray([[index[i] for i, _ in face] for face in source["f"]])
    fraction = _fraction(meshes, field * (requested - lift), quads)
    if not fraction:
        return dict(info, skipped="No safe correction across poses")
    after = float(lift + fraction * (requested - lift))
    meshes += field * (after - lift)
    return dict(info, afterMm=after, fraction=fraction)
