"""Sample two stroma colours once, leaving gaze, pupil, limbus and reflections procedural."""

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt, minimum_filter1d

_LUMA = np.array([0.2126, 0.7152, 0.0722])


def _aperture(rgb, polygon, centre, prior):
    margin = int(np.ceil(1.8 * prior))
    ox, oy = np.maximum(np.floor(centre).astype(int) - margin, 0)
    patch = rgb[oy : oy + 2 * margin + 1, ox : ox + 2 * margin + 1]
    image = Image.new("L", patch.shape[1::-1])
    path = np.rint(np.asarray(polygon) - (ox, oy)).astype(int)
    ImageDraw.Draw(image).polygon([tuple(p) for p in path], fill=1)
    # Reject the waterline and most lash roots. Pad even when a lid meets the image edge.
    mask = distance_transform_edt(np.pad(np.asarray(image), 1))[1:-1, 1:-1] > max(1.2, 0.102 * prior)
    y, x = np.indices(mask.shape, dtype=float)
    return patch, mask, x + ox - centre[0], y + oy - centre[1]


def _limbus(luma, mask, x, y, prior, stats):
    # Both outward rises to the sclera must be visible in the same scanline.
    # Stay below the upper lid shadow, above the narrowing lower margin.
    rows = (y[:, 0] > 0.08 * prior) & (y[:, 0] < 0.50 * prior)
    k = max(1, round(0.09 * prior))
    if mask.shape[1] <= 4 * k:
        return None
    ok = minimum_filter1d(mask, 4 * k + 1, axis=1)[:, 2 * k : -2 * k]
    radial = np.hypot(x, y) / prior
    ok &= rows[:, None] & (radial[:, 2 * k : -2 * k] > 0.77) & (radial[:, 2 * k : -2 * k] < 1.25)
    step = luma[:, 3 * k : -k] - luma[:, k : -3 * k]
    broad = luma[:, 4 * k :] - luma[:, : -4 * k]
    edges = []
    valid = rows.copy()
    for sign in (-1, 1):
        dx = x[:, 2 * k : -2 * k]
        good = ok & (sign * dx > 0) & (sign * broad > 18) & (sign * step > 15)
        valid &= good.any(axis=1)
        best = np.where(good, sign * step, -np.inf).argmax(axis=1)
        edges.append(dx[np.arange(len(x)), best])
    stats["pairedRows"] = int(valid.sum())
    if valid.sum() < max(3, 0.6 * rows.sum()):
        return None
    left, right = (e[valid] for e in edges)
    shifts = (right + left) / 2
    radii = np.hypot((right - left) / 2, y[valid, 0])
    offset, radius = np.median(shifts), np.median(radii)
    spread = np.median(abs(radii - radius))
    stats.update(
        radiusPx=round(float(radius), 3),
        radiusMadPx=round(float(spread), 3),
        sampleOffsetPx=round(float(offset), 3),
    )
    if abs(offset) > 0.12 * prior or max(spread, np.median(abs(shifts - offset))) > 0.06 * prior:
        return None
    return offset, radius


def _linear(code):
    c = np.asarray(code) / 255
    return np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)


def _swatch(patch, x, selected, clean, stats):
    keep = selected & clean
    stats.update(candidates=int(selected.sum()), retained=0)
    if not keep.any():
        return None
    # Remaining reflections and stray lashes need not be white or black.
    median = np.median(patch[keep], axis=0)
    mad = np.median(abs(patch[keep] - median), axis=0)
    keep &= np.all(abs(patch - median) <= np.maximum(10.0, 4 * mad), axis=2)
    stats.update(retained=int(keep.sum()), madSrgb=mad.tolist())
    if keep.sum() < max(16, 0.60 * selected.sum()) or max(mad) > 24:
        return None
    if min((keep & (x * side > 0)).sum() for side in (-1, 1)) < 0.2 * keep.sum():
        return None
    colour = np.median(patch[keep], axis=0)
    stats["medianSrgb"] = colour.tolist()
    return colour


def _eye(rgb, polygon, centre, prior, stats):
    patch, mask, x, y = _aperture(rgb, polygon, centre, prior)
    luma = patch @ _LUMA
    fit = _limbus(luma, mask, x, y, prior, stats)
    if fit is None:
        stats["reason"] = "Unreliable paired iris boundaries"
        return None
    offset, radius = fit
    x -= offset
    dist = np.hypot(x, y) / radius
    lower = mask & (y > 0.075 * radius)
    core = luma[lower & (dist < 0.29)]
    white = luma[lower & (dist > 1.15) & (dist < 1.50)]
    if len(core) < 6 or len(white) < 16:
        stats["reason"] = "Insufficient pupil or sclera"
        return None
    dark, light = np.median(core), np.median(white)
    stats.update(pupilLuma=round(float(dark), 2), scleraLuma=round(float(light), 2))
    if not (75 <= light <= 235 and light - dark > 40):
        stats["reason"] = "Insufficient exposure or contrast"
        return None
    clean = (luma > dark + 5) & (luma < light - 10) & (patch.max(axis=2) < 248)
    bands = []
    for key, lo, hi in (("inner", 0.486, 0.614), ("edge", 0.69, 0.81)):
        stats[key] = {}
        colour = _swatch(patch, x, lower & (dist > lo) & (dist < hi), clean, stats[key])
        if colour is None:
            stats["reason"] = "Insufficient reliable " + key + " stroma"
            return None
        bands.append(colour)
    # A bounded scalar exposure estimate, not a white balance or inverse lighting solve.
    # 150 approximates the shaded near-limbus sclera in the procedural eye atlas.
    gain = np.clip(_linear(150) / _linear(light), 0.8, 1.25)
    stats["linearGain"] = round(float(gain), 4)
    c = _linear(bands) * gain
    return np.clip(255 * np.where(c > 0.0031308, 1.055 * c ** (1 / 2.4) - 0.055, 12.92 * c), 0, 255)


