"""Regional colour and small-scale relief on the fitted head's bind-space UVs.

These swatches estimate appearance under diffuse front light. They do
not recover physical albedo, shading or pore depth.
No painted eye or lip aperture is ever projected here.
"""

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt
from scipy.spatial import cKDTree

from head import SOURCE
from portrait_map import _slopes
from .texture import CODES, _encode, _LINEAR, _luma, _mean, _raster, _smooth


def skin_ids():
    """Use the same stable order of (geometric vertex, UV) pairs as complexion.face."""
    quads = [SOURCE["f"][i] for i in SOURCE["regions"]["skin"]]
    return np.asarray([i for i, _ in dict.fromkeys(v for quad in quads for v in map(tuple, quad))])


def _samples(rgb, contours):
    """Read skin outside the mouth and eye openings and the dry lip rolls separately."""
    eyes = np.asarray(contours["iris"], float)
    span = np.linalg.norm(eyes[1] - eyes[0])
    if span < 48:
        return {}
    h, w = rgb.shape[:2]
    origin = np.floor(eyes.mean(0) - span * np.array([1.15, 0.48])).clip(0, [w, h]).astype(int)
    end = np.ceil(eyes.mean(0) + span * np.array([1.15, 1.65])).clip(0, [w, h]).astype(int)
    width, height = end - origin
    if min(width, height) < 3:
        return {}
    patch = rgb[origin[1] : end[1], origin[0] : end[0]]
    rows, cols = np.ogrid[:height, :width]
    values = {}

    def mask(ring):
        plane = Image.new("L", (width, height))
        pen = ImageDraw.Draw(plane)
        pen.polygon([tuple(p) for p in np.rint(np.asarray(ring) - origin).astype(int)], fill=1)
        return np.asarray(plane) != 0

    skin = mask(contours["outline"])
    lips = mask(contours["lips"])
    for name in ("eyes", "brows", "nostrils"):
        for shape in contours[name]:
            skin &= ~mask(shape)

    peak = patch.max(2)

    def read(key, sel):
        chosen = patch[sel & (peak < 245) & (peak > 23)]
        if len(chosen) >= max(24, 0.003 * span**2):
            values[key] = np.median(chosen, axis=0)

    for side, (eye, ring) in enumerate(zip(eyes - origin, contours["eyes"])):
        d = distance_transform_edt(~mask(ring)) / span
        band = skin & ~lips & (abs(cols - eye[0]) < 0.145 * span)
        read("lid" + str(side), band & (rows > eye[1]) & (d > 0.048) & (d < 0.14))
        read("arch" + str(side), band & (rows < eye[1]) & (d > 0.068) & (d < 0.125))
    seam = np.asarray(contours["seam"], float) - origin
    if np.all(np.diff(seam[:, 0]) > 0):
        for side, (x, y) in enumerate(seam[[0, -1]]):
            outward = (cols - x) * (2 * side - 1) / span
            strip = (outward > 0.022) & (outward < 0.088) & (abs(rows - y) < 0.051 * span)
            read("corner" + str(side), skin & ~lips & strip)
        level = np.interp(cols, *seam.T)
        middle = abs(cols - seam[:, 0].mean()) < 0.26 * span
        roll = lips & skin & middle & (distance_transform_edt(lips) > 0.024 * span)
        read("upper", roll & (rows < level - 0.027 * span))
        read("lower", roll & (rows > level + 0.027 * span))
    return values


def _roll_target(sample, upper, exposure):
    """Front-light response, in display code values. Exposure acts in linear light."""
    # The key illuminates the lower roll directly. The upper roll is shaded.
    # A dark base loses more colour there. Bound both extrapolations.
    low = 1 - _smooth(sample[0], 106 if upper else 143, 154 if upper else 184)
    if upper:
        response = [0.96 + 0.17 * low, 1.13 + 0.10 * low, 1.25 + 0.09 * low]
    else:
        response = [0.743 + 0.02 * low, 0.69 + 0.15 * low, 0.72 + 0.13 * low]
    target = np.clip(sample * response, 0, 255)
    if exposure:
        return _encode(np.interp(target, np.arange(256), _LINEAR) * (2**exposure))
    return target.round(3)


