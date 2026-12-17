"""Calibrate the Cycles brow fibres from fitted portrait cross sections."""

from types import SimpleNamespace

import numpy as np

from lashes import _anchors, _center, _ease, _unit

_STATIONS = np.array([0.0, 0.12, 0.34, 0.61, 0.84, 1.0])


def _crowding(path, width, across):
    """Estimate local shaft coverage and transverse separation in mm."""
    # Deposit each intermediate cross section's width times half the length
    # of each adjacent segment. The two middle controls carry most of the
    # visible shaft. Fit in rest space once so the pattern survives a turn.
    segment = np.linalg.norm(np.diff(path, axis=1), axis=2)
    area = 0.5 * (segment[:, :-1] + segment[:, 1:]) * width[:, None] * [1, 1, 0.88, 0.5]
    centres = path[:, 1:5].reshape(-1, 3)
    sigma = 0.68
    density = np.zeros(len(path))
    separation = np.zeros_like(density)
    # Limit peak memory with a small set of queries per block. The smoothing
    # length is fixed in physical units, independent of portrait resolution.
    for i in (2, 3):
        for start in range(0, len(path), 64):
            part = slice(start, start + 64)
            delta = path[part, None, i] - centres
            d2 = np.einsum("ijk,ijk->ij", delta, delta)
            weights = np.exp(d2 * (-0.5 / sigma**2)) * area.ravel() / (2 * np.pi * sigma**2)
            total = weights.sum(axis=1)
            drift = np.einsum("ij,ijk,ik->i", weights, delta, across[part, i])
            density[part] += 0.5 * total
            separation[part] += 0.5 * drift / np.maximum(total, 0.25)
    return density, separation


def _calibrate(model, rings, tip):
    """Read the fitted guides. All spatial calculations below use millimetres."""
    path = 1000 * _center(model.vertices.astype(float), rings, tip)
    cross = model.vertices[rings[:, :, 0]] - model.vertices[rings[:, :, 2]]
    width = np.linalg.norm(cross[:, 2], axis=1) * 1000
    across = _unit(cross)
    n = len(path)
    # Near the bridge, the upright fan follows a different growth direction
    # from the outer arch. Keep the two original silhouettes independent.
    sign = np.sign(path[:, 2, 0])
    head, tail, offset, density = np.zeros((4, n))
    for side in (-1, 1):
        ids = sign == side
        if not np.any(ids):
            continue
        x = side * path[ids, 2, 0]
        lo, hi = np.percentile(x, [1, 99])
        u = (x - lo) / max(hi - lo, 1e-6)
        head[ids] = 1 - _ease(u / 0.35)
        tail[ids] = _ease((u - 0.42) / 0.42)
        density[ids], offset[ids] = _crowding(path[ids], width[ids], across[ids])
    crowd = _ease((density - 0.82) / 1.35)
    rim = _ease((0.8 - density) / 0.55)
    rng = np.random.default_rng(7031)
    z = np.clip(rng.standard_normal(n), -1.75, 1.75)

    # Increase coverage where lighter, more neutral shafts previously let
    # too much orange skin show through. This is an empirical calibration of
    # the dark-brow guide's linear colours under the portrait studio light.
    rgb = model.colors[rings[:, 3, 0], :3]
    ratio = rgb[:, 2] / np.maximum(rgb[:, 0], 1e-6)
    # An achromatic or blue cast provides no evidence of warm skin bleed.
    neutral = _ease((ratio - 0.24) / 0.29) * (1 - _ease((ratio - 0.88) / 0.12))
    factor = (
        1.15
        - 0.42 * crowd
        - 0.28 * head
        + 0.34 * neutral
        + 0.21 * neutral * head
        + 0.12 * z
        + 0.054 * tail
    )
    diameter = np.clip(width * factor, 0.033, 0.141)
    radius = 0.5e-3 * diameter[:, None] * [0.55, 1, 0.935, 0.78, 0.44, 0.024]
    radius *= 1 + neutral[:, None] * [0.36, 0, 0.034, 0.17, 0.24, 0.09]
    level = rgb @ [0.08, 0.09, 0.12]
    level *= np.exp(-0.21 * z - 0.45 * neutral + 0.43 * crowd + 0.24 * rim)
    tone = np.clip(level, 0.0015, 0.064)[:, None] * [0.76, 1.1, 1.35]

    # Separate overlapping neighbours on their own moving transverse axes.
    # _Brows multiplies by u**1.38, so the root stays exactly in its original
    # socket. Ease the offset towards the middle of the shaft and limit tips.
    twist = np.clip(rng.standard_normal(n), -1.7, 1.7)
    shift = sign * (head * 0.93 + tail * 0.2) + offset * 0.95
    shift += twist * (0.39 + 0.42 * crowd)
    flex = np.clip(rng.standard_normal(n), -1.7, 1.7) * 0.41
    u = _STATIONS
    sweep = np.clip(shift[:, None] + flex[:, None] * (1 - u), -1.55, 1.55)
    side = 0.001 * (sweep / (u[None, :] + 0.13) ** 0.93)[..., None]
    return radius, tone, side