def fit_scale(head, camera, palette):
    """Estimate one visible diameter using the fitted projection and both lower limbi."""
    from cast import IRIS_RANGE
    from .fit import ANCHORS, project

    result = dict(method="bilateral-limbus/v1", scale=1.0)
    if palette["fallback"]:
        return dict(result, reason="Unreliable paired iris boundaries")
    eyes = palette["eyes"]
    measured = np.array([e["radiusPx"] for e in eyes])
    spread = np.array([e["radiusMadPx"] for e in eyes])
    # Use the depth of each fitted opening. With a near-frontal portrait
    # the limbus is close to that plane. The radius uses f in pixels and
    # depth in mm. Preserve the original optical axes and pupil size.
    centres = [np.mean([head[k] for k in ANCHORS[name]], axis=0) for name in ("rightIris", "leftIris")]
    with np.errstate(divide="ignore", invalid="ignore"):
        _, depth = project(100.0 * np.asarray(centres), camera)
    if not np.all(np.isfinite(depth) & (depth > 0)):
        return dict(result, reason="Eye opening outside camera")
    predicted = 5.95 * camera["f"] / (1000.0 * depth)
    ratio = measured / predicted
    result.update(observedPx=measured.tolist(), templatePx=predicted.tolist())
    if (
        measured.min() < 12
        or max(spread / measured) > 0.04
        or np.ptp(ratio) > 0.06
        or min(ratio) < 0.80
        or max(ratio) > 1.20
    ):
        return dict(result, reason="Insufficient resolution or inconsistent apparent scale")
    # Do not fit a subpixel discrepancy or a change within the scanline scatter.
    if abs(np.mean(measured - predicted)) <= max(0.75, 2.0 * max(spread)):
        return dict(result, reason="Within sampling uncertainty")
    estimate = float(np.mean(ratio))
    scale = round(float(np.clip(estimate, *IRIS_RANGE)), 4)
    return dict(result, scale=scale, limited=not IRIS_RANGE[0] <= estimate <= IRIS_RANGE[1])


def iris_swatches(rgb, contours, *, fallback_inner, fallback_edge):
    """Use oriented sRGB and validated portrait contours. Preserve the prior on either eye's failure."""
    rgb = np.asarray(rgb)
    if rgb.dtype != np.uint8 or rgb.ndim != 3 or rgb.shape[2] != 3:
        raise ValueError("Expected an oriented 8-bit sRGB portrait")
    colours = np.asarray([fallback_inner, fallback_edge], dtype=float)
    if colours.shape != (2, 3) or not np.all((colours >= 0) & (colours <= 255)):
        raise ValueError("Expected two fallback sRGB triples")
    centres = np.asarray(contours["iris"], dtype=float)
    eyes = contours["eyes"]
    if centres.shape != (2, 2) or len(eyes) != 2 or centres[0, 0] >= centres[1, 0]:
        raise ValueError("Expected two iris centres and apertures from image left to right")
    for vertices in [centres, *eyes]:
        points = np.asarray(vertices, dtype=float)
        if (
            points.ndim != 2
            or points.shape[1] != 2
            or (vertices is not centres and len(points) < 3)
            or not np.all((points >= 0) & (points <= np.subtract(rgb.shape[1::-1], 1)))
        ):
            raise ValueError("Expected finite in-frame eye contours")
    # The rig's 5.95 mm radius at a nominal 63 mm pupil separation sets only the search scale.
    prior = float(np.linalg.norm(centres[1] - centres[0])) * 5.95 / 63
    report = dict(method="bilateral-lower-stroma/v1", priorRadiusPx=round(prior, 3), fallback=True, eyes=[])
    if prior < 10:
        report["reason"] = "Insufficient iris resolution"
    else:
        report["eyes"] = [{}, {}]
        pair = [
            _eye(rgb, polygon, centre, prior, stats)
            for polygon, centre, stats in zip(eyes, centres, report["eyes"])
        ]
        if any(c is None for c in pair):
            report["reason"] = "Both eyes must pass"
        else:
            a, b = [s["radiusPx"] for s in report["eyes"]]
            delta = float(np.max(abs(pair[0] - pair[1])))
            report["maxDifferenceSrgb"] = round(delta, 2)
            if max(a, b) > 1.12 * min(a, b) or delta > 25:
                report["reason"] = "Inconsistent iris radii or colours"
            else:
                colours = np.round(np.mean(pair, axis=0), 1)
                report["fallback"] = False
    report.update(innerSrgb=colours[0].tolist(), edgeSrgb=colours[1].tolist())
    return tuple(report["innerSrgb"]), tuple(report["edgeSrgb"]), report
