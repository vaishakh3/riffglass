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


# Secondary upper-lip fields come last. Solve these only after the jaw,
# lining and lip roll are registered. Values are in mm along the Y axis.
BOW_LIMITS = {"bowTilt": 0.70, "bowDip": 0.60, "bowTaper": 0.80}


def _basis(q, weights, seam, *, posed=None):
    # Compute the support at neutral, once. Transform every pose through the
    # same local affine maps, including both margins of a blink and a seal.
    x, y, z = q.T
    a = abs(x)
    sign = np.sign(x)
    sx = np.zeros_like(x)
    body = _smooth((z - 22) / 60)
    jaw = _smooth((z - 60) / 47) * _smooth((726 - y) / 48)
    eye, oral, lip, lateral, dry, side = weights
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
        # The local fit starts at mouthCentre. A positive
        # roll exposes more vermilion. Bow width peaks near x = ±5 mm.
        "mouthCentre": vector(lateral * 0.85),
        "upperRoll": vector(dy=np.maximum(lip, 0) * 1.40),
        "bowWidth": vector(np.maximum(lip, 0) * (x / 5) * np.exp(0.5 - (x / 5) ** 2 / 2) * 0.70),
        "lowerRoll": vector(dy=np.minimum(lip, 0) * 1.40),
        # Transport both contact edges, mouth lining and dental pivot as
        # one unit. Solve from the seam and bow after fitting both rolls.
        "mouthLift": vector(dy=lateral),
        # Shift both jaw angles together, and vary the width below the
        # cheekbones. Tie the two sides to avoid fitting each single scan.
        "jawContourShift": vector(side * np.exp(-(((y - 646) / 18) ** 2))),
        "cheekContourWidth": vector(sign * side * np.exp(-(((y - 693) / 18) ** 2))),
    }
    # Tilt across the two peaks, a soft notch between them, and a taper
    # toward the commissures. The dry support is fixed in donor space.
    fields["bowTilt"] = vector(dy=dry * sign * np.interp(a, [0, 5, 12], [0, 1, 0]))
    fields["bowDip"] = vector(dy=dry * _smooth(1 - a / 4.5))
    fields["bowTaper"] = vector(dy=dry * _smooth((a - 5) / 5) * _smooth((20 - a) / 9))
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
    # Give the exposed upper and lower lip rolls independent support.
    # Add the same displacement to every pose, so a jaw opening is never
    # amplified by the shape adjustment. Protect the wet contact margin.
    centre = y[[index[i] for i in ANCHORS["seam"]]].mean()
    height = y - centre
    # Broad, piecewise-linear falloff keeps a bounded gradient on the
    # philtro-labial surface even when a wide vowel compresses it.
    border = _smooth((21 - a) / 15) * _smooth((z - 112) / 15)
    lip = np.interp(height, [-25, -9, -1.5, 1.5, 8, 12, 18], [0, -1, 0, 0, 1, 0.35, 0]) * border
    protected = {i for j in source["regions"]["mouth"] for i, _ in source["f"][j]}
    # Shift the full oral lining with the corners, including the throat
    # side of the upper recess. A neutral-space vertical gate would shear
    # those narrow cells when the face compresses on a wide vowel.
    lateral = m.copy()
    lateral[[index[i] for i in sorted(protected)]] = 1
    protected.update(i for row in source["rings"]["mouth"][:3] for i in row)
    lip[[index[i] for i in sorted(protected)]] = 0
    # The upper vermilion rolls forward over the contact line. Keep the
    # new fields off the lining, the inner rings and the lower hinge.
    dry = _smooth((height - 2.5) / 3.5) * _smooth((17 - height) / 7) * _smooth((z - 142) / 3)
    dry[[index[i] for i in sorted(protected)]] = 0
    # Slide only the outer soft tissue. The mandible and throat lining
    # belong to the original oral fit, even where they reach into the jaw.
    side = 1.6 * _smooth((a - 25) / 22) * _smooth((z - 62) / 22)
    side *= _smooth((715 - y) / 15) * _smooth((y - 620) / 20)
    # Fade below both sockets before the independent lid pass.
    side *= 1 - _smooth((y - 692) / 9) * _smooth((66 - a) / 10)
    side[[index[i] for i in sorted(protected)]] = 0
    return (e, m, lip, lateral, dry, side), [index[i] for i in source["neck"]]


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