def _dyes(rgb, contours, anchor, *, exposure=0):
    """Limit the tissue correction to a valid, paired skin measurement."""
    samples = _samples(rgb, contours)
    result, notes = [], {}
    for key in ("upper", "lower", "lid0", "lid1"):
        gain = np.ones(3)
        patch = {}
        if key in samples:
            sample = samples[key]
            patch["medianSrgb"] = sample.tolist()
            if anchor is not None:
                if key.startswith("lid"):
                    relative = sample / np.maximum(8, np.asarray(anchor) * [0.98, 0.96, 1.0])
                    gain = np.clip(relative**2.12, 0.50, 1.08)
                else:
                    patch["targetSrgb"] = _roll_target(sample, key == "upper", exposure).tolist()
        result.append(gain)
        notes[key] = dict(patch, gain=gain.round(5).tolist())
    # Expected display ratios to the broad skin swatch under the front key.
    # The lip corner can lose contrast when transferred as ordinary skin.
    # Allow only darkening there. Limit the cool lift on the warm brow plate.
    for key, response, lo, hi in (
        ("arch", [0.85, 0.81, 0.67], [0.82, 0.85, 1.0], [1.38, 1.38, 1.48]),
        ("corner", [0.97, 0.91, 0.77], 0.48, 1.0),
    ):
        for side in range(2):
            name = key + str(side)
            if anchor is not None and name in samples:
                sample = samples[name]
                relative = sample / np.maximum(8, np.asarray(anchor) * response)
                gain = np.clip(relative**2.12, lo, hi)
                notes[name] = dict(medianSrgb=sample.tolist(), gain=gain.round(5).tolist())
    return np.asarray(result, np.float32), notes


def _lip_balance(albedo, x, sides, gains, notes):
    """Match each dry roll to a guarded swatch of the *transferred* texture.

    A skin-relative correction alone can double the tint in projected
    texels. The dry upper lip faces away from the key, while the lower
    roll catches both diffuse and specular light. Estimate a separate
    diffuse target in the calibration setup for each, retain the existing
    spatial detail and limit amplification in the lower tail.
    """
    for index, (key, field) in enumerate(zip(("upper", "lower"), sides)):
        if "targetSrgb" not in notes[key]:
            continue
        core = (field > 0.82) & (abs(x) < 14)
        if np.count_nonzero(core) < 16:
            continue
        measured = np.median(albedo[core, :3], axis=0)
        target = np.asarray(notes[key]["targetSrgb"])
        old, new = (np.interp(v, np.arange(256), _LINEAR) for v in (measured, target))
        ratio = np.clip(new / np.maximum(old, 0.008), 0.48, 2.4)
        gains[index] = ratio
        notes[key].update(baseSrgb=measured.tolist(), gain=ratio.round(5).tolist())


def _regions(ids, points):
    """Bind lip rings and the distance to each lid to the original skin topology."""
    rings = SOURCE["rings"]
    by_id = {v: p for v, p in zip(ids, points)}
    mask = np.zeros((len(ids), 6), np.float32)
    lip = np.asarray(rings["mouth"])
    depth = np.array([0, 0, 0.18, 0.65, 0.94, 1, 0.89, 0.29])
    # Interpolate across the corners so neighbouring quads share a dye.
    upper = _smooth(np.arange(38), 13, 17) * (1 - _smooth(np.arange(38), 35, 39))
    table = {
        v: [depth[i] * upper[j], depth[i] * (1 - upper[j])]
        for i, row in enumerate(lip)
        for j, v in enumerate(row)
    }
    mask[:, :2] = [table.get(v, (0, 0)) for v in ids]
    for side, name in enumerate(("r-eye", "l-eye")):
        ring = np.array([by_id[i] for i in rings[name][4]])
        split = ring[:, 0].mean()
        y = ring[:, 1].mean()
        # Sample the fitted rim every fraction of a millimetre. Using actual
        # distances avoids discontinuities at duplicate UV vertices.
        nxt = np.roll(ring, -1, axis=0)
        arc = ring + (nxt - ring) * np.linspace(0, 1, 16, endpoint=False)[:, None, None]
        d = cKDTree(arc.reshape(-1, 3)).query(points)[0]
        fall = (1 - _smooth(d, 3.4, 15.8)) * (1 - _smooth(abs(points[:, 0] - split), 9, 21))
        below = _smooth(y - points[:, 1], -1.25, 3.4)
        mask[:, 2 + side] = fall * below
        mask[:, 4] += fall * (1 - below)
        mask[:, 5] += np.exp(-((d / 1.75) ** 2))
    return mask.clip(0, 1)


