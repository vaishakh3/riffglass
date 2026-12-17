"""Optional local registration of the nostrils on the fitted adult head."""

import numpy as np

from alar_roll import OPENINGS, protected_vertices
from .fit import ANCHORS, _smooth, project


# Donor-space scale per mode (mm). A displacement of this size costs the
# same as one trusted observation missing its mark by 0.52 mm at eye depth.
_PRIORS = {
    "wingWidth": 1.15,
    "openingSpacing": 0.75,
    "lateralShift": 0.40,
    "wingHeight": 0.60,
    "sillHeight": 1.30,
    "tipHeight": 0.75,
}
_MARKS = ("rightWing", "leftWing", "rightNostril", "leftNostril", "tip")


def _fields(donor, fixed):
    """Six local fields on the stock donor, before any proportion changes."""
    x, y, z = donor.T
    # The axis of the donor nose lies slightly to the left of the subject's midline.
    side = np.sign(x - 0.4)
    a = abs(x - 0.4)
    gate = _smooth((36 - a) / 19) * _smooth((z - 124) / 13) * _smooth((161 - z) / 6)
    gate *= _smooth((y - 675) / 12) * _smooth((714 - y) / 13)
    wing = _smooth((a - 9.5) / 8)
    paired = _smooth((a - 0.3) / 6.5)
    fields = np.zeros((len(donor), 3, len(_PRIORS)))
    # Spread the wings and the inner margins independently. A single
    # width control tends to push the two openings too far apart.
    fields[:, 0, 0] = gate * side * wing
    fields[:, 0, 1] = gate * side * (1 - wing) * paired
    fields[:, 0, 2] = gate * paired
    # Carry part of each free rim with the wing. Raise or lower the
    # floor separately, fading into the cheek and upper lip.
    rim = _smooth(a / 4) * _smooth((z - 144) / 7)
    fields[:, 1, 3] = gate * (wing + 0.55 * (1 - wing) * rim)
    floor = _smooth((150 - z) / 9) * _smooth((30 - a) / 12) * _smooth((700 - y) / 10)
    fields[:, 1, 4] = gate * paired * floor
    # Move the tip and central column together. Keep the lining off
    # this field where the floor passes alongside the column.
    tip = _smooth((y - 677) / 9) * _smooth((717 - y) / 14) * _smooth((z - 128) / 15)
    tip *= _smooth((15 - a) / 9) * (1 - _smooth((a - 1.6) / 5) * _smooth((157 - z) / 6.5))
    fields[:, 1, 5] = tip
    fields[fixed] = 0
    return fields


def _estimate(fitted, fields, index, camera, marks):
    # Each marked nostril constrains both its usual two-point anchor
    # and the centre of its 12-vertex inner ring. Split its confidence
    # between the two estimates. The hand-traced polygons stay out.
    samples, modes, target, weights = [], [], [], []
    for name in _MARKS:
        groups = [(ANCHORS[name], 1.0)]
        if name.endswith("Nostril"):
            ring = OPENINGS[0 if name == "rightNostril" else 1]
            groups = [(ANCHORS[name], 0.45), (ring, 0.55)]
        for group, fraction in groups:
            rows = [index[i] for i in group]
            samples.append(fitted[rows].mean(axis=0))
            modes.append(fields[rows].mean(axis=0))
            target.append(marks[name]["xy"])
            weights.append(marks[name]["confidence"] * fraction)

    uv, depth = project(np.asarray(samples), camera)
    error = np.asarray(target) - uv
    scale = camera["f"] / -camera["t"][2]
    if np.any(depth <= 0) or np.linalg.norm(error, axis=1).max() > 3.5 * scale:
        return None

    # One regularized perspective step. A camera-space motion d changes
    # the positive denominator by -d.z. Depth in project() is in metres.
    d = camera["R"] @ np.asarray(modes)
    jac = np.array([camera["f"], -camera["f"]])[None, :, None] * d[:, :2]
    jac += (uv - camera["principal"])[:, :, None] * d[:, 2:3]
    jac /= depth[:, None, None] * 1000
    trust = np.sqrt(weights)[:, None] / (scale * 0.52)
    a = (jac * trust[:, :, None]).reshape(-1, len(_PRIORS))
    b = (error * trust).ravel()
    priors = np.array(list(_PRIORS.values()))
    step = np.linalg.solve(a.T @ a + np.diag(1 / priors**2), a.T @ b)
    return np.clip(step, -1.5 * priors, 1.5 * priors)


def _fraction(meshes, offset, quads):
    """Back off the whole step if it would distort a local cell in any target."""
    tri = quads[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
    local = tri[offset.any(axis=1)[tri].any(axis=1)]
    if not len(local):
        return 0.0

    def normals(points):
        a, b, c = points.transpose(2, 0, 1, 3)
        n = np.cross(b - a, c - a)
        area = np.linalg.norm(n, axis=-1)
        return n / np.maximum(area[:, :, None], 1e-12), area

    original = meshes[:, local]
    before, area = normals(original)
    peak = np.linalg.norm(offset, axis=1).max()
    for step in (1.0, 0.75, 0.5, 0.25):
        if peak * step > 2.0:
            continue
        after, new = normals(original + offset[local] * step)
        oriented = (before * after).sum(axis=-1) > 0.93
        if np.all(oriented & (new > 0.6 * area) & (new < 1.5 * area)):
            return step
    return 0.0


def refine(meshes, donor, index, source, camera, marks):
    """Apply one static translation per vertex to the neutral and absolute targets."""
    method = "alar-landmarks/v1"
    if any(
        p["set"] != "fit" or not p["visible"] or p["confidence"] < 0.5
        for p in (marks[k] for k in _MARKS)
    ):
        return dict(method=method, skipped="Need two reliable wings, two nostrils and the tip")
    fixed = [index[i] for i in protected_vertices(source)]
    fields = _fields(donor, fixed)
    values = _estimate(meshes[0], fields, index, camera, marks)
    if values is None:
        return dict(method=method, skipped="Landmarks too far from the fitted nose")
    quads = np.asarray([[index[i] for i, _ in face] for face in source["f"]])
    delta = fields @ values
    fraction = _fraction(meshes, delta, quads)
    if not fraction:
        return dict(method=method, skipped="No safe local correction")
    delta *= fraction
    meshes += delta
    return dict(
        method=method,
        fraction=fraction,
        controlsMm=dict(zip(_PRIORS, (values * fraction).tolist(), strict=True)),
        maxShiftMm=float(np.linalg.norm(delta, axis=1).max()),
    )
