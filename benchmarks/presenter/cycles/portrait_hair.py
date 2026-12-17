"""Trace fine strands over a fitted hairline and record their visible directions.

Work once in the closed groom's bind frame. The fitted panels, not a photograph
or a camera, supply all roots and contour guides. Distances along the edge and
the following offsets are millimetres. Blender points and radii are metres.
"""

import numpy as np

from cycles_hair import _in_skin, _ramp, _sample_grid, _skin_triangles, _unit
from groom import _write
from hair_breakup import _coords, _hairline, _longitude
from parting import _radial


def _band(path):
    with np.load(path, allow_pickle=False) as data:
        style = str(data.get("groom", ""))
        if not data.get("closedBrush", False) or style not in {"loose-knot", "ponytail", "textured"}:
            raise ValueError("--portrait-hair needs a traced loose knot, ponytail or textured knot")
        if not np.array_equal(data["grids"][:6], [[0, 28, 30], [0, 25, 30], [0, 17, 30]] * 2):
            raise ValueError("Expected the six presenter scalp grids")
        cap = data["xyz"][:4200].astype(float).reshape(140, 30, 3)
    # Front and temple panels, omitting the duplicated seam at each join.
    band = np.concatenate((cap[29:53][::-1], cap[:28][::-1], cap[71:98], cap[99:123]))
    edge = band[:, 0]
    arc = np.r_[0, np.linalg.norm(np.diff(edge, axis=0), axis=1).cumsum()] * 1000
    phi = _longitude(edge)
    if not np.isfinite(band).all() or np.any(np.diff(phi) <= 0) or not 100 < arc[-1] < 500:
        raise ValueError("Expected distinct ordered portrait hairline guides")
    return style, band, arc


