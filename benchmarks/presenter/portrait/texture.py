"""Single-view facial pigment estimate for an already fitted portrait.

Inputs use pixel centres and the presenter's upper-left glTF UV convention.
No image files, source pixels, or view-dependent layers are needed at runtime.
"""

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt, gaussian_filter


# Coverage describes pigment provenance, not recovered geometry. Intermediate
# codes reserved for synthesis are never written by this single-view method.
CODES = {"observed": 255, "interpolated": 64, "mirrored": 192, "procedural": 0, "uncertain": 128}
_SRGB = np.arange(256, dtype=np.float32) / 255
_LINEAR = np.where(_SRGB <= 0.04045, _SRGB / 12.92, ((_SRGB + 0.055) / 1.055) ** 2.4)


def _encode(rgb):
    rgb = rgb.clip(0, 1)
    encoded = np.where(rgb <= 0.0031308, 12.92 * rgb, 1.055 * rgb ** (1 / 2.4) - 0.055)
    return np.rint(encoded * 255).astype(np.uint8)


def _smooth(x, a, b):
    t = ((x - a) / (b - a)).clip(0, 1)
    return t * t * (3 - 2 * t)


def _luma(c):
    return c[..., 0] * 0.2126 + c[..., 1] * 0.7152 + c[..., 2] * 0.0722


def _cross(a, b):
    return a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]


def _raster(points, tris, shape):
    """Yield integer centres, primitive indices and affine barycentrics in bounded batches."""
    corners = points[tris]
    low = np.ceil(corners.min(1)).clip(0, shape[::-1]).astype(np.int64)
    high = np.floor(corners.max(1)).clip(-1, np.subtract(shape[::-1], 1)).astype(np.int64)
    count = np.maximum(high - low + 1, 0)
    a, b, c = corners.transpose(1, 0, 2)
    ab, ac = b - a, c - a
    det = _cross(ab, ac)
    sizes = count.prod(axis=1)
    sizes[np.abs(det) < 1e-12] = 0
    ends = sizes.cumsum()
    for block in range(0, ends[-1], 32768):
        steps = np.arange(block, min(block + 32768, ends[-1]))
        i = np.searchsorted(ends, steps, side="right")
        s = steps - (ends[i] - sizes[i])
        x = low[i, 0] + s % count[i, 0]
        y = low[i, 1] + s // count[i, 0]
        p = np.column_stack((x, y)) - a[i]
        j = _cross(p, ac[i]) / det[i]
        k = _cross(ab[i], p) / det[i]
        inside = (j >= -1e-7) & (k >= -1e-7) & (j + k <= 1.0000001)
        yield x[inside], y[inside], i[inside], np.column_stack((1 - j - k, j, k))[inside]


