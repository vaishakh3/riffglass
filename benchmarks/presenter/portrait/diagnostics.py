"""Record fit and withheld errors separately. Neither is a human-realism score."""

import numpy as np
from PIL import Image, ImageDraw

from .fit import ANCHORS, project, _samples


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