def _corners(ids, points):
    """Soft ellipsoids along the outer commissures, clear of the two inner rings."""
    lip = SOURCE["rings"]["mouth"]
    result = np.zeros((len(ids), 2), np.float32)
    # Ring 5 reaches the mouth corners at these two columns.
    # Use the fitted distances in mm so a wider mouth moves both patches.
    for side, index in enumerate((37, 15)):
        center = points[ids == lip[5][index]][0]
        distance = np.linalg.norm((points - center) / [12, 7.5, 9], axis=1)
        result[:, side] = 1 - _smooth(distance, 0.15, 1.0)
    result[np.isin(ids, lip[:2])] = 0
    return result


def _chart(face, coverage):
    points = np.asarray(face["positions"]) * 100
    ids = skin_ids()
    if len(points) != len(ids):
        raise ValueError("Expected the fixed facial topology")
    weights = (_regions(ids, points), _corners(ids, points))
    fields = np.column_stack((points, *weights)).astype(np.float32)
    chart = np.zeros((*coverage.shape, fields.shape[1]), dtype=np.float32)
    tri = face["triangles"]
    uv = face["uv"] * coverage.shape[::-1] - 0.5
    for x, y, i, w in _raster(uv, tri, coverage.shape):
        chart[y, x] = np.einsum("ni,nij->nj", w, fields[tri[i]])
    return np.moveaxis(chart, 2, 0)


def _relief(albedo, coverage, xyz):
    """Infer only a narrow band of fine relief. Keep freckles and film out of the height."""
    valid = coverage == CODES["observed"]
    strength = np.zeros_like(coverage, np.float32)
    if not np.any(valid):
        return strength, strength, strength
    r = max(0.6, min(coverage.shape) / 1024)
    dist = distance_transform_edt(np.pad(valid, 1))[1:-1, 1:-1]
    confidence = _smooth(dist.astype(np.float32), 1, 5 * r)
    observed = valid.astype(np.float32)
    rgb = _LINEAR[albedo[..., :3]]
    luma = np.log(np.maximum(_luma(rgb), 1e-4))
    warm = np.log(np.maximum(rgb[..., 0], 1e-4)) - np.log(np.maximum(rgb[..., 2], 1e-4))
    scale = 2.4 * r
    variation = np.abs(warm - _mean(warm, observed, scale))
    detail = _mean(luma, observed, 0.67 * r) - _mean(luma, observed, scale)
    weight = confidence * (1 - _smooth(variation, 0.05, 0.20))
    weight *= 1 - _smooth(abs(detail), 0.08, 0.19)
    height = np.clip(0.175 * detail, -0.020, 0.020) * weight
    # A 512px atlas has twice the typical sample spacing. Express the
    # confidence thresholds relative to chart resolution, keep physical slopes.
    ratio = 1024 / min(coverage.shape)
    mask, u, v = _slopes(*(plane / ratio for plane in xyz), height / ratio)
    blend = mask * confidence
    return height, np.clip(blend * u, -0.14, 0.14), np.clip(blend * v, -0.14, 0.14)