def _regions(shape, features, *, orbital=False):
    """Exclude background, hair, eye, nostril and mouth interior from all estimates."""

    def path(p, closed=True):
        v = np.asarray(p, dtype=float)
        if (
            v.ndim != 2
            or v.shape[1] != 2
            or len(v) < (3 if closed else 2)
            or not np.isfinite(v).all()
            or (v < 0).any()
            or (v >= shape[::-1]).any()
        ):
            raise ValueError("Expected finite in-frame pixel landmarks")
        return v

    iris = path(features["iris"], False)
    span = np.linalg.norm(iris[-1] - iris[0])
    if len(iris) != 2 or span < 2:
        raise ValueError("Expected two distinct iris centres")
    outline = path(features["outline"])
    origin = np.floor(outline.min(0)).astype(int)
    extent = np.ceil(outline.max(0)).astype(int) - origin + 1

    def distance(groups, *, line=False, inside=False):
        ink = Image.new("L", tuple(extent))
        draw = ImageDraw.Draw(ink)
        for p in groups:
            vertices = list(map(tuple, np.rint(path(p, not line) - origin).astype(int)))
            if line:
                draw.line(vertices, fill=1)
            else:
                draw.polygon(vertices, fill=1)
        mask = np.asarray(ink) == int(inside)
        # Pad closed outlines so every edge has a finite exterior distance.
        padded = np.pad(mask, 1, constant_values=not inside)
        return distance_transform_edt(padded)[1:-1, 1:-1].astype(np.float32) / span

    face = _smooth(distance([outline], inside=True), 0.049, 0.157)
    face *= _smooth(distance([features["hairline"]], line=True), 0.119, 0.230)
    guard = (0.036, 0.081) if orbital else (0.088, 0.154)
    for name, near, far in (("eyes", *guard), ("brows", 0.022, 0.067), ("nostrils", 0.008, 0.037)):
        if len(features[name]) != 2:
            raise ValueError("Expected two polygons for " + name)
        face *= _smooth(distance(features[name]), near, far)
    seam = distance([features["seam"]], line=True)
    face *= _smooth(seam, 0.008, 0.033)
    lip = distance([features["lips"]], inside=True)
    # The lip border and lower labial roll have larger projection errors
    # than the flat cheek. Ease back into the rig's existing vermilion there.
    border = lip + distance([features["lips"]])
    face *= 0.095 + 0.905 * _smooth(border, 0, 0.066)
    # Separate the two illumination estimates without a hard border in the pigment.
    return origin, span, face, _smooth(lip, 0, 0.019)


def _mean(field, weight, sigma):
    """Normalized convolution excludes invalid samples from both sides of each edge."""
    total = gaussian_filter(weight, sigma)
    return gaussian_filter(field * weight, sigma) / np.maximum(total, 1e-6)


def _detail(y, chroma, neutral, fine, weight, lips, span, spec):
    """Bounded, source-locked pigment variation at a fraction of eye spacing."""
    # Difference of log channels cancels achromatic exposure. Brown marks
    # absorb more blue than red. Require both a dark spot and a local rise in
    # log(R/B) before restoring contrast that a broad diffuse lobe can wash out.
    small = max(0.7, span * 0.0045)
    skin = weight * (1 - lips)
    warm = chroma[..., 0] - chroma[..., 2]
    absorption = _mean(warm, skin, small) - _mean(warm, skin, max(0.85, 0.026 * span))
    dark = fine - _mean(y, skin, small)
    brown = _smooth(absorption, 0.01, 0.105) * _smooth(dark, 0.009, 0.065)
    # Bound the gain on strong individual moles, crease edges and highlights.
    brown *= (1 - _smooth(dark, 0.18, 0.48)) * (1 - _smooth(fine - y, 0.24, 0.68))
    brown *= (1 - spec) * (1 - lips) * _smooth(weight, 0.25, 0.95)
    mark = brown * np.minimum(0.145, 1.01 * np.maximum(0, dark))
    out = -mark[..., None] * np.array([0.79, 1.07, 1.18], np.float32)

    # A second spectral difference favors local green absorption without
    # painting the source's key direction into the skin. Keep it low frequency
    # and small relative to the skin swatch, including in a desaturated input.
    r, g, b = (chroma - neutral).transpose(2, 0, 1)
    blush = _mean(r - 2 * g + b, skin, max(1.1, span * 0.026))
    blush = np.clip(blush, -0.05, 0.132) * (1 - lips) * (1 - spec)
    out += blush[..., None] * np.array([0.395, -0.25, -0.06], np.float32)
    # Vermilion is excluded from both skin estimates. Retain small furrows
    # without adding the wet specular maximum or a second painted seam.
    groove = y - fine
    out += (lips * groove.clip(-0.195, 0.07) * 0.57)[..., None]
    out += lips[..., None] * np.array([0.064, -0.017, 0.015], np.float32)
    return out