def profile(model, rings, tip):
    """Return fitted radii and linear hair colours without modifying the groom."""
    return _calibrate(model, rings, tip)[:2]


def fit(brow, model):
    """Configure a fresh portrait groom once, before evaluating the first pose."""
    brow.radius, tone, brow.side = _calibrate(model, brow.rings, brow.tip)
    # A small additional lift keeps the offset shafts above the brow ridge.
    brow.lift += 0.00015
    return tone


def _fan(path, cool):
    """Estimate the local growth direction from guides in rest-space mm."""
    # Blend the photographed spacing with a uniform rank per side. The
    # sparse head and tip need extra coverage between the main clumps.
    rng = np.random.default_rng(58395)
    centers = path[:, 2] * 0.60 + path[:, 3] * 0.40
    x, y, _ = centers.T
    sign = np.sign(x)
    start = x.copy()
    n = len(path)
    for side in (-1, 1):
        ids = np.flatnonzero(sign == side)
        if not len(ids):
            continue
        ids = ids[np.argsort(x[ids] * side)]
        span = np.linspace(x[ids[0]], x[ids[-1]], len(ids))
        blend = 0.22 + 0.19 * cool
        start[ids] = (1 - blend) * x[ids] + blend * span

    # Local linear regression separates arch slope from vertical spread.
    delta = start[:, None] - x
    weight = np.exp(-0.5 * (delta / 2.1) ** 2) * (sign[:, None] == sign)
    weight /= weight.sum(axis=1, keepdims=True)
    mx, my = weight @ x, weight @ y
    slope = (weight @ (x * y) - mx * my) / np.maximum(weight @ (x * x) - mx**2, 0.4)
    center = my + slope * (start - mx)
    residual = (y - center[:, None]) + np.clip(slope, -0.9, 0.9)[:, None] * delta
    spread = np.sqrt((weight * residual**2).sum(axis=1))
    spread = np.maximum(0.48, spread) * 1.08

    # Alternate the two edges without repeating a regular pattern. Sample
    # nearby directions on this side of the arch to retain an upright fan.
    phase = (np.arange(n) * 0.61803398875 + rng.uniform(0, 0.05, n)) % 1
    edge = np.where(phase < 0.59, -1, 1)
    offset = spread * edge * rng.uniform(0.42, 1.97, n)
    weight *= np.exp(-0.5 * ((residual - offset[:, None]) / 1.05) ** 2)
    weight /= np.maximum(weight.sum(axis=1, keepdims=True), 1e-10)
    axis = weight @ (path[:, -1, :2] - path[:, 0, :2])
    t = (abs(start) - abs(start).min()) / max(np.ptp(abs(start)), 1e-6)
    lead = 1 - _ease(t / 0.35)
    theta = np.arctan2(axis[:, 1], sign * axis[:, 0])
    theta += rng.normal(0, 0.079, n) + 0.185 * lead - 0.025 * edge
    length = np.linalg.norm(axis, axis=1)
    length *= rng.uniform(0.74, 1.07, n) * (1 - 0.18 * _ease((t - 0.6) / 0.4))
    u = _STATIONS - 0.455
    angle = theta[:, None] + u * (0.145 * edge[:, None])
    xy = np.column_stack(
        (
            start - lead * (0.73 + 1.05 * cool) * sign + rng.uniform(-0.44, 0.44, n),
            center + offset - 0.095 * spread,
        )
    )
    tangent = np.stack((np.cos(angle) * sign[:, None], np.sin(angle)), axis=2)
    return xy[:, None] + length[:, None, None] * u[None, :, None] * tangent, lead, t


