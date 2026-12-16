"""Bounded portrait registration on the stock adult topology, in millimetres."""

import numpy as np
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation


ORIGIN = np.array([0.0, 727.0, 130.0])
ANCHORS = {
    "rightOuterEye": [22],
    "rightInnerEye": [70],
    "leftInnerEye": [6854],
    "leftOuterEye": [6806],
    "rightLidTop": [2],
    "leftLidTop": [6786],
    "rightLidBase": [45],
    "leftLidBase": [6829],
    "tip": [298, 5055],
    "rightWing": [340],
    "leftWing": [7102],
    "rightNostril": [368, 354],
    "leftNostril": [7128, 7115],
    "rightCorner": [424, 436],
    "leftCorner": [7184, 7196],
    "seam": [524, 521],
    "rightPeak": [461],
    "leftPeak": [7220],
    "rightIris": [2, 45],
    "leftIris": [6786, 6829],
    "rightRim": [352],
    "leftRim": [7113],
    "upperLip": [363],
    "lowerLip": [493],
    "noseBase": [318],
    "rightEar": [5440],
    "leftEar": [12044],
    "rightLobe": [5769],
    "leftLobe": [12366],
}


def _smooth(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def _basis(q, weights, seam, *, posed=None):
    # Compute the support at neutral, once. Transform every pose through the
    # same local affine maps, including both margins of a blink and a seal.
    x, y, z = q.T
    a = abs(x)
    sign = np.sign(x)
    sx = np.zeros_like(x)
    body = _smooth((z - 22) / 60)
    jaw = _smooth((z - 60) / 47) * _smooth((726 - y) / 48)
    eye, oral = weights
    nx = np.exp(-((a / 24) ** 4 + ((y - 695) / 15) ** 4)) * _smooth((z - 111) / 26)
    nose = nx * (1 - oral) * (1 - eye)
    outer = _smooth((a - 20) / 30) * (1 - eye) * (1 - oral)
    chin = _smooth((667 - y) / 30) * _smooth((z - 74) / 38) * (1 - oral)
    lower = jaw * (1 - oral) + oral
    rim = (
        _smooth((a - 60) / 16)
        * _smooth((63 - z) / 14)
        * _smooth((y - 667) / 17)
        * _smooth((754 - y) / 16)
        * _smooth((z + 4) / 30)
    )

    # Freeze each vertex's support, including the nose and chin gates.
    # Only affine coordinate factors should change during a performance.
    px, py = (x, y) if posed is None else posed[:, :2].T

    def vector(dx=sx, dy=sx, dz=sx):
        return np.stack(np.broadcast_arrays(dx, dy, dz), axis=-1)

    fields = {
        "eyeSpacing": vector(sign * eye * 1.45),
        "eyeWidth": vector(eye * (px - sign * 29.2) * 0.064),
        "eyeSlope": vector(dy=eye * (sign * px - 29.2) * 0.05),
        "eyeOpening": vector(dy=eye * (py - 727.5) * 0.20),
        "eyeLevel": vector(dy=eye * 1.6),
        # Arch both lid margins together, fading to zero at the canthi.
        "lidArc": vector(dy=eye * _smooth(1 - ((a - 29.2) / 12.0) ** 2) * 1.15),
        "mouthWidth": vector(px * oral * 0.059),
        "mouthLevel": vector(dy=lower * 1.95),
        "mouthSlope": vector(dy=px * oral * 0.019),
        "noseWidth": vector(px * nose * 0.081),
        "noseLength": vector(dy=nose * 1.62),
        # Relative height of the paired alae, without displacing the tip.
        "alarHeight": vector(dy=nose * _smooth((a - 7) / 8) * 1.55),
        "height": vector(dy=(py - 727) * 0.031 * body * (1 - eye)),
        "cheekWidth": vector(px * outer * body * 0.037 * np.exp(-(((y - 711) / 37) ** 2))),
        "jawWidth": vector(px * outer * body * 0.055 * np.exp(-(((y - 664) / 26) ** 2))),
        "cheekTaper": vector(dx=sign * outer * body * 1.7 * np.exp(-(((y - 728) / 15) ** 2))),
        "chinWidth": vector(px * chin * 0.084),
        "chinLength": vector(dy=-chin * 2.6),
        "earWidth": vector(sign * rim * 5.7),
        "earAsymmetry": vector(rim * 1.2),
        "earHeight": vector(dy=rim * (py - 693) * 0.099),
    }
    field = np.stack(list(fields.values()), axis=2)
    field[seam] = 0
    return list(fields), field


def _support(q, keys, source):
    x, y, z = q.T
    a = abs(x)
    e = _smooth((z - 88) / 30) * _smooth((a - 2) / 12) * _smooth((58 - a) / 14)
    e *= _smooth((y - 704) / 15) * _smooth((751 - y) / 15)
    m = _smooth((z - 82) / 33) * _smooth((46 - a) / 20) * _smooth((y - 637) / 18) * _smooth((686 - y) / 8)
    index = {i: k for k, i in enumerate(keys)}
    for region, field, count in [("l-eye", e, 5), ("r-eye", e, 5), ("mouth", m, 8)]:
        for row in source["rings"][region][:count]:
            field[[index[i] for i in row]] = 1
    return (e, m), [index[i] for i in source["neck"]]


def _camera(p, centre, f0):
    scale, u, v, pitch, yaw, roll, focal = p[:7]
    f = f0 * np.exp(0.16 * focal)
    R = Rotation.from_euler("xyz", (pitch, yaw, roll), degrees=True).as_matrix()
    # Scale at the eye plane in px/mm. Keep focal uncertainty separate from size.
    return dict(f=float(f), R=R, t=np.array([u / scale, v / scale, -f / scale]), principal=centre)


def project(q, cam):
    c = (q - ORIGIN) @ cam["R"].T + cam["t"]
    z = -c[..., 2]
    return cam["principal"] + c[..., :2] * [cam["f"], -cam["f"]] / z[..., None], z / 1000


def _samples(source, keys, q, contours):
    # Intersect the visible cheek/chin envelope with horizontal scanlines.
    # Exclude ears, throat and hair. Recompute the active edge every step.
    index = {i: k for k, i in enumerate(keys)}
    quad = np.array([[index[i] for i, _ in source["f"][j]] for j in source["regions"]["skin"]])
    edge = np.column_stack((quad.ravel(), np.roll(quad, -1, axis=1).ravel()))
    edge = np.unique(np.sort(edge, axis=1), axis=0)
    x, y, z = q.T
    region = (z > 64) & (y < 762) & ((abs(x) > 32) | (y < 656)) & ((z > 75) | (y > 660))
    edges = edge[region[edge].all(1)]
    outline = np.asarray(contours["outline"])
    side = outline[len(contours["hairline"]) :]
    # Outline goes from upper right clockwise to upper left.
    k = np.argmax(side[:, 1])
    # Select by height relative to the hairline so recropping cannot
    # change the split. Use traversal order, never held-out x positions.
    low = side[k, 1]
    span = low - np.min(outline[: len(contours["hairline"]), 1])
    take = side[:, 1] < low - 0.06 * span
    if span <= 0 or not take[:k].any() or not take[k + 1 :].any():
        raise ValueError("Trace both sides of the face from the hairline to the chin")
    scan = side[take]
    sense = np.where(np.flatnonzero(take) < k, 1.0, -1.0)
    bottom = np.flatnonzero((z > 95) & (y < 648) & (abs(x) < 26))
    return edges, scan, sense, bottom, float(low)


def _width(xy, e, scan, sense):
    a, b = xy[e].transpose(1, 2, 0)
    delta = b - a
    y = scan[:, 1, None]
    use = (y >= np.minimum(a[1], b[1])) & (y <= np.maximum(a[1], b[1]))
    x = a[0] + delta[0] * (y - a[1]) / np.where(abs(delta[1]) > 1e-7, delta[1], 1.0)
    return np.max(np.where(use, x * sense[:, None], -1e5), axis=1) * sense


def fit(head, poses, source, annotation):
    im = annotation["image"]
    centre = (np.array([im["width"], im["height"]]) - 1) / 2
    features = annotation["points"]
    keys = list(head)
    q = 100 * np.array(list(head.values()))
    index = {i: j for j, i in enumerate(keys)}
    spans = [np.array([index[j] for j in ids]) for ids in ANCHORS.values()]
    points = np.array([features[k]["xy"] for k in ANCHORS], float)
    weight = np.array([features[k]["confidence"] * features[k]["visible"] for k in ANCHORS])
    use = np.array([features[k]["set"] == "fit" for k in ANCHORS]) & (weight > 0)
    weights, seam = _support(q, keys, source)
    names, B = _basis(q, weights, seam)
    edges, scan, sense, bottom, low = _samples(source, keys, q, annotation["contours"])
    etake = np.arange(len(scan)) % 2 == 0
    base = np.array([q[r].mean(0) for r in spans])
    modes = np.array([B[r].mean(0) for r in spans])
    f0 = annotation["focalPixels"]
    # Weak perspective start, using both canthi of each eye.
    anchor = (points[:4].mean(0) - centre) * [1, -1]
    s0 = np.linalg.norm(points[0] - points[3]) / np.linalg.norm(base[0] - base[3])
    p0 = np.r_[s0, anchor, 0.0, 0.0, 0.0, 0.0]
    cam_box = np.array([0.23 * s0, 32 * s0, 32 * s0, 10.0, 10.0, 8.0, 2.0])

    def residual(p, stats=False):
        cam = _camera(p, centre, f0)
        m = p[7:] if len(p) > 7 else np.zeros(len(names))
        fitted = project(base + modes @ m, cam)[0]
        err = fitted - points
        terms = [(err[use] * np.sqrt(weight[use, None]) / (s0 * 1.08)).ravel(), p[3:7] / [3, 3, 2, 1]]
        if len(p) > 7 or stats:
            uv, depth = project(q + B @ m, cam)
            x = _width(uv, edges, scan, sense)
            delta = x - scan[:, 0]
            dy = uv[bottom, 1].max() - low
            terms.extend([delta[etake] / (s0 * 1.65), [dy / (s0 * 1.1)], m])
            if stats:
                return fitted, err, delta, dy, uv, depth
        return np.concatenate(terms)

    def solve(start, lo, hi):
        sol = least_squares(
            residual,
            start,
            bounds=(lo, hi),
            loss="soft_l1",
            f_scale=2.3,
            max_nfev=100,
            x_scale="jac",
            ftol=1e-8,
            xtol=1e-8,
        )
        if not sol.success:
            raise ValueError("Fit did not converge. Check frontal pose and visible landmarks.")
        return sol.x

    p1 = solve(p0, p0 - cam_box, p0 + cam_box)
    pad = np.full(len(names), 1.65)
    p2 = solve(np.r_[p1, np.zeros(len(names))], np.r_[p0 - cam_box, -pad], np.r_[p0 + cam_box, pad])

    def move(shape):
        pos = 100 * np.array([shape[i] for i in keys])
        _, matrix = _basis(q, weights, seam, posed=pos)
        return dict(zip(keys, (pos + matrix @ p2[7:]) / 100))

    return (
        move(head),
        {k: move(v) for k, v in poses.items()},
        _camera(p2, centre, f0),
        names,
        p1,
        p2,
        residual(p1, True),
        residual(p2, True),
    )