def _lid_balance(pigment, fields, rim, notes, exposure):
    """Fit a bounded diffuse target after blending the source and donor pigment.

    A single correction relative to skin leaves the trough too warm on
    light skin. Estimate the residual on the actual blend, outside the wet
    margin. The front-light response acts in display values as for lips.
    """
    for side, field in enumerate(fields):
        patch = notes["lid" + str(side)]
        core = (field > 0.88) & (rim < 0.28)
        if "medianSrgb" not in patch or core.sum() < 16:
            continue
        measured = np.median(pigment[core], axis=0)
        target = np.array(patch["medianSrgb"]) * [0.75, 0.73, 0.69]
        desired = np.interp(target, np.arange(256), _LINEAR) * (2**exposure)
        gain = (desired / np.maximum(0.008, measured)).clip(0.74, 1.28)
        pigment *= 1 + (field * (1 - rim))[:, None] * (gain - 1)
        patch.update(
            baseLinear=measured.round(6).tolist(),
            targetLinear=desired.round(6).tolist(),
            balance=gain.round(5).tolist(),
        )


def _shade(pigment, notes, x, arch, c0, c1):
    for name, influence in (
        ("arch0", arch * (x < 0)),
        ("arch1", arch * (x >= 0)),
        ("corner0", c0),
        ("corner1", c1),
    ):
        if name in notes:
            pigment *= 1 + influence[:, None] * (np.asarray(notes[name]["gain"], np.float32) - 1)


def finish(face, coverage, rgb, contours, anchor, *, exposure=0):
    """Bake the regional finish once. Return provenance without changing coverage."""
    gains, notes = _dyes(rgb, contours, anchor, exposure=exposure)
    x, y, z, top, bottom, left, right, brow, rim, c0, c1 = _chart(face, coverage)
    # The shadow hint in the legacy lid margin is already dark. Taper
    # the correction there. The blink remains the original lining.
    lid = (left + right).clip(0, 1)
    roll = top + bottom
    albedo = face["texture"]
    _lip_balance(albedo, x, (top, bottom), gains, notes)
    height, u, v = _relief(albedo, coverage, (x, y, z))
    normal = face["normalMap"]
    edit = (u != 0) | (v != 0)
    n = normal[edit].astype(np.float32) - 127.5
    n /= np.maximum(1, n[:, 2:])
    n[:, :2] += np.stack([u[edit], v[edit]], axis=1) / face["normalScale"]
    n /= np.linalg.norm(n, axis=1, keepdims=True)
    normal[edit] = np.rint(127.5 * (1 + n))

    region = (roll + lid + brow + rim) > 0
    wet = face["surface"][:, :, 1]
    light = np.clip(1 - 0.62 * rim, 0, 1)
    # Broad lower-lid tissue and the wet margin should not reflect like
    # a single clear strip. Break the film at the fine observed valleys.
    diff = 20 * lid * light + 10 * brow + 24 * bottom + 4 * top
    diff += -np.clip(300 * height, -5, 5)
    active = region | (height != 0)
    wet[active] = np.rint((wet[active] + diff[active]).clip(73, 181))

    # Keep the corner correction out of the wetness and normal maps.
    region |= (c0 + c1) > 0
    pigment = _LINEAR[albedo[region, :3]]
    glaze = np.column_stack([a[region] for a in (top, bottom, left * light, right * light)])
    pigment *= 1 + glaze @ (gains - 1)
    # The stock brow plate is warmer and darker than the skin in all
    # three source views. Restore the lighter dermis behind moving lashes.
    pigment *= 1 + (brow * light)[region, None] * np.array([-0.015, 0.33, 0.48], np.float32)
    pigment *= 1 - rim[region, None] * np.array([0.16, 0.18, 0.12], np.float32)
    _shade(pigment, notes, x[region], (brow * light)[region], c0[region], c1[region])
    if anchor is not None:
        _lid_balance(pigment, (left[region], right[region]), rim[region], notes, exposure)
    albedo[region, :3] = _encode(pigment)
    return dict(
        method="regional-film/v3",
        patches=notes,
        normalTexels=int(edit.sum()),
        maxHeightMicrons=round(1000 * float(abs(height).max()), 2),
        lipTexels=int(np.count_nonzero(roll)),
        lowerLidTexels=int(np.count_nonzero(lid)),
    )