def _families(path, skin, density, seed=6731):
    """Irregular clusters sharing a sweep, with independent loose crossings."""
    if not 0 < density <= 1:
        raise ValueError("Expected positive portrait hair density up to one")
    style, band, arc = _band(path)
    rng = np.random.default_rng(seed)
    lo, hi = np.interp([-1.15, 1.16], _longitude(band[:, 0]), arc)
    n = max(1, round((hi - lo) * 0.51))
    widths = rng.uniform(0.62, 1.42, n)
    edges = lo + (hi - lo) * np.r_[0, np.cumsum(widths)] / sum(widths)
    number = np.rint(widths * rng.uniform(6, 30, n) * density).astype(int)
    idx = np.repeat(np.arange(n), number)
    if not len(idx):
        raise ValueError("Increase --density to plant at least one portrait strand")

    def group(a, b):
        return rng.uniform(a, b, (n, 1))[idx]

    def strand(a, b):
        return rng.uniform(a, b, (len(idx), 1))

    textured = style == "textured"
    t = np.linspace(0, 1, 49 if textured else 26)[None]
    arch = np.sin(np.pi * t)
    slots = np.diff(edges)[idx, None]
    center = (edges[:-1] + np.diff(edges) * rng.uniform(0.24, 0.76, n))[idx, None]
    x = np.interp(center, arc, band[:, 0, 0]) * 1000
    knot = style == "loose-knot"
    side = np.tanh((x + 12.5) / 8) if knot else np.tanh((x + 8) / 13)
    wave = group(0, 2 * np.pi)
    inner = group(0, 1) < 0.14
    loose = strand(0, 1) < 0.11
    flare = group(0, 1) < 0.13
    depth = group(-1.9, 4.1) + strand(-2.5, 2.2) + 0.88 * np.sin(0.27 * x)
    depth -= 4.1 * inner + 1.9 * loose
    offset = slots * (strand(-0.49, 0.49) + 0.13 * strand(-1, 1))

    # The group narrows at the crest. The knot also has a soft, off-centre
    # reverse bend. Its depth is independent of the projected camera angle.
    frequency = group(5.8, 11.8)
    turn = group(-2.65, 3.5)
    curl = group(1.05, 3.25)
    drift = (side * (5 if knot else 2.2) + turn) * np.sin(np.pi * t * 1.7)
    drift += turn * 1.7 * t + curl * np.sin(wave + frequency * t) * arch
    drift += 0.88 * np.cos(x * 0.17) * np.sin(11 * t)
    drift += 1.68 * np.sin(t * 4.11 + wave) * arch + 1.7 * inner * arch
    drift += offset * (1 - 0.56 * arch) + strand(-0.8, 0.8) * arch
    drift += strand(-0.18, 0.18) * np.sin(strand(14, 28) * t + wave)
    drift += loose * strand(-3.6, 3.6) * arch
    if knot:
        central = np.exp(-((x + 2) / 22) ** 2)
        drift += central * (2.65 * np.sin(8.5 * t) + 0.5 * np.cos(17 * t) * arch)
        drift += 1.75 * side * np.sin(7 * t) * arch - 0.7 * arch
        drift += loose * central * 2.6 * np.sin(13 * t)
        depth -= 1.08 * central

    elif textured:
        # Tightly coiled growth needs short turns in both tangent axes.
        bend = wave + t * group(23, 42) + strand(-0.34, 0.34)
        coil = (group(0.91, 1.77) + strand(-0.24, 0.22)) * arch ** 0.82
        drift += coil * np.sin(bend) * np.where(group(0, 1) > 0.5, 1, -1)
    else:
        # Fine flyaways escaping a high ponytail before the steeper pull.
        side = np.tanh((x + 1.8) / 10)
        drift += side * (4.6 + 5.1 * loose) * np.sin(6.3 * t) * (1 - t)
        drift += loose * strand(-4.5, 4.5) * np.sin(9 * t)
        depth -= 3.3 * loose

    station = t * (group(8.4, 13.7) + strand(-0.72, 0.87))
    lane = np.interp(center + drift, arc, np.arange(len(arc)))
    grid = np.empty((*lane.shape, 3))
    for start in range(0, len(idx), 256):
        batch = slice(start, start + 256)
        values = _sample_grid(band, lane[batch].ravel(), station[batch].reshape(-1, 1))
        grid[batch] = values.reshape(grid[batch].shape)
    normal = _radial(grid)
    tangent = _unit(np.gradient(grid, axis=1))
    upward = _unit(tangent - normal * np.sum(tangent * normal, axis=-1, keepdims=True))
    rise = group(1.3, 4.8) + 1.6 * inner + flare * 2.6
    rise += loose * strand(0, 5.1) + strand(-0.73, 0.97)
    loft = (rise + group(0.35, 1.4) * np.sin(frequency * t + wave)) * np.sin(np.pi * _ramp(t)) ** 0.63
    if knot:
        loft += (1.15 * np.cos(t * 7.63 + wave) + 1.82 + loose * 2.1) * arch
    loft += 0.19 * np.cos(26 * t + strand(0, 5)) * arch
    loft += group(0.3, 1.7) * _ramp(t / 0.15) * (1 - _ramp((t - 0.39) / 0.34))
    loft -= 2.4 * _ramp((t - 0.7) / 0.3)
    if textured:
        loft += coil * np.cos(bend) + 2.11 * arch
    p = grid + (normal * loft[..., None] + upward * (depth * (1 - _ramp(t / 0.43)))[..., None]) * 0.001

    # Only retain a follicle with a real skin hit, an exposed next point,
    # distinct controls and no local foldback. Taper both ends.
    axis = _radial(p[:, 0])
    hit = _in_skin(p[:, 0], axis, skin)
    keep = np.isfinite(hit)
    sink = np.where(keep, hit, 0)[:, None] - strand(0.00018, 0.00038)
    p += axis[:, None] * (sink * (1 - _ramp(t / 0.20)))[..., None]
    keep &= _in_skin(p[:, 1], _radial(p[:, 1]), skin) < -0.00005
    delta = np.diff(p, axis=1)
    tangent = _unit(delta)
    keep &= ((tangent[:, :-1] * tangent[:, 1:]).sum(-1) > 0.36).all(1)
    keep &= (np.linalg.norm(delta, axis=2) > 0.00025).all(1)
    if not keep.any():
        raise ValueError("No portrait follicles met the fitted skin")
    width = strand(22e-6, 44e-6) * (1 - 0.33 * inner - 0.18 * loose)
    radius = width * (0.22 + 0.78 * _ramp(t / 0.19)) * (1 - 0.96 * _ramp((t - 0.67) / 0.33))
    tone = group(0.57, 0.79) + strand(-0.055, 0.052)
    tone = 0.662 + 0.74 * (tone - 0.69) if knot else 0.79 + 0.4 * (tone - 0.59)
    if textured:
        tone = np.where(strand(0, 1) < 0.052, strand(0.22, 0.34), tone)
    if style == "ponytail":
        radius *= 0.78
    return p[keep].astype("f"), radius[keep].astype("f"), tone[keep, 0].astype("f")