def _lower_roll(y, column, index):
    """Bounded adult prior when the lower red lip is unobserved."""

    # Half pigment support between the outer two rings (0.643 and
    # 0.214 in complexion.py). Use the donor vertices, never the image
    # trace or the annotated position of a reserved landmark.
    def rim(field, i, j):
        return (2 * field[index[i]] + field[index[j]]) / 3

    unit = -rim(column, 497, 493)
    if unit <= 1e-8:
        return 0.0
    mid = y[[index[i] for i in ANCHORS["seam"]]].mean()
    upper = rim(y, 467, 456) - mid
    lower = mid - rim(y, 497, 493)
    # The two studies report ratios of group means between 1.20 and
    # 1.33 (doi:10.1590/1807-3107bor-2024.vol38.0105 and
    # doi:10.1097/GOX.0000000000004942). A single approximation is
    # shared across the cast. Individual proportions can differ widely.
    return np.clip((1.25 * upper - lower) / unit, -1.65, 1.65)


def _bow(mesh, index, cam, points, weight, use):
    """Refine a visible bow while leaving the dental and contact fit alone."""
    peaks = [list(ANCHORS).index(k) for k in ("rightPeak", "leftPeak")]
    if not use[peaks].all():
        return np.zeros(len(BOW_LIMITS))
    # Correct the opposing component at the two peaks. Common vertical
    # motion is already owned by mouthLevel and upperRoll.
    cp = mesh[[index[i] for i in (461, 7220)]]
    uv, depth = project(cp, cam)
    err = (uv[:, 1] - points[peaks, 1]) * depth * 1000 / cam["f"]
    trust = weight[peaks].min()
    tilt = (err[1] - err[0]) / 2

    def rim(i, j):
        return (2 * mesh[index[i]] + mesh[index[j]]) / 3

    # Approximate the central dip from peak height. The group mean
    # ratio 1.29 in doi:10.1007/s00266-024-04299-1 comes from a selected
    # cohort of adult models. Prefer an explicit central measurement.
    peaks3 = np.array([rim(461, 451), rim(7220, 7211)])
    mid = mesh[[index[i] for i in ANCHORS["seam"]], 1].mean()
    dip = mid + (peaks3[:, 1].mean() - mid) / 1.29 - rim(467, 456)[1]
    if use[list(ANCHORS).index("upperLip")]:
        dip = 0.0

    # Relax one third of the bulge above the chord from each peak to
    # its own corner. Leave the deepest part of the seam unchanged.
    corners = np.array(
        [mesh[[index[i] for i in ANCHORS[k]]].mean(0) for k in ("rightCorner", "leftCorner")]
    )
    shoulders = np.array([rim(452, 410), rim(7212, 7170)])
    chord = peaks3 - corners
    along = (shoulders[:, 0] - corners[:, 0]) / chord[:, 0]
    target = corners[:, 1] + np.clip(along, 0, 1) * chord[:, 1]
    taper = (target - shoulders[:, 1]).mean() / 3
    limits = np.array(list(BOW_LIMITS.values()))
    return np.clip(trust * np.array([tilt, dip, taper]), -limits, limits)


class UnsafeLining(ValueError):
    """A lining triangle could not be certified between valid expression poses."""


def _safe_blend(donor, fitted, minimum):
    """Certify the area limits throughout each neutral-to-pose interpolation."""
    return not _unsafe_triangles(donor, fitted, minimum).any()


def _unsafe_triangles(donor, fitted, minimum):
    """Flag any triangle whose projected area cannot be certified in every pose."""
    # Vertices vary linearly with weight. The face normal is a quadratic,
    # given here by its three Bernstein coefficients in increasing order.
    def controls(corners):
        def normal(c):
            a, b, d = c.transpose(2, 0, 1, 3)
            return np.cross(b - a, d - a)

        end = normal(corners)
        start = end[:1]
        mid = normal((corners + corners[:1]) * 0.5)
        return start, 2 * mid - (start + end) * 0.5, end

    def dot(a, b):
        return np.sum(a * b, axis=-1)

    def product(aa, bb):
        # Degree-four Bernstein coefficients for the dot product.
        a, b, c = aa
        x, y, z = bb
        return np.stack(np.broadcast_arrays(
            dot(a, x), (dot(a, y) + dot(b, x)) / 2,
            (dot(a, z) + 4 * dot(b, y) + dot(c, x)) / 6,
            (dot(b, z) + dot(c, y)) / 2, dot(c, z),
        ), axis=-1)

    base = controls(donor)
    area = product(base, base)
    projected = product(base, controls(fitted))
    # Bound both sides without dividing by a possibly tiny donor area.
    rows = np.vstack((projected - minimum * area, 3 * area - projected)).reshape(-1, 5)
    bad = np.zeros(donor.shape[1], dtype=bool)
    if not np.isfinite(rows).all():
        return ~bad
    owner = np.tile(np.arange(len(bad)), 2 * len(donor))
    for _ in range(8):
        # Positive control values certify the entire interval by convexity.
        bad[owner[(rows[:, [0, 4]] <= 0).any(axis=1)]] = True
        unresolved = (rows.min(axis=1) <= 0) & ~bad[owner]
        if not unresolved.any():
            return bad
        rows, owner = rows[unresolved], owner[unresolved]
        # Subdivide only unresolved intervals in half (de Casteljau).
        left, right = [], []
        for _ in range(5):
            left.append(rows[:, 0])
            right.append(rows[:, -1])
            rows = 0.5 * (rows[:, :-1] + rows[:, 1:])
        rows = np.vstack((np.column_stack(left), np.column_stack(right[::-1])))
        owner = np.tile(owner, 2)
    bad[owner] = True  # No certificate within the subdivision budget.
    return bad


