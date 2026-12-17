"""Optional display correction for the presenter lids, in native metres.

The SDK supplies the current globe and both lid curves. Deform their skin
before subdivision so the tear film, lash anchors and brows see one pose.
"""

import numpy as np

from tearfilm_soft import _front


def _fade(x):
    t = np.clip(x, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _curve(edge, x):
    order = np.argsort(edge[:, 0])
    return np.interp(x, edge[order, 0], edge[order, 1])


def _portrait(t, cheek, look):
    # The separate portrait fit already solves both lid heights and the
    # canthal slope. Keep that aperture and avoid adding the donor's resting
    # lid opening twice. Limit the arch change to the mobile central lid.
    lift = _fade((cheek - 0.20) / 0.70)
    u = t - 0.028 * np.clip(look, -1, 1)

    def bell(peak, width):
        return np.exp(-np.square((u - peak) / width))

    # Shift the peak medially. Carry temporal hooding toward the lash line
    # and gather the lower rim against the side of the globe on cheek lift.
    upper = 0.59 * bell(0.31, 0.21) - 0.31 * bell(0.82, 0.15)
    lower = 0.22 * bell(0.27, 0.17) + (0.36 + 0.26 * lift) * bell(0.80, 0.17)
    return np.column_stack((upper, lower))


def _form(t, side, actor, cheek, look):
    """Millimetre offsets at each bank. t runs from the inner to the outer canthus."""
    # Positive look is temporal on either eye. The upper arch follows part
    # of a lateral fixation. Neither anchor follows that motion.
    if actor == "portrait":
        return _portrait(t, cheek, look)
    lift = _fade((cheek - 0.13) / 0.68)
    u = t - 0.032 * np.clip(look, -1.0, 1.0)
    ines = actor == "ines"
    asymmetry = (0.075 if ines else -0.092) * side

    def bell(peak, width):
        return np.exp(-np.square((u - peak) / width))

    # Peak the upper curve a little nasal to the pupil, letting the outer
    # lid cover more of the temporal limbus. Raise the outer rim on a smile.
    nasal = bell(0.389 if ines else 0.367, 0.170)
    outer = bell(0.797, 0.218)
    upper = (0.735 if ines else 0.685) * nasal - (0.58 if ines else 0.78) * outer
    upper += asymmetry - 0.090 * lift

    # Bias the low point toward the temple. As the cheek lifts,
    # collect the lid below the outer half of the iris, keeping the duct still.
    lower = (0.26 if ines else 0.38) * bell(0.393, 0.189)
    lower -= (0.20 if ines else 0.138) * bell(0.63, 0.126)
    lower += (0.48 if ines else 0.62) * lift * bell(0.69, 0.235) - 0.51 * asymmetry
    return np.column_stack((upper, lower))


def _round_lower(vertices, ids, rim, grid, rotation, shift, blink):
    """Fair the polygonal wet edge in head axes, retaining clearance over the moving globe."""
    rows = (vertices[rim] - shift) @ rotation
    lower = rows[1]
    # Work in head-local millimetres. Spacing varies substantially close
    # to the canthi, so take the chord directly above each interior knot.
    x, y = lower[:, :2].T
    x = abs(x)
    t = (x - x[0]) / (x[-1] - x[0])
    span = x[2:] - x[:-2]
    u = np.divide(x[1:-1] - x[:-2], span, out=np.zeros_like(span), where=span > 0)
    delta = np.zeros_like(y)
    delta[1:-1] = (y[:-2] + u * (y[2:] - y[:-2]) - y[1:-1]) * 1000
    taper = _fade((t - 0.115) / 0.16) * _fade((0.965 - t) / 0.071)

    # A full smoothing pass flattens the central dip. Restore a gentle
    # arch and lift towards the ends without moving the duct or corners.
    lift = 0.13 * np.exp(-((t - 0.165) / 0.11) ** 2)
    lift += 0.15 * np.exp(-((t - 0.914) / 0.11) ** 2)
    lift -= 0.06 * np.exp(-((t - 0.54) / 0.23) ** 4)
    dy = np.clip(0.25 * taper * delta + lift, -0.18, 0.18)
    dy[:2] = dy[10:] = 0

    # Carry skin, lashes and tear film together. Turn off in narrow
    # openings before the upper lid makes contact.
    x, y, z = ((vertices[ids] - shift) @ rotation).T
    high, low = [_curve(edge, x) for edge in rows]
    weight = _fade((high - y) / np.maximum(high - low, 0.0015)) * _fade((y - low + 0.0055) / 0.0043)
    weight *= _fade((z - 0.113) / 0.007) * _fade((high - low - 0.0002) / 0.0017)
    dy = _curve(np.column_stack((lower[:, 0], dy)), x) * weight * 0.001 * (1 - blink) ** 2
    dz = _front(grid, x, low + dy) - _front(grid, x, low)
    vertices[ids] += dy[:, None] * rotation[:, 1] + dz[:, None] * rotation[:, 2]


def _socket_relief(eye, bind, sides, rotation, shift, strength):
    """Limit the outward bulge from extrapolating the upward gaze key."""
    points, normals = eye.vertices.copy(), eye.normals.copy()
    for _, _, _, indices, side, _ in sides:
        grid = (eye.vertices[indices] - shift) @ rotation
        rest = bind[indices].astype(float)
        # Only the upper, temporal sclera behind the orbit. Keep the
        # optical axis fixed and feather the correction across the limbus.
        uv = rest[..., :2] - rest[10, 24, :2]
        rim = _fade((np.linalg.norm(uv, axis=-1) - 0.0057) / 0.0015)
        rim *= _fade((side * uv[..., 0] - 0.0048) / 0.0015) * _fade(uv[..., 1] / 0.0015)
        x, y, z = grid.transpose(2, 0, 1)
        # Compare at the same physical coordinates, not the same UVs.
        delta = strength * rim * np.maximum(z - _front(rest, x, y), 0.0)
        points[indices] -= delta[..., None] * rotation[:, 2]

        # Transport the normal through z' = z - delta(x, y).
        dy, dx = np.gradient(delta)
        x_step, y_step = np.gradient(x, axis=1), np.gradient(y, axis=0)
        if np.any(x_step <= 0) or np.any(y_step <= 0):
            raise ValueError("Folded gaze grid in the fitted portrait view")
        slope = np.stack((dx / x_step, dy / y_step), axis=-1)
        n = eye.normals[indices] @ rotation
        n[..., :2] += n[..., 2:] * slope
        changed = (slope != 0).any(axis=2)
        unit = n[changed] / np.maximum(np.linalg.norm(n[changed], axis=-1, keepdims=True), 1.0e-12)
        normals[indices[changed]] = unit @ rotation.T
    return eye._replace(vertices=points, normals=normals)


class LidFollow:
    """Build a rest-space falloff for each bank. Re-evaluate on any SDK sample."""

    def __init__(self, source, eyes, detail, *, fit=None, source_fixate=False, round_rim=False):
        actor = source.actors["face"]
        pupil = source.actors["eyes"].vertices
        self.inverse = actor.inverse[list(actor.joints).index("head")]
        brow = np.isin(detail.canonical, detail.quads[detail.brow_quads])
        self.sides = []
        if fit not in (None, "mira", "ines", "portrait"):
            raise ValueError("Expected a presenter identity")
        if round_rim and fit != "portrait":
            raise ValueError("A rounded lower rim requires a portrait fit")
        self.round_rim = round_rim
        self.fit = fit
        self.bind_globe = pupil if source_fixate and fit == "portrait" else None
        self.banks = {}
        bind = actor.vertices.astype(float)
        x, y, z = (bind * 1000).T
        for side, row, grid in zip((-1, 1), eyes.seams, eyes.grids):
            seam = bind[row] * 1000.0
            a = x * side
            inner, outer = side * seam[0, [0, -1], 0]
            # Leave the punctum, caruncle and both canthi at their original
            # anchors. The upper peak lies nasal to the lower one.
            left, right = inner + 1.85, outer - 0.85
            hi, lo = [_curve(edge, x) for edge in seam]
            height = np.maximum(hi - lo, 1.5)
            upper = _fade((y - lo) / height) * _fade((hi + 8.4 - y) / 7.3)
            lower = _fade((hi - y) / height) * _fade((y - lo + 6.8) / 5.9)

            def envelope(peak):
                return _fade((a - left) / (peak - left)) * _fade((right - a) / (right - peak))

            front = _fade((z - 115.0) / 8.6)
            front[brow] = 0.0
            up = upper * (front * envelope(inner + 0.407 * (outer - inner)))
            down = lower * (front * envelope(inner + 0.578 * (outer - inner)))
            ids = np.flatnonzero((up + down) > 0.0)
            coeff = np.column_stack((up[ids], -down[ids]))
            if fit is not None:
                t = (a[ids] - inner) / (outer - inner)
                gate = _fade((t - 0.125) / 0.219) * _fade((0.962 - t) / 0.131)
                banks = np.column_stack((upper[ids], lower[ids])) * (front[ids] * gate)[:, None]
                self.banks[side] = (t, banks)
            # The globe's centre is fixed. Subtract the bind pupil, not the
            # lens, so an inspection camera never steers the expression.
            self.sides.append((ids, coeff, row, grid, side, float(pupil[grid[10, 24], 1])))

    def __call__(self, snapshot):
        eye = snapshot.poses["eyes"]
        face = snapshot.poses["face"]
        blink = np.clip(face.weights.get("blink", 0.0), 0.0, 1.0)
        if blink >= 1.0:
            return snapshot
        cheek = np.clip(face.weights.get("cheek", face.weights.get("smile", 0.0)), 0.0, 1.0)
        brow = np.clip(face.weights.get("brow", 0.0), 0.0, 1.0)
        transform = face.joints["head"] @ self.inverse
        rotation, shift = transform[:3, :3], transform[:3, 3]
        result = face.vertices.copy()
        for ids, coeff, row, indices, side, bind_y in self.sides:
            lids = (face.vertices[row] - shift) @ rotation
            grid = (eye.vertices[indices] - shift) @ rotation
            lift = (grid[10, 24, 1] - bind_y) * 1000
            # Millimetres. Relax the lower lid away from the smile. Vertical
            # fixation pulls the upper margin along more than the lower one.
            upper = 0.86 + 0.045 * side + 0.38 * (brow - 0.14) - 0.20 * (cheek - 0.20) + 0.42 * lift
            lower = 0.67 - 0.030 * side - 0.39 * (cheek - 0.20) - 0.16 * lift
            if self.fit == "portrait":
                # Follow the optical excursion at the current sample. The
                # lower margin trails the upper one. Brow and cheek already
                # move with their respective native channels.
                upper = 0.14 + 0.32 * brow - 0.12 * cheek + 0.34 * lift
                lower = -0.15 * lift
            scale = (1.0 - blink) * (1.0 - 0.45 * blink)
            change = coeff * [upper, lower] * (0.001 * scale)
            if self.fit is not None:
                t, banks = self.banks[side]
                extra = _form(t, side, self.fit, cheek, side * eye.weights.get("look", 0.0))
                change += extra * banks * (0.001 * (1.0 - blink) ** 2)
            # Keep the free margin's measured depth over the moving globe.
            x = (face.vertices[ids] - shift) @ rotation[:, 0]
            dz = np.zeros(len(ids))
            for edge, dy in zip(lids, change.T):
                y = _curve(edge, x)
                dz += _front(grid, x, y + dy) - _front(grid, x, y)
            result[ids] += change.sum(1)[:, None] * rotation[:, 1] + dz[:, None] * rotation[:, 2]
            if self.round_rim:
                _round_lower(result, ids, row, grid, rotation, shift, blink)
        changed = face._replace(vertices=result)
        # The original upward target is extrapolated at negative weights.
        # Correct the sclera after following the unmodified globe, so the
        # lid trajectory and every attached follicle stay unchanged.
        if self.bind_globe is not None and eye.weights.get("up", 0.0) < -0.2:
            strength = _fade((-eye.weights["up"] - 0.2) / 0.45) * (1 - blink)
            eye = _socket_relief(eye, self.bind_globe, self.sides, rotation, shift, strength)
        return snapshot._replace(poses=dict(snapshot.poses, face=changed, eyes=eye))