def _tangents(points, offsets):
    # Neighbouring curves are unrelated, even when their endpoints coincide.
    delta = np.diff(points, axis=0)
    tangent = np.gradient(points, axis=0)
    tangent[offsets[:-1]] = delta[offsets[:-1]]
    tangent[offsets[1:] - 1] = delta[offsets[1:] - 2]
    return np.ascontiguousarray(_unit(tangent), dtype="f")


def _flow(data, scene, pigment_name="MiraPigmentVariation"):
    points = np.empty((len(data.points), 3), dtype="f")
    data.attributes["position"].data.foreach_get("vector", points.ravel())
    offsets = np.empty(len(data.curves) + 1, dtype="i")
    data.curve_offset_data.foreach_get("value", offsets)
    attr = data.attributes.new(name="Hairstroke", type="FLOAT_VECTOR", domain="POINT")
    attr.data.foreach_set("vector", _tangents(points, offsets).ravel())

    # Keep the shader output in view space. Only paths actually hitting a
    # strand contribute. Pass the actual pigment offset through Z. The
    # integrated A channel gives coverage under the same shutter.
    tree = data.materials[0].node_tree
    passes = scene.view_layers[0].aovs
    layer = next((aov for aov in passes if aov.name == "HairFlow"), None)
    if layer is None:
        layer = passes.add()
        layer.name, layer.type = "HairFlow", "COLOR"
    read = tree.nodes.new("ShaderNodeAttribute")
    read.attribute_name = attr.name
    camera = tree.nodes.new("ShaderNodeVectorTransform")
    camera.vector_type, camera.convert_from, camera.convert_to = "VECTOR", "OBJECT", "CAMERA"
    tree.links.new(read.outputs["Vector"], camera.inputs["Vector"])
    split = tree.nodes.new("ShaderNodeSeparateXYZ")
    tree.links.new(camera.outputs["Vector"], split.inputs[0])
    pair = tree.nodes.new("ShaderNodeCombineXYZ")
    for i in range(2):
        tree.links.new(split.outputs[i], pair.inputs[i])
    pigment = tree.nodes.new("ShaderNodeAttribute")
    pigment.attribute_name = pigment_name
    tree.links.new(pigment.outputs["Fac"], pair.inputs[2])
    out = tree.nodes.new("ShaderNodeOutputAOV")
    out.aov_name = layer.name
    tree.links.new(pair.outputs[0], out.inputs["Color"])
    data.update_tag()


def _envelope(skin):
    # Supporting lines contain the whole projected display skin, including
    # the ears. For a fixed direction the maximum over triangle corners
    # also bounds every interior point.
    angle = np.linspace(-np.pi / 2, np.pi / 2, 91)
    axis = np.stack([np.sin(angle), np.cos(angle)], axis=-1)
    points = np.unique(skin.reshape(-1, 3)[:, [0, 2]], axis=0)
    return axis, (points @ axis.T).max(axis=0)