def _guard_lining(meshes, donor, source, index):
    """Restore local donor edge spacing inside a compressed oral recess."""
    # Only interior lining vertices can move. Preserve the entire lip contour,
    # attachment boundary, exposed skin and every measured landmark.
    faces = set(source["regions"]["mouth"])
    if not faces:
        return
    lining = {i for j in faces for i, _ in source["f"][j]}
    lining.difference_update(i for j, face in enumerate(source["f"]) if j not in faces for i, _ in face)
    lining.difference_update(i for row in source["rings"]["mouth"] for i in row)
    lining.difference_update(i for row in ANCHORS.values() for i in row)
    lining.difference_update(source["neck"])
    inner = [index[i] for i in sorted(lining)]
    quad = np.asarray([[index[i] for i, _ in source["f"][j]] for j in sorted(faces)])
    tri = quad[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)

    def normal(corners):
        a, b, c = corners.transpose(2, 0, 1, 3)
        return np.cross(b - a, c - a)

    stock = donor[:, tri]
    fitted = meshes[:, tri]
    base = normal(stock)
    current = (normal(fitted) * base).sum(-1) / (base * base).sum(-1)
    if not (current.min() > 0 and current.max() <= 3):
        return  # Leave endpoint folds and excessive stretching to the final gate.
    endpoints_pass = current.min() >= 0.25
    if endpoints_pass and _safe_blend(stock, fitted, 0.25):
        return

    # Match the neutral donor's edge vectors around each affected triangle's
    # fitted centre. Average competing proposals at shared vertices. A single
    # offset across all poses leaves the original speech displacements intact.
    affected = tri[_unsafe_triangles(stock, fitted, 0.30)]
    delta = donor[0, affected] - meshes[0, affected]
    offset = np.zeros_like(meshes[0])
    np.add.at(offset, affected, delta - delta.mean(axis=1, keepdims=True))
    count = np.bincount(affected.ravel(), minlength=len(index))
    active = [i for i in inner if count[i]]
    proposal = np.zeros_like(offset)
    proposal[active] = offset[active] / count[active, None]
    for fraction in (0.25, 0.375, 0.5, 0.625, 0.75, 1.0):
        step = fraction * proposal
        if np.linalg.norm(step, axis=1).max() > 0.35:  # millimetres
            break
        if _safe_blend(stock, fitted + step[tri], 0.30):
            meshes[:, active] += step[active]
            return
    # The final geometry gate cannot see an interior-only failure.
    if endpoints_pass:
        raise UnsafeLining("Unsafe mouth lining between expression poses. Check the portrait landmarks.")