def _pigment(image, face, lips, span, anchor, *, pigment_detail=False):
    """Approximate intrinsic colour. Absolute reflectance is underdetermined from one view."""
    linear = _LINEAR[image]
    y = np.log(np.maximum(_luma(linear), 1e-4))
    chroma = np.log(np.maximum(linear, 1e-4)) - y[..., None]
    sat = image.max(-1)
    support = (face > 0.65) & (lips == 0) & (y > -4.5) & (sat < 253)
    if not support.any():
        return np.zeros_like(linear), np.zeros_like(face)
    middle = np.median(y[support])
    neutral = np.median(chroma[support], axis=0)

    # Estimate light on skin and vermilion independently. A one-pass robust
    # reweight keeps a small dark freckle from producing a bright halo.
    good = _smooth(y - middle, -2.45, -1.70) * (1 - _smooth(sat.astype(np.float32), 242, 253))
    fine = np.zeros_like(y)
    base = np.zeros_like(y)
    for mix in (1 - lips, lips):
        w = face * mix * good
        sigma = max(0.85, 0.026 * span)
        close = _mean(y, w, sigma)
        w *= 1 / (1 + ((y - close) / 0.245) ** 2)
        fine += mix * _mean(y, w, sigma)
        base += mix * _mean(y, w, 2.3 * sigma)

    # Achromatic, locally bright reflections and broad shadow receive less
    # confidence. Keep dark fine detail even inside a shadow on a raised cheek.
    bright = _smooth(y - middle, 0.13, 0.56)
    pale = _smooth(chroma[..., 2] - neutral[2], 0.04, 0.36)
    spec = bright * pale * (1 - lips)
    confidence = face * good * _smooth(base - middle, -1.24, -0.65)
    # Smooth the confidence (never the pigment) to avoid exposing the
    # procedural pore grid in isolated holes across a broad highlight.
    confidence *= 1 - 0.83 * _mean(spec, face * good, max(0.7, 0.009 * span))
    delta = y - fine
    detail = 0.89 * np.minimum(delta, 0).clip(-1.28, 0)
    detail += 0.37 * np.maximum(delta, 0).clip(0, 0.16)
    detail += 0.39 * (fine - base).clip(-0.26, 0.12)
    detail *= (1 - 0.74 * spec) * (1 - 0.24 * lips)
    detail += lips * (0.63 * (base - middle)).clip(-0.93, -0.24)

    # The procedural swatch anchors global exposure, preserving camera-relative
    # chroma, local redness, and the source's unequal left and right marks.
    ref = np.log(np.maximum(anchor, 1e-4))
    bias = 0.40 * (neutral - (ref - np.log(max(_luma(anchor), 1e-4)))).clip(-0.20, 0.22)
    variation = (chroma - neutral).clip(-0.42, 0.44)
    variation *= (0.78 - 0.72 * spec)[..., None]
    if pigment_detail:
        variation += _detail(y, chroma, neutral, fine, face * good, lips, span, spec)
    colour = np.exp(ref + bias + detail[..., None] + variation)
    return colour, confidence


def _project(xy, depth, uv, tris, span):
    """Inverse-depth planes for visibility. Use an eye-spacing prior only for grazing fade."""
    a, b, c = xy[tris].transpose(1, 0, 2)
    za, zb, zc = (1 / depth[tris]).T
    u, v = b - a, c - a
    det = _cross(u, v)
    g = np.column_stack(
        ((zb - za) * v[:, 1] - (zc - za) * u[:, 1], (zc - za) * u[:, 0] - (zb - za) * v[:, 0])
    )
    g /= np.where(abs(det) > 1e-12, det, 1)[:, None]
    # The portrait triangles are CCW seen from outside. Screen y increases down.
    # 63 mm is a rough adult interocular spacing, never used for projection or depth.
    focal = span * np.median(depth) / 0.063
    slope = np.linalg.norm(g, axis=1) * focal * depth[tris].mean(1)
    facing = (det < -1e-12) * _smooth(1 / np.hypot(slope, 1), 0.15, 0.47)
    a, b, c = uv[tris].transpose(1, 0, 2)
    area = abs(_cross(b - a, c - a))
    footprint = np.sqrt(abs(det) / np.maximum(area, 1e-12))
    return g, facing, footprint