def _settle(paths, envelope, fringe):
    """Ease excess lift toward the scalp on the free lengths in bind space."""
    from groom import _limit

    axis, support = envelope
    x, y, z = paths.transpose(2, 0, 1)
    a = np.clip(np.arctan2(x, z - 0.746) / np.pi + 0.5, 0, 1) * (len(axis) - 1)
    i = np.minimum(a.astype(int), len(axis) - 2)
    u = a - i
    # Interpolate both planes, each a lower bound on positive clearance.
    direction = (1 - u[..., None]) * axis[i] + u[..., None] * axis[i + 1]
    clearance = x * direction[..., 0] + z * direction[..., 1]
    clearance -= (1 - u) * support[i] + u * support[i + 1]
    # Protect the fringe and ear contact and let the back fall separately.
    fade = _ramp((z - 0.746) / 0.025) * _ramp((y + 0.115) / 0.028)
    fade *= _ramp((0.018 - y) / 0.035)
    fade *= 0.58 + 0.42 * _ramp((abs(x) - 0.022) / 0.030)
    step = 0.0036 * fade * _ramp((clearance - 0.004) / 0.009)
    # Fade across the first and last free millimetres of each spline.
    arc = np.cumsum(np.linalg.norm(np.diff(paths, axis=1, prepend=paths[:, :1]), axis=2), axis=1)
    # Clamp both sides of any thinned fringe controls over a short
    # length of free growth. Distant parts of their shafts stay mobile.
    lo, hi = arc[:, 1:2], arc[:, -1:]
    if fringe is not None:
        lo = np.maximum.accumulate(np.where(fringe, arc, lo), axis=1)
        hi = np.minimum.accumulate(np.where(fringe, arc, hi)[:, ::-1], axis=1)[:, ::-1]
    step *= _ramp(np.minimum(arc - lo, hi - arc) / 0.013)
    move = np.zeros_like(paths)
    move[..., [0, 2]] = -step[..., None] * direction
    return _limit(paths, move)


def _crown(xyz, counts, skin, *, fringe=None):
    """Operate only on complete splines. Original guide data stay read-only."""
    envelope = _envelope(skin)
    starts = np.r_[0, counts.cumsum()[:-1]]
    for size in np.unique(counts):
        rows = starts[counts == size]
        for start in range(0, len(rows), 512):
            ids = rows[start : start + 512, None] + np.arange(size)
            band = None if fringe is None else fringe[ids]
            xyz[ids] = _settle(xyz[ids].astype(float), envelope, band)


def fit(fibre, rig, path, density, scene, *, crown=False):
    """Extend the existing object after the groom finish, before head motion."""
    skin = _skin_triangles(rig)
    extra = _families(path, skin, density)
    data = fibre.data
    offsets = np.empty(len(data.curves) + 1, dtype="i")
    data.curve_offset_data.foreach_get("value", offsets)
    counts = np.diff(offsets)
    xyz = np.empty((offsets[-1], 3), dtype="f")
    radius = np.empty(offsets[-1], dtype="f")
    pigment = np.empty(len(counts), dtype="f")
    data.attributes["position"].data.foreach_get("vector", xyz.ravel())
    data.attributes["radius"].data.foreach_get("value", radius)
    data.attributes["MiraPigmentVariation"].data.foreach_get("value", pigment)

    # Measure the fringe on the original paths before applying either finish.
    chart = _hairline(rig.source.actors["hair"], skin)
    phi, d, h = _coords(xyz, chart)
    frontal = _ramp((1.15 - abs(phi)) / 0.23) * _ramp((20 - d) / 11)
    frontal *= _ramp((h + 5) / 4) * _ramp((21 - h) / 9)
    radius *= 1.0 - 0.41 * frontal
    if crown:
        _crown(xyz, counts, skin, fringe=frontal > 0)
    _write(data, [extra], xyz, counts, radius, pigment, "MiraPigmentVariation")
    _flow(data, scene)