def fit(
    head, poses, source, annotation, *, stock_lids=False, orbital_pixels=None, alar_report=None,
    seam_pixels=None, seam_report=None,
    helix_pixels=None, helix_report=None,
):
    """Optional alar_report requests the nose fit. Supply oriented RGB for the seam fit."""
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

    sigma = s0 * 1.08

    def residual(p, stats=False, mesh=None):
        # The local corrections are disabled in both the camera and the
        # broad identity solve. Keep the diagnostic evaluations complete.
        cam = _camera(p, centre, f0)
        m = p[7:]
        xyz = (
            base + modes[:, :, : len(m)] @ m
            if mesh is None else np.array([mesh[r].mean(0) for r in spans])
        )
        fitted = project(xyz, cam)[0]
        err = fitted - points
        terms = [(err[use] * np.sqrt(weight[use, None]) / sigma).ravel(), p[3:7] / [3, 3, 2, 1]]
        if len(p) > 7 or stats:
            uv, depth = project(q + B[:, :, : len(m)] @ m if mesh is None else mesh, cam)
            x = _width(uv, edges, scan, sense)
            delta = x - scan[:, 0]
            dy = uv[bottom, 1].max() - low
            terms.extend([delta[etake] / (s0 * 1.65), [dy / (s0 * 1.1)], m])
            if stats:
                return fitted, err, delta, dy, uv, depth
        return np.concatenate(terms)

    def solve(start, lo, hi, objective=residual):
        sol = least_squares(
            objective,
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
    # Lock camera and global proportions before refining the lips. Otherwise
    # a local shift of the lip centre can be traded for head rotation.
    split = names.index("mouthCentre")
    pad = np.full(split, 1.65)
    broad = solve(np.r_[p1, np.zeros_like(pad)], np.r_[p0 - cam_box, -pad], np.r_[p0 + cam_box, pad])
    cam = _camera(broad, centre, f0)
    anchors = base + modes[:, :, :split] @ broad[7:]
    outline = names.index("jawContourShift")
    lift = names.index("mouthLift")
    local = modes[:, :, split:lift]
    seam_id = list(ANCHORS).index("seam")
    lateral = use & (local[:, 0] != 0).any(1)
    upper = use & np.isin(list(ANCHORS), ["leftPeak", "rightPeak", "upperLip"])
    lower = use & np.isin(list(ANCHORS), ["lowerLip"])

    def refine(m):
        predicted = project(anchors + local @ m, cam)[0]
        error = (predicted - points) / sigma
        terms = [error[lateral, 0] * np.sqrt(weight[lateral]), m]
        # Measure lip heights relative to the seam. This cancels common
        # shifts of the muzzle. The same seam appears in both peak offsets,
        # so count its uncertainty once when averaging their residuals.
        for row in (upper, lower):
            if row.any() and use[seam_id]:
                delta = np.average(error[row, 1], weights=weight[row]) - error[seam_id, 1]
                variance = 1 / weight[row].sum() + 1 / weight[seam_id]
                terms.append([delta / np.sqrt(variance)])
        return np.concatenate(terms)

    limits = np.full(local.shape[-1], 1.65)
    p2 = np.r_[broad, solve(np.zeros_like(limits), -limits, limits, refine), np.zeros(len(names) - lift)]
    if upper.any() and use[seam_id] and not lower.any():
        column = names.index("lowerRoll")
        y = q[:, 1] + B[:, 1] @ p2[7:]
        p2[7 + column] = _lower_roll(y, B[:, 1, column], index)
    p2[-len(BOW_LIMITS) :] = _bow(q + B @ p2[7:], index, cam, points, weight, use)

    # Estimate the common Y residual at the central seam and exposed bow.
    # The corners retain their own slope fit. A unit zero-offset prior
    # damps sparse or low-confidence observations. Do not use either
    # central lip holdout or the appearance masks to position this hinge.
    centreline = use & np.isin(list(ANCHORS), ["seam", "rightPeak", "leftPeak"])
    marks, depth = project(base[centreline] + modes[centreline] @ p2[7:], cam)
    dy = (marks[:, 1] - points[centreline, 1]) * depth * 1000 / cam["f"]
    confidence = weight[centreline]
    p2[7 + lift] = np.clip(confidence @ dy / (1 + confidence.sum()), -0.6, 0.6)

    # Reuse the original alternating fit scanlines. Freeze camera,
    # landmark fit and mouth while updating the silhouette at every step.
    neutral = q + B @ p2[7:]
    contour = B[:, :, outline : -len(BOW_LIMITS)]

    def envelope(m):
        xy = project(neutral + contour @ m, cam)[0]
        delta = _width(xy, edges, scan[etake], sense[etake]) - scan[etake, 0]
        return np.r_[delta / sigma, m]

    p2[7 + outline : -len(BOW_LIMITS)] = solve(np.zeros(contour.shape[-1]), -1, 1, envelope)

    def move(pos):
        _, matrix = _basis(q, weights, seam, posed=pos)
        return pos + matrix @ p2[7:]

    donor = np.stack([q, *(100 * np.array([v[i] for i in keys]) for v in poses.values())])
    meshes = np.stack([move(pos) for pos in donor])
    _guard_lining(meshes, donor, source, index)
    if not stock_lids:
        from .eyelid import refine_lids

        refine_lids(meshes, index, annotation, cam)

    if orbital_pixels is not None:
        from .upper_plate import refine as shape_brow, support

        shape_brow(meshes, index, support(orbital_pixels, annotation, cam))

    from .pinna import sculpt

    sculpt(meshes, q, keys, source)
    if helix_pixels is not None:
        from .helix import refine as fit_helix

        rims = fit_helix(meshes, donor, keys, source, cam, features, helix_pixels)
        if helix_report is not None:
            helix_report.update(rims)
    if alar_report is not None:
        from .alar import refine as refine_alae

        alar_report.update(refine_alae(meshes, q, index, source, cam, features))
    if seam_pixels is not None:
        from .seam import refine as fit_contact

        contact = fit_contact(
            meshes, index, source, cam, seam_pixels, features["seam"], p2[7 + lift], B[:, :, lift]
        )
        p2[7 + lift] = contact["afterMm"]
        if seam_report is not None:
            seam_report.update(contact)
    neutral, *targets = [dict(zip(keys, xyz / 100)) for xyz in meshes]
    return (
        neutral,
        dict(zip(poses, targets, strict=True)),
        cam,
        names,
        p1,
        p2,
        residual(p1, True),
        residual(p2, True, meshes[0]),
    )