def _front(xy, depth, tris, shape):
    """Keep the nearest surface in camera space, including folds on the same chart."""
    inv = 1 / depth[tris]
    front = np.zeros(shape, dtype=np.float32)
    for x, y, i, w in _raster(xy, tris, shape):
        z = np.einsum("ij,ij->i", inv[i], w)
        np.maximum.at(front, (y, x), z)
    return front


def _fetch(x, y, inv, slopes, front, source, weight):
    """Depth-check each bilinear tap on its own ray before mixing, including sub-pixel edges."""
    px, py = np.floor(x).astype(int), np.floor(y).astype(int)
    dx, dy = x - px, y - py
    signal = np.zeros((len(x), 3), dtype=np.float32)
    total = np.zeros(len(x), dtype=np.float32)
    visible = np.zeros_like(total)
    for i, a in enumerate((1 - dx, dx)):
        for j, b in enumerate((1 - dy, dy)):
            ix = (px + i).clip(0, front.shape[1] - 1)
            iy = (py + j).clip(0, front.shape[0] - 1)
            estimate = inv + slopes[:, 0] * (i - dx) + slopes[:, 1] * (j - dy)
            nearest = front[iy, ix]
            # |1/a - 1/b| in metres. Tight tolerance for vertex precision and smooth slopes.
            seen = abs(nearest - estimate) <= 0.00024 * nearest * estimate
            tap = (a * b * seen).astype(np.float32)
            visible += tap
            w = tap * weight[iy, ix]
            total += w
            signal += w[:, None] * source[iy, ix]
    return signal, total, visible


