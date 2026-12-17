"""Record fit and withheld errors separately. Neither is a human-realism score."""

import numpy as np
from PIL import Image, ImageDraw

from lid_rings import SEAMS
from .fit import ANCHORS, BOW_LIMITS, project, _basis, _samples, _support


def geometry(pair, source):
    before, after = pair
    ranks = {i: j for j, i in enumerate(before)}
    q = np.asarray([[ranks[i] for i, _ in f] for f in source["f"]])
    tri = q[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)

    def normal(head):
        t = np.array([head[i] for i in ranks])[tri] * 100
        return np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])

    a, b = normal(before), normal(after)
    neck = max(100 * np.linalg.norm(after[i] - before[i]) for i in source["neck"])
    v = (a * b).sum(1) / (a * a).sum(1)
    if not np.isfinite(v).all() or v.min() < 0.25 or v.max() > 3.0 or neck > 1e-8:
        raise ValueError(
            "Portrait deformation would collapse, fold or stretch the template. Check landmarks."
        )
    return dict(
        minProjectedAreaRatio=float(v.min()),
        maxProjectedAreaRatio=float(v.max()),
        triangles=len(v),
        neckShiftMm=float(neck),
    )


def _boundary(a, b, *, grid=None):
    """Symmetric contour distance in oriented pixels, with raster overlap."""
    from scipy.spatial import cKDTree

    def sample(p):
        ring = np.vstack((p, p[0]))
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(ring, axis=0), axis=1))]
        t = np.linspace(0, arc[-1], 2048, endpoint=False)
        return np.column_stack([np.interp(t, arc, x) for x in ring.T])

    u, v = sample(a), sample(b)
    distance = np.r_[cKDTree(u).query(v)[0], cKDTree(v).query(u)[0]]
    # Bound allocations even for a poor trace on an 8 MP source. Use the
    # same grid for the reference, broad and fitted polygons.
    points = np.vstack((a, b)) if grid is None else grid
    origin = np.floor(points.min(axis=0))
    size = np.ceil(points.max(axis=0)) - origin + 1
    scale = min(8.0, 2048.0 / size.max())

    def mask(p):
        image = Image.new("1", tuple(np.ceil(scale * size).astype(int)))
        ImageDraw.Draw(image).polygon(list(map(tuple, (p - origin) * scale)), fill=1)
        return np.asarray(image)

    left, right = mask(a), mask(b)
    return dict(
        meanPx=float(distance.mean()),
        p95Px=float(np.quantile(distance, 0.95)),
        iou=float(np.sum(left & right) / np.sum(left | right)),
        rasterScale=float(scale),
    )


def _vermilion(ann, source, template, cam, names, p2):
    """Post-fit ablation of the local lip controls against the hand trace."""
    points = ann["points"]
    observed = {k for k, p in points.items() if p["set"] == "fit" and p["visible"] and p["confidence"] > 0}
    keys = list(template)
    index = {i: k for k, i in enumerate(keys)}
    q = 100 * np.array(list(template.values()))
    _, fields = _basis(q, *_support(q, keys, source))
    inner, outer = [[index[i] for i in row] for row in source["rings"]["mouth"][-2:]]
    trace = np.asarray(ann["contours"]["lips"], dtype=float)

    def contour(values):
        mesh = q + fields @ values
        # complexion.py's pigment weight is 0.643 on the penultimate
        # and 0.214 on the outer ring. Project the 0.5 crossings in 3D.
        rim = (2 * mesh[inner] + mesh[outer]) / 3
        return project(rim, cam)[0]

    broad = p2[7:].copy()
    local = ["mouthCentre", "bowWidth", "upperRoll", "lowerRoll", "mouthLift", *BOW_LIMITS]
    broad[[names.index(k) for k in local]] = 0
    before, after = contour(broad), contour(p2[7:])
    grid = np.vstack((trace, before, after))
    bounds = dict(BOW_LIMITS, mouthLift=0.6)
    lower = "donor"
    if "lowerLip" in observed:
        lower = "landmark"
    elif observed & {"leftPeak", "rightPeak", "upperLip"}:
        lower = "adult prior"
    return dict(
        proxy="neutral skin at half authored lip pigment support",
        lowerSource=lower,
        atLimit=[k for k in local if abs(p2[7 + names.index(k)]) >= bounds.get(k, 1.65) - 1e-6],
        broad=_boundary(before, trace, grid=grid),
        fitted=_boundary(after, trace, grid=grid),
    )