def _attach(skin, detail, points):
    """Clip unsupported strays, then pin each remaining station to moving skin."""
    q = detail.to_glb[detail.quads[detail.brow_quads]]
    triangles = q[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
    # Bound peak memory when testing the clearance margin around each point.
    a, b, c = skin[triangles].transpose(1, 0, 2)
    e, f = b - a, c - a
    det = e[:, 0] * f[:, 1] - e[:, 1] * f[:, 0]
    pad = np.array([[0, 0], [0, 0.50], [0, -0.50], [0.50, 0], [-0.50, 0]])
    keep = np.empty(len(points), bool)
    for start in range(0, len(points), 32):
        section = slice(start, start + 32)
        near = points[section, :, None, :] + pad
        x, y = (0.001 * near.reshape(-1, 2)[:, None] - a[:, :2]).transpose(2, 0, 1)
        u = x * f[:, 1] - y * f[:, 0]
        v = y * e[:, 0] - x * e[:, 1]
        hit = (det > 1e-13) & (u >= 0) & (v >= 0) & (u + v <= det)
        keep[section] = hit.any(axis=1).reshape(len(near), -1).all(axis=1)
    if not keep.any():
        raise ValueError("No fine hair fits on the protected brow surface")
    ids, weights = _anchors(skin, triangles, 0.001 * points[keep].reshape(-1, 2), min_depth=0.095)
    return ids, weights, keep


class PortraitBrows:
    """Share fibre area with a finer set of independent follicles on the arch."""

    def __init__(self, brow, source, detail):
        self.main = brow
        model = source.actors["brows"]
        tone = fit(brow, model)
        path = 1000 * brow.positions(SimpleNamespace(poses=source.actors))
        rgb = model.colors[brow.rings[:, 3, 0], :3]
        cool = _ease((np.median(rgb[:, 2] / np.maximum(1e-6, rgb[:, 0])) - 0.25) / 0.28)
        xy, lead, extent = _fan(path, cool)
        self.faces, self.weights, keep = _attach(
            source.actors["face"].vertices.astype(float), detail, xy
        )
        n = len(path)
        rng = np.random.default_rng(4384)
        height = rng.uniform(0.13, 0.26, (n, 1))
        tip = rng.uniform(0.18, 0.35, (n, 1))
        lift = 0.13 + height * np.sin(np.pi * _STATIONS) + (tip - 0.13) * _STATIONS
        lift[:, 0] = -0.11
        self.lift = 0.001 * lift[keep, :, None]
        # Split projected area between the source guide and a thinner hair.
        # Denser, cooler portrait guides need more coverage at the bridge.
        a, c = brow.rings[:, 2, 0], brow.rings[:, 2, 2]
        width = np.linalg.norm(model.vertices[a] - model.vertices[c], axis=1)
        demand = _ease((np.median(width) * 1e6 - 100) / 31)
        scale = 1 + 0.23 * demand * _ease((extent - 0.16) / 0.29) + 0.41 * lead * cool
        main = brow.radius * 0.66 * (1 - 0.15 * lead * (1 - cool))[:, None]
        fine = brow.radius * 0.41 * scale[:, None]
        self.radius = np.concatenate((main, fine[keep]))
        self.pigment = np.concatenate((brow.pigment, brow.pigment[keep]))
        # Add a minority of lighter brown fibres. Keep the dark base and
        # vary the fine layer with the measured hue and guide width.
        z = rng.normal(size=2 * n)
        level = np.where(z < 0.65, 0.72, np.where(z < 1.26, 1.41, 4.0))
        color = np.concatenate((tone * [0.86, 0.96, 1.04], tone * [1.23, 1.13, 1.04]))
        color *= level[:, None]
        color *= 1 + cool * np.array([-0.15, 0.16, 0.32])
        color *= 1 + demand * np.array([-0.31, 0.15, 0.35])
        self.tone = np.clip(np.concatenate((color[:n], color[n:][keep])), 0.00073, 0.39)
        self.guides = np.r_[np.arange(n), np.flatnonzero(keep)]

    def positions(self, frame):
        face = frame.poses["face"]

        def sample(values):
            return np.einsum("ij,ijk->ik", self.weights, values[self.faces]).reshape(-1, 6, 3)

        fine = sample(face.vertices) + self.lift * _unit(sample(face.normals))
        return np.concatenate((self.main.positions(frame), fine))


def _reflectance(tone, guide):
    """Temper the cool studio correction while retaining the fitted density."""
    # The baked guides come from the darkest strokes in the source arch.
    # They include some skin and baked light. Borrow only a bounded hue,
    # leaving the base luminance and the two layers' variation independent.
    luma = np.array([0.2126, 0.7152, 0.0722])
    value = tone @ luma
    tint = guide / np.maximum((guide @ luma)[:, None], 1e-8)
    tint = 0.72 * np.clip(tint, 0.48, 1.85) + 0.28 * tone / value[:, None]
    color = tint * (value / (tint @ luma))[:, None]
    # retainHair expects a small centred offset, positive on darker hairs.
    # A one-stop change in shaft reflectance moves it by 0.048.
    pigment = np.clip(0.048 * np.log2(np.median(value) / value), -0.095, 0.095)
    return color, pigment


def apply(lash, source, *, detail=False):
    """Set up the portrait material and groom in the same bind pose."""
    brow = PortraitBrows(lash.groom.brows, source, lash.groom.detail)
    lash.groom.brows = brow
    tone = brow.tone
    if detail:
        rgb = source.actors["brows"].colors[brow.main.rings[:, 3, 0], :3]
        tone, pigment = _reflectance(tone, rgb[brow.guides])
    data = lash.brows.data
    data.add_curves([6] * (len(tone) - len(data.curves)))
    if hasattr(data, "set_types"):
        data.set_types(type="CATMULL_ROM")
    data.attributes["resolution"].data.foreach_set("value", np.full(len(tone), 3, dtype="i"))
    data.attributes["radius"].data.foreach_set("value", np.ascontiguousarray(brow.radius, "f").ravel())
    color = data.attributes.new(name="PortraitBrow", type="FLOAT_COLOR", domain="CURVE")
    rgba = np.column_stack((tone, np.ones(len(tone))))
    color.data.foreach_set("color", np.ascontiguousarray(rgba, "f").ravel())
    tree = data.materials[0].node_tree
    hair = next(n for n in tree.nodes if n.bl_idname == "ShaderNodeBsdfHairPrincipled")
    hair.parametrization = "COLOR"
    hair.inputs["Roughness"].default_value = 0.477
    hair.inputs["Radial Roughness"].default_value = 0.48
    hair.inputs["IOR"].default_value = 1.495
    value = tree.nodes.new("ShaderNodeAttribute")
    value.attribute_name = color.name
    tree.links.new(value.outputs["Color"], hair.inputs["Color"])
    if detail:
        from lashes import _place
        from portrait_hair import _flow

        # Broaden the longitudinal lobe and reduce white surface return
        # under the bright window. This is an effective finish for dark
        # brows, not a measurement of an individual cuticle.
        hair.inputs["Roughness"].default_value = 0.565
        hair.inputs["Radial Roughness"].default_value = 0.54
        hair.inputs["IOR"].default_value = 1.345
        offset = data.attributes.new(name="BrowPigment", type="FLOAT", domain="CURVE")
        offset.data.foreach_set("value", np.ascontiguousarray(pigment, "f"))
        _place(lash.brows, brow.positions(lash.rig.current))
        _flow(data, lash.rig.scene, offset.name)
    data.update_tag()