def transfer(rgb, xy, depth, uv, tris, fallback, features, *, pigment_detail=False, orbital=False):
    """Return a bind-pose RGB(A) atlas, uint8 origin map, and JSON-compatible counts.

    XY coordinates are projected source pixel centres, depth is positive
    camera Z in metres, and the atlas uses complexion.paint's UVs, winding
    and layout. All unobserved or rejected pixels retain fallback verbatim.
    """
    rgb, fallback = np.asarray(rgb), np.asarray(fallback)
    xy, depth, uv = (np.asarray(a, dtype=float) for a in (xy, depth, uv))
    tris = np.asarray(tris)
    for im, channels in ((rgb, (3,)), (fallback, (3, 4))):
        if im.dtype != np.uint8 or im.ndim != 3 or im.shape[-1] not in channels or not im.size:
            raise ValueError("Expected nonempty uint8 source RGB and atlas RGB(A)")
    if (
        depth.ndim != 1
        or not depth.size
        or np.any(depth <= 0)
        or xy.shape != (depth.size, 2)
        or uv.shape != xy.shape
        or not all(np.isfinite(a).all() for a in (xy, depth, uv))
        or np.any((uv < 0) | (uv > 1))
    ):
        raise ValueError("Expected finite projection with positive depth and UVs in [0,1]")
    if (
        tris.ndim != 2
        or tris.shape[1] != 3
        or tris.dtype.kind not in "iu"
        or not tris.size
        or tris.min() < 0
        or tris.max() >= depth.size
    ):
        raise ValueError("Expected valid integer triangle indices")

    origin, span, mask, lips = _regions(rgb.shape[:2], features, orbital=orbital)
    x0, y0 = origin
    crop = rgb[y0 : y0 + mask.shape[0], x0 : x0 + mask.shape[1]]
    anchor = np.percentile(fallback[::4, ::4, :3], 65, axis=(0, 1)).astype(np.uint8)
    pigment, confidence = _pigment(
        crop, mask, lips, span, _LINEAR[anchor], pigment_detail=pigment_detail
    )
    del mask, lips

    xy = xy - origin
    atlas = uv * fallback.shape[1::-1] - 0.5
    slopes, facing, footprint = _project(xy, depth, atlas, tris, span)
    front = _front(xy, depth, tris, confidence.shape)
    # UV barycentrics are object-space barycentrics. Homogeneous interpolation
    # is essential near the nose and on lips, where depths can differ appreciably.
    homogeneous = np.column_stack((xy * depth[:, None], depth))[tris]
    colour = fallback.copy()
    coverage = np.zeros(fallback.shape[:2], dtype=np.uint8)
    mapped = np.zeros_like(coverage, dtype=bool)
    visible_mask = np.zeros_like(mapped)
    score_map = np.zeros_like(coverage, dtype=np.float32)
    origin_id = np.zeros_like(coverage, dtype=np.int32)
    signal_map = np.zeros(coverage.shape + (3,), dtype=np.float32)
    for u, v, i, w in _raster(atlas, tris, coverage.shape):
        mapped[v, u] = True
        active = facing[i] > 0
        if not active.any():
            continue
        u, v, i, w = (a[active] for a in (u, v, i, w))
        x, y, d = np.einsum("ij,ijk->ik", w, homogeneous[i]).T
        x /= d
        y /= d
        inside = (x >= 0) & (x < front.shape[1] - 1) & (y >= 0) & (y < front.shape[0] - 1)
        if not inside.any():
            continue
        u, v, i, x, y, d = (a[inside] for a in (u, v, i, x, y, d))
        signal, total, visible = _fetch(x, y, 1 / d, slopes[i], front, pigment, confidence)
        visible_mask[v, u] = visible > 0.5
        gain = facing[i] * _smooth(visible, 0.30, 0.80)
        score = total * gain
        keep = score >= 0.02
        u, v = u[keep], v[keep]
        score_map[v, u] = score[keep]
        origin_id[v, u] = i[keep]
        signal_map[v, u] = signal[keep] * gain[keep, None]

    # Confidence can change sharply across grazing triangles or the lower lip
    # roll. Attenuate these transitions on the UV chart, without ever admitting
    # a sample that failed visibility, displacing pigment or softening a mole.
    neighborhood = gaussian_filter(score_map, max(0.7, min(coverage.shape) / 235))
    edge = _smooth(neighborhood, 0.055, 0.92)
    for start in range(0, coverage.shape[0], 32):
        rows = slice(start, start + 32)
        score = score_map[rows]
        target = np.minimum(score, edge[rows])
        keep = target >= 0.02
        local = target[keep, None]
        signal = signal_map[rows][keep] * (local / score[keep, None])
        base = _LINEAR[fallback[rows][keep, :3]]
        block, labels = colour[rows], coverage[rows]
        block[keep, :3] = _encode(signal + (1 - local) * base)
        labels[keep] = np.where(target[keep] >= 0.72, CODES["observed"], CODES["uncertain"])
    by_triangle = np.bincount(origin_id[coverage > 0], minlength=len(tris))
    counts = {name: int(np.count_nonzero(coverage == code)) for name, code in CODES.items()}
    domain = int(mapped.sum())
    ordered = np.argsort(footprint)
    cumulative = by_triangle[ordered].cumsum()
    scales = []
    if cumulative[-1]:
        scales = [
            round(float(footprint[ordered[np.searchsorted(cumulative, q * cumulative[-1])]]), 4)
            for q in (0.05, 0.5, 0.95)
        ]
    report = dict(
        codes=CODES.copy(),
        counts=counts,
        atlasTexels=coverage.size,
        mappedTexels=domain,
        visibleTexelsInCrop=int(visible_mask.sum()),
        anchorRGB=anchor.tolist(),
        observedFractionOfMapped=round(counts["observed"] / domain, 6) if domain else 0.0,
        sourcePixelsPerTexelP05P50P95=scales,
    )
    if orbital:
        report["eyeGuardFraction"] = [0.036, 0.081]
    if pigment_detail:
        report["pigmentDetail"] = True
    return colour, coverage, report