def lip_crossings(ann, head, cam):
    """Report half-pigment marks separately from the original 29 donor landmarks."""
    results = {}
    for name, inner, outer in (("upperLip", 467, 456), ("lowerLip", 497, 493)):
        mark = ann["points"][name]
        if mark["visible"] and mark["confidence"] > 0:
            # Same 2:1 weights as _vermilion. A held boundary is for scoring only.
            xy = project(100 * (2 * head[inner] + head[outer]) / 3, cam)[0]
            results[name] = dict(
                set=mark["set"], donorVertices=ANCHORS[name], pigmentVertices=[inner, outer],
                estimated=xy.tolist(), deltaPx=(xy - mark["xy"]).tolist(),
            )
    return results


def _lip_transitions(source, index, uv, depth, width, height):
    """Upper-to-lower occlusions on a supplied grid, independent of any hand trace."""
    from .texture import _cross, _raster

    # The upper loop has 23 interior columns, the lower 13. Exclude the
    # two common end columns. Use the same diagonal as the face mesh.
    rings = np.asarray([[index[i] for i in row] for row in source["rings"]["mouth"]])
    faces = np.asarray([[index[i] for i, _ in face] for face in source["f"]])
    tri = faces[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
    a, b, c = uv[tri].transpose(1, 0, 2)
    tri = tri[_cross(b - a, c - a) < 0]
    layers = np.zeros((2, height, width))
    for surface, ids in zip(layers, (rings[:, 15:], rings[:, 1:14]), strict=True):
        local = tri[np.isin(tri, ids).all(1)]
        if not len(local):
            return None
        reciprocal = 1 / depth[local]
        for x, y, i, bary in _raster(uv, local, surface.shape):
            np.maximum.at(surface, (y, x), (reciprocal[i] * bary).sum(1))

    # Only count unambiguous upper-to-lower transitions. Holes must not
    # turn into an apparent seam or bias the grid toward the source trace.
    upper, lower = layers
    return (upper > lower)[:-1] & (lower > upper)[1:]


def _seam(ann, source, keys, xy, depth):
    """Visible neutral lip boundary in the source view, separate from the outer pigment."""
    index = {i: k for k, i in enumerate(keys)}
    trace = np.asarray(ann["contours"]["seam"], float)
    if trace[-1, 0] < trace[0, 0]:
        trace = trace[::-1]
    if np.any(np.diff(trace[:, 0]) <= 0):
        return dict(reason="The seam trace doubles back or has a vertical segment")

    def anchor(k):
        return xy[[index[i] for i in ANCHORS[k]]].mean(0)

    # Avoid the commissures, where both lips fold into the same cheek.
    left, right = (anchor(k)[0] for k in ("rightCorner", "leftCorner"))
    width, height = 256, 128
    step = (right - left) * 0.70 / width
    if step <= 0:
        return dict(reason="Reversed mouth corners")
    x0 = (left + right - (width - 1) * step) / 2
    y0 = anchor("seam")[1] - (height - 1) * step / 2
    uv = (xy - [x0, y0]) / step

    edge = _lip_transitions(source, index, uv, depth, width, height)
    if edge is None:
        return dict(reason="Missing front-facing lip surface")
    x = x0 + np.arange(width) * step
    valid = (edge.sum(0) == 1) & (x >= trace[0, 0]) & (x <= trace[-1, 0])
    result = dict(columns=width, matched=int(valid.sum()), stepPx=float(step))
    if valid.sum() < width // 2:
        return dict(**result, reason="Insufficient visible lip contact or trace coverage")
    y = y0 + (edge[:, valid].argmax(0) + 0.5) * step
    delta = y - np.interp(x[valid], trace[:, 0], trace[:, 1])
    return dict(
        **result,
        meanAbsPx=float(abs(delta).mean()),
        p95Px=float(np.quantile(abs(delta), 0.95)),
        biasDownPx=float(delta.mean()),
        centredMeanAbsPx=float(abs(delta - delta.mean()).mean()),
    )


def _apertures(ann, source, template, cam, p2, fitted):
    """In-sample distances between each native free edge and its marked trace."""
    keys = list(template)
    index = {i: k for k, i in enumerate(keys)}
    q = 100 * np.array(list(template.values()))
    _, fields = _basis(q, *_support(q, keys, source))
    broad = project(q + fields @ p2[7:], cam)[0]
    result = {}
    for name, rows, polygon in zip(
        ("right", "left"), SEAMS, ann["contours"]["eyes"], strict=True
    ):
        rim = [index[i] for i in rows[0] + rows[1][-2:0:-1]]
        before, after = broad[rim], fitted[rim]
        trace = np.asarray(polygon)
        grid = np.vstack((trace, before, after))
        result[name] = dict(
            refined=bool(np.max(abs(before - after)) > 1e-7),
            broad=_boundary(before, trace, grid=grid),
            fitted=_boundary(after, trace, grid=grid),
        )
    return result


def measure(ann, source, template, cam, names, p1, p2, initial, final):
    iris = np.asarray(ann["contours"]["iris"])
    span = float(np.linalg.norm(iris[1] - iris[0]))
    points = ann["points"]
    scan = _samples(source, list(template), 100 * np.array(list(template.values())), ann["contours"])[1]

    def stats(data):
        fitted, err, delta, dy, xy, depth = data
        if len(delta) < 4 or not np.isfinite(delta).all() or np.max(abs(delta)) >= 1e5 - 6000:
            raise ValueError("Check that the traced cheeks intersect the projected face")
        if (depth <= 0).any() or not np.isfinite(xy).all():
            raise ValueError("Source camera is inside the face")

        def group(label):
            indices = [
                i
                for i, k in enumerate(ANCHORS)
                if points[k]["set"] == label and points[k]["visible"] and points[k]["confidence"] > 0
            ]
            distance = np.linalg.norm(err[indices], axis=1)
            return dict(
                n=len(indices),
                meanPx=float(distance.mean()),
                maxPx=float(distance.max()),
                nme=float(distance.mean() / span),
            )

        return dict(
            fit=group("fit"),
            held=group("hold"),
            chinSignedPx=float(dy),
            outlineFitMAE=float(abs(delta[::2]).mean()),
            outlineHeldMAE=float(abs(delta[1::2]).mean()),
            outline=[
                dict(x=float(x), y=float(y), error=float(d), set="hold" if j % 2 else "fit")
                for j, ((x, y), d) in enumerate(zip(scan, delta, strict=True))
            ],
            landmarks={
                k: dict(
                    estimated=uv.tolist(),
                    deltaPx=e.tolist(),
                    set=points[k]["set"],
                    visible=points[k]["visible"],
                    confidence=points[k]["confidence"],
                )
                for k, uv, e in zip(ANCHORS, fitted, err, strict=True)
            },
        )

    fit = stats(final)
    if fit["fit"]["nme"] > 0.055 or fit["outlineFitMAE"] > 0.095 * span:
        raise ValueError(
            "Landmarks or contour exceed the supported frontal fit. Check image crop, lens and expression."
        )
    return dict(
        ipdPixels=span,
        normalization="observed inter-pupil distance",
        irisEstimate="mean of eye-opening anchors, not a pupil fit",
        cameraOnly=stats(initial),
        fitted=fit,
        vermilion=_vermilion(ann, source, template, cam, names, p2),
        lipSeam=_seam(ann, source, list(template), final[-2], final[-1]),
        apertures=_apertures(ann, source, template, cam, p2, final[-2]),
        cameraInitial=p1.tolist(),
        cameraFit=p2[:7].tolist(),
        controls=dict(zip(names, p2[7:].tolist())),
        sourceCamera={k: np.asarray(v).tolist() for k, v in cam.items()},
        unconstrained=[
            "focal length versus distance",
            "absolute scale",
            "profile depth",
            "hidden anatomy",
            "intrinsic reflectance",
        ],
    )


def overlays(folder, rgb, ann, im, face, cam, report):
    base = Image.fromarray(rgb)
    base.crop(im["cropXYXY"]).save(folder / "crop.png")
    paths = ann["contours"]
    view = base.copy()
    ink = ImageDraw.Draw(view, "RGBA")
    for key in ["outline", "hairline", "lips", "seam", "nose", "eyes", "nostrils", "brows"]:
        if key not in paths:
            continue
        pair = key in ("eyes", "brows", "nostrils")
        for path in paths[key] if pair else [paths[key]]:
            pts = list(map(tuple, path))
            ink.line(
                pts if key in ("seam", "nose", "hairline") else pts + pts[:1],
                fill=(51, 240, 215, 208),
                width=2,
            )
    for name, item in ann["points"].items():
        x, y = item["xy"]
        color = "#fddd65" if item["set"] == "hold" else "#42fede"
        ink.ellipse((x - 4, y - 4, x + 4, y + 4), fill=color, outline="#192835", width=1)
    view.save(folder / "landmarks.png")
    xy, _ = project(face["positions"] * 100, cam)
    draw = ImageDraw.Draw(base, "RGBA")
    for t in xy[face["triangles"]]:
        if np.linalg.det(t[1:] - t[:1]) < 0:
            draw.line(list(map(tuple, t[[0, 1, 2, 0]])), fill=(39, 241, 221, 90), width=1)
    for name, item in ann["points"].items():
        x, y = item["xy"]
        u, v = report["fitted"]["landmarks"][name]["estimated"]
        draw.line((x, y, u, v), fill="#d53452", width=2)
        draw.ellipse((x - 2, y - 2, x + 2, y + 2), fill="#fff17c")
    base.save(folder / "wireframe.png")