def _jacobian(xy, depth, uv, tris, coverage):
    """The two principal rates of change of source pixels per atlas texel."""
    atlas = uv * coverage.shape[::-1] - 0.5
    corners = atlas[tris]
    edges = corners[:, 1:] - corners[:, :1]
    valid = np.abs(_cross(edges[:, 0], edges[:, 1])) > 1e-12
    h = np.column_stack((xy * depth[:, None], depth))[tris]
    gradient = np.zeros((len(tris), 2, 3), dtype=float)
    gradient[valid] = np.linalg.solve(edges[valid], h[valid, 1:] - h[valid, :1])
    axes = np.zeros(coverage.shape + (2,), dtype=np.float32)

    for u, v, i, w in _raster(atlas, tris, coverage.shape):
        keep = coverage[v, u] != CODES["procedural"]
        if not keep.any():
            continue
        i = i[keep]
        point = np.einsum("ij,ijk->ik", w[keep], h[i])
        z = point[:, None, 2:]
        # Differentiate the homogeneous divide at each retained texel. A
        # triangle-wide scale estimate misses local distortion at grazing angles.
        g = gradient[i]
        jacobian = (g[:, :, :2] - g[:, :, 2:] * (point[:, None, :2] / z)) / z
        axes[v[keep], u[keep]] = np.linalg.svd(jacobian, compute_uv=False)
    return axes


def distortion(xy, depth, uv, tris, coverage):
    """Optional chart audit for the same projection, UVs and mask used by transfer.

    Report projected anisotropy rather than an error in recovered facial shape.
    The review flags are heuristics for this frontal portrait, never bake gates.
    """
    xy, depth, uv = (np.asarray(a, dtype=float) for a in (xy, depth, uv))
    tris, coverage = np.asarray(tris), np.asarray(coverage)
    if (
        coverage.ndim != 2
        or coverage.dtype != np.uint8
        or not coverage.size
        or not np.isin(coverage, [CODES[k] for k in ("observed", "uncertain", "procedural")]).all()
    ):
        raise ValueError("Expected an unmodified single-view coverage map")
    if (
        depth.ndim != 1
        or xy.shape != (depth.size, 2)
        or uv.shape != xy.shape
        or np.any(depth <= 0)
        or not all(np.isfinite(a).all() for a in (xy, depth, uv))
        or tris.ndim != 2
        or tris.shape[1] != 3
        or tris.dtype.kind not in "iu"
        or not tris.size
        or tris.min() < 0
        or tris.max() >= depth.size
    ):
        raise ValueError("Expected the original finite projection and triangle indices")

    axes = _jacobian(xy, depth, uv, tris, coverage)

    def summary(values):
        if not values.size:
            return []
        return [round(float(v), 4) for v in np.percentile(values, (5, 50, 95, 99, 100))]

    result = dict(percentiles=[5, 50, 95, 99, 100], ratioThreshold=4)
    for name, limit in (("observed", 0.01), ("uncertain", 0.05)):
        axes_here = axes[coverage == CODES[name]]
        good = np.isfinite(axes_here).all(axis=1) & (axes_here[:, 1] > 1e-8)
        invalid = int(len(axes_here) - good.sum())
        major, minor = axes_here[good].T
        ratio = major / minor
        above = int(np.count_nonzero(ratio > result["ratioThreshold"]))
        fraction = above / len(ratio) if len(ratio) else 0.0
        result[name] = dict(
            samples=len(axes_here),
            invalid=invalid,
            majorPixelsPerTexel=summary(major),
            minorPixelsPerTexel=summary(minor),
            anisotropy=summary(ratio),
            aboveThreshold=above,
            fractionAbove=round(fraction, 6),
            reviewAboveFraction=limit,
            review=bool(invalid or fraction > limit),
        )
    return result
