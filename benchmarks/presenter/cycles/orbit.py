"""Optional soft tissue over the movable lids of the Cycles display mesh.

Create Orbit(rig, lash, down, performer) after Lashes, then call apply(snapshot) after each
rig.apply(index), including exposure samples. No history or rig edits.
"""

import numpy as np


def _ramp(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _bell(t, width):
    return np.exp(-((t / width) ** 2))


def _margins(detail, p):
    """Register each curve to the actual lash margin in bind millimetres."""
    from lid_rings import SEAMS

    x = p[:, 0]
    hi, lo = np.empty_like(x), np.empty_like(x)
    for side, pair in zip((-1, 1), SEAMS):
        active = x * side >= 0
        for values, ids in zip((hi, lo), pair):
            arc = p[np.searchsorted(detail.ids, ids)]
            arc = arc[arc[:, 0].argsort()]
            values[active] = np.interp(x[active], arc[:, 0], arc[:, 1])
    return hi, lo


def _paint(detail, actor, skin):
    """Reduce the old baked crease where the overhang now shades itself."""
    p = actor.vertices[detail.to_glb].astype(float)
    edges = p[detail.pair].mean(1)
    centers = p[detail.quads[:, [0, 2]]].mean(1)
    x, y, z = 1000 * np.concatenate((p, edges, centers)).T
    a = abs(x)
    # Match the flat triangle charts and the crease path in complexion.py.
    top = y - (736.8 - 0.0258 * (a - 31.4) ** 2 + 0.061 * (a - 32) + 0.008 * x)
    orbital = _bell(a - 29, 16.3) * _ramp((a - 11.2) / 6) * _ramp((49 - a) / 6)
    orbital *= _ramp((z - 110) / 8) * _ramp((6 - abs(top)) / 3)
    orbital[detail.faces[detail.slots != skin]] = 0
    # The glTF paint already supplies warm lid colour. Keep the lash
    # shadow and lift the dark ink just outside the free edge.
    mask = np.zeros(len(p))
    for eye in ("r-eye", "l-eye"):
        mask[detail.rings[eye][3:6]] = [[0.28], [0.36], [0.035]]
    lid = np.r_[mask, mask[detail.pair].mean(1), mask[detail.quads[:, [0, 2]]].mean(1)]
    lid *= _ramp((a - 14) / 6.0) * _ramp((43 - a) / 4.5)
    return np.column_stack((lid, np.clip(top / 0.97, -12, 12), orbital * 0.16)).astype("f")


def _fitted_fold(detail, p, u, keep, upper, folds):
    """Reshape a narrow band of the movable upper lid in rest-space mm."""
    from lid_rings import SEAMS

    delta = np.zeros_like(upper)
    for side, pair, heights, confidence in zip(
        (-1, 1), SEAMS, folds["heightMm"], folds["confidence"]
    ):
        endpoints = np.asarray(pair[0])[[0, -1]]
        inner, outer = side * p[np.searchsorted(detail.ids, endpoints), 0]
        ids = np.flatnonzero((keep > 0) & (p[:, 0] * side > 0) & (u > 0.9) & (u < 8.4))
        if outer <= inner:
            raise ValueError("Expected an ordered upper lid margin")
        t = (side * p[ids, 0] - inner) / (outer - inner)
        height = np.interp(t, [0.3, 0.5, 0.7], heights)
        h = u[ids]
        d = h - height
        # Keep a full pretarsal roll, recessed sulcus and a rounded overhang.
        # A single image only supplies an approximate location.
        roll = 0.25 * _bell(d + 1.12, 0.95)
        sulcus = -0.57 * _bell(d - 0.04, 0.72)
        hood = 0.42 * _bell(d - 1.33, 1.15)
        falloff = keep[ids] * _ramp((h - 0.9) / 0.85) * _ramp((8.4 - h) / 2.50)
        blend = confidence * _ramp((t - 0.12) / 0.19) * _ramp((0.94 - t) / 0.19)
        delta[ids] = blend * (falloff * (roll + sulcus + hood) - upper[ids])
    return delta


def _closure(weights):
    return _ramp((weights.get("blink", 0.0) - 0.03) / 0.92)


class Tissue:
    def __init__(self, detail, actor, groom, down, performer, *, folds=None):
        if performer not in ("mira", "ines"):
            raise ValueError("Expected a presenter identity")
        ines = performer == "ines"
        self.detail = detail
        self.inverse = actor.inverse[list(actor.joints).index("head")]
        self.slot = next(i for i, part in enumerate(actor.parts) if part.name == "Face")
        self.pigment = _paint(detail, actor, self.slot)
        p = detail.evaluate(actor.vertices) * 1000.0
        x, y, z = p.T
        a, s = abs(x), np.sign(x)
        hi, lo = _margins(detail, p)

        # Leave both margins, waterline, brow support, socket and every
        # triangle carrying a lash in exactly the existing position.
        fixed = np.zeros(len(p), bool)
        fixed[detail.faces[detail.slots != self.slot]] = True
        fixed[detail.children.reshape(-1, 4, 4)[detail.brow_quads]] = True
        fixed[down.faces] = True
        for row in groom.rows:
            fixed[row.faces] = True
        pins = np.zeros(detail.count, bool)
        for eye in ("r-eye", "l-eye"):
            pins[detail.rings[eye][:5]] = True
        fixed[detail.children.reshape(-1, 4, 4)[pins[detail.quads].all(1)]] = True

        keep = (~fixed) * _ramp((z - 114) / 7.5)
        keep *= _ramp((a - 15.9) / 8.5) * _ramp((43.8 - a) / 6.9)
        # The pretarsal roll sits below the upper fold. Its tapered ends
        # vary with the nasal and temporal margins of this particular lid.
        t = (a - 29.7) / 12.5
        height = 3.58 + 0.21 * t - 0.88 * t**2 + 0.16 * s * (0.40 - t)
        if ines:
            height += 0.24 - 0.36 * t + 0.08 * s
        u = y - hi
        d = u - height
        upper = keep * _ramp((u - 1.10) / 1.05) * _ramp((8.4 - u) / 2.5)
        roll = (0.186 if ines else 0.235) * _bell(d + 1.58, 1.21)
        sulcus = -0.245 * _bell(d, 0.89)
        hood = (0.297 if ines else 0.234) * _bell(d - 1.48, 1.51)
        self.upper = upper * (roll + sulcus + hood)
        self.fold = None if folds is None else _fitted_fold(detail, p, u, keep, self.upper, folds)

        # A cushion of orbicularis over the cheek follows a shallower
        # curve than the rim, with the longest return on the temporal side.
        v = lo - y
        d = v - (3.19 + 0.26 * t - 0.42 * t**2 + 0.17 * s * (0.5 + t))
        if ines:
            d -= 0.36 * (0.8 + t)
        lower = keep * _ramp((v - 1.81) / 1.28) * _ramp((7.4 - v) / 2.1)
        self.lower = lower * ((0.254 if ines else 0.302) * _bell(d, 1.65) - 0.073 * _bell(d - 2.35, 1.14))
        active = (self.upper != 0) | (self.lower != 0)
        if self.fold is not None:
            active |= self.fold != 0
        self.active = np.flatnonzero(active)

    def offsets(self, weights):
        # Unroll the upper fold across closure. A raised cheek gathers
        # the lower cushion even while the lid sweeps over the globe.
        blink = _closure(weights)
        smile = np.clip(weights.get("cheek", weights.get("smile", 0.0)), 0, 1)
        brow = np.clip(weights.get("brow", 0.0), 0, 1)
        upper = (1 - 0.95 * blink) * (1 - 0.18 * brow)
        lower = 1.0 + 0.41 * smile + 0.13 * blink
        lift = self.upper if self.fold is None else self.upper + self.fold * (1 - blink)
        return (lift * upper + self.lower * lower) * 0.001

    def deform(self, face):
        points = self.detail.evaluate(face.vertices)
        forward = (face.joints["head"] @ self.inverse)[:3, 2]
        points[self.active] += self.offsets(face.weights)[self.active, None] * forward
        return points


def _plate(detail, actor, slot, folds):
    """Pin the texture transition and the measured sulcus to the welded mesh."""
    from lid_rings import SEAMS

    p = detail.evaluate(actor.vertices) * 1000.0
    x, y, z = p.T
    u = y - _margins(detail, p)[0]
    mask = _ramp((z - 114) / 7.5) * _ramp(u / 0.85) * _ramp((6.7 - u) / 2.8)
    mask[detail.faces[detail.slots != slot]] = 0
    inside = np.zeros(detail.count, bool)
    for eye in ("r-eye", "l-eye"):
        inside[detail.rings[eye][:4]] = True
    mask[detail.children.reshape(-1, 4, 4)[inside[detail.quads].all(1)]] = 0
    distance = np.zeros_like(x)
    cover = np.zeros_like(x)
    relaxed = np.zeros_like(x)
    for k, (side, pair) in enumerate(zip((-1, 1), SEAMS)):
        endpoints = np.asarray(pair[0])[[0, -1]]
        inner, outer = side * p[np.searchsorted(detail.ids, endpoints), 0]
        t = (side * x - inner) / (outer - inner)
        span = _ramp((t + 0.02) / 0.19) * _ramp((1.05 - t) / 0.23)
        cover += span * mask
        # Start blending back to unmodified skin before the rim curves
        # away. Feather farther inward at the canthi on a relaxed lid.
        taper = _ramp((t + 0.04) / 0.30) * _ramp((1.02 - t) / 0.30)
        relaxed += taper * mask * _ramp((6.25 - u) / 3.8)
        if folds:
            ids = side * x > 0
            height = np.interp(t[ids], [0.3, 0.5, 0.7], folds["heightMm"][k])
            distance[ids] = u[ids] - height
    strength = np.where(x < 0, *folds["confidence"]) if folds else 0.0
    fields = np.column_stack((relaxed, np.clip(distance, -12, 12), cover * strength)).astype("f")
    # Lay out texture with the eyelid extended. Its skin folds up as
    # the eye opens instead of smearing the texture over a blink.
    blink = actor.deltas[actor.shapes.index("blink")][0]
    rest = detail.evaluate(actor.vertices + blink) * 1000.0
    coords = (rest - [0.0, 730.0, 130.0]) * [1, 1.65, 1]
    return fields, coords.astype("f")


def _waterline_gain(pigment):
    """Limit the diffuse base of a wet margin relative to the nearby lower lid."""
    # Front-light reference swatch in linear RGB. Cap the root at the
    # existing material and retain a warmer residual at the fluid edge.
    # This estimates the tissue under the fluid. Reflections stay separate.
    root = np.clip(pigment / np.array([0.22, 0.094, 0.048]), 0.24, 1.0)
    return root, 0.18 + 0.82 * root


def _lower_skin(detail, actor):
    """Use the two lower rolls beyond the protected procedural lining."""
    p = detail.evaluate(actor.vertices) * 1000.0
    depth = _margins(detail, p)[1] - p[:, 1]
    ids = np.concatenate([detail.rings[eye][6:8] for eye in ("r-eye", "l-eye")]).ravel()
    return ids[(depth[ids] > 2.5) & (depth[ids] < 7.5)]


def _fluid_mix(material):
    # Both sides share this material. Leave tear_fluid, the camera
    # reflection and transparency untouched.
    bs = material.node_tree.nodes["Principled BSDF"]
    tint = bs.inputs["Base Color"].links[0].from_node
    if tint.type != "MIX_RGB" or tint.inputs[0].links[0].from_node.attribute_name != "tear_fluid":
        raise ValueError("Expected the fitted tear fluid shader")
    return tint


def _tint_waterline(material, pigment):
    tint = _fluid_mix(material)
    for i, gain in enumerate(_waterline_gain(pigment), 1):
        color = tint.inputs[i].default_value
        tint.inputs[i].default_value = (*(color[:3] * gain), color[3])


def _duct_colors(colors, pigment):
    """Ease chroma only where the corner is darker than the adjacent lid."""
    luma = np.array([0.2126, 0.7152, 0.0722])
    level = colors @ luma
    # One shared gain keeps the wet/dry gradient linear. Taper to zero
    # for lids as dark as the corner and cap the change at one stop.
    ratio = (pigment @ luma) / max(level.mean(), 1e-6)
    gain = 0.08 * _ramp(ratio - 1.0)
    return colors + gain * (level[:, None] - colors)


def _tint_duct(material, pigment):
    tint = _fluid_mix(material)
    colors = np.array([tuple(tint.inputs[i].default_value) for i in (1, 2)])
    for i, rgb in enumerate(_duct_colors(colors[:, :3], pigment), 1):
        tint.inputs[i].default_value = (*rgb, colors[i - 1, 3])


def _pigment(rig, slot, mask, waterline=None, duct=None):
    """Read both eyelids from the same packed atlas in the neutral pose."""
    actor = rig.source.actors["face"]
    ref = actor.parts[slot].info["pbrMetallicRoughness"]
    index = rig.source.gltf["textures"][ref["baseColorTexture"]["index"]]["source"]
    image = rig.images[index, "sRGB"]
    pixels = np.empty(len(image.pixels), dtype="f")
    image.pixels.foreach_get(pixels)
    w, h = image.size
    detail = rig.face_subdivision

    def median(ids):
        uv = actor.uvs[detail.to_glb[ids]]
        if not len(uv):
            raise ValueError("Expected visible fitted eyelid skin")
        x, y = np.clip((uv * [w, h]).astype(int), 0, [w - 1, h - 1]).T
        color = np.median(pixels.reshape(h, w, -1)[-y - 1, x, :3], axis=0)
        # Blender exposes packed 8-bit PNG pixels in sRGB. Use linear RGB
        # for the material, just like the glTF texture node.
        return np.where(color <= 0.04045, color / 12.92, ((color + 0.055) / 1.055) ** 2.4)

    ids = np.concatenate([detail.rings[eye][4:6] for eye in ("r-eye", "l-eye")]).ravel()
    upper = median(ids[mask[ids] > 0.55])
    if waterline is not None or duct is not None:
        lower = median(_lower_skin(detail, actor))
        if waterline is not None:
            _tint_waterline(waterline, lower)
        if duct is not None:
            _tint_duct(duct, lower)
    return (*upper, 1.0)


def _adjust(mesh, slot, pigment, plate=None, pigment_mean=None):
    attr = mesh.attributes.new("OrbitalTint", "FLOAT_VECTOR", "POINT")
    attr.data.foreach_set("vector", pigment.ravel())
    tree = mesh.materials[slot].node_tree
    link = tree.links.new
    node = tree.nodes.new
    value = node("ShaderNodeAttribute")
    value.attribute_name = attr.name
    split = node("ShaderNodeSeparateXYZ")
    link(value.outputs["Vector"], split.inputs[0])
    lid, distance, crease = split.outputs

    def math(op, *args):
        n = node("ShaderNodeMath")
        n.operation = op
        for socket, value in zip(n.inputs, args):
            if isinstance(value, float):
                socket.default_value = value
            else:
                link(value, socket)
        return n.outputs[0]

    phase = math("MULTIPLY", distance, distance)
    weight = math("EXPONENT", math("MULTIPLY", phase, -1.0))
    lift = math("MULTIPLY_ADD", crease, weight, lid)
    bs = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    color = bs.inputs["Base Color"]
    mul = node("ShaderNodeMixRGB")
    mul.blend_type = "MULTIPLY"
    link(lift, mul.inputs[0])
    link(color.links[0].from_socket, mul.inputs[1])
    mul.inputs[2].default_value = (1.93, 2.15, 1.96, 1.0)
    link(mul.outputs[0], color)
    if plate is None:
        return None

    def attribute(name, values):
        attr = mesh.attributes.new(name, "FLOAT_VECTOR", "POINT")
        attr.data.foreach_set("vector", values.ravel())
        coords = node("ShaderNodeAttribute")
        coords.attribute_name = attr.name
        return coords.outputs["Vector"]

    coords = attribute("LidPlate", plate[0])
    split = node("ShaderNodeSeparateXYZ")
    link(coords, split.inputs[0])
    mask, distance, confidence = split.outputs

    # Reduce the contrast of skin texels that stretch as the lid unfurls.
    # Keep the tint of this identity, independent of the illumination.
    opening = node("ShaderNodeValue").outputs[0]
    blend = node("ShaderNodeMixRGB")
    amount = math("MULTIPLY_ADD", opening, -0.91, 0.91)
    link(math("MULTIPLY", mask, amount), blend.inputs[0])
    link(mul.outputs[0], blend.inputs[1])
    blend.inputs[2].default_value = pigment_mean

    # Profile evaluated after interpolation, narrower than a triangle.
    # Fade the same submillimetre crease out of both colour and normals.
    phase = math("MULTIPLY", distance, distance)
    profile = math("EXPONENT", math("MULTIPLY", phase, -1.0 / 0.34**2))
    groove = math("MULTIPLY", profile, math("MULTIPLY", confidence, opening))
    tint = node("ShaderNodeMixRGB")
    tint.blend_type = "MULTIPLY"
    link(groove, tint.inputs[0])
    link(blend.outputs[0], tint.inputs[1])
    tint.inputs[2].default_value = (0.125, 0.069, 0.049, 1.0)
    # A faint texture on the relaxed skin avoids a uniform patch as
    # the original albedo opens out. Pigment and relief share a field.
    grain = node("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 0.76
    grain.inputs["Detail"].default_value = 1.35
    link(attribute("LidExtendedMM", plate[1]), grain.inputs["Vector"])
    tooth = math("MULTIPLY", mask, math("SUBTRACT", grain.outputs["Fac"], 0.5))
    texture = node("ShaderNodeVectorMath")
    texture.operation = "SCALE"
    link(tint.outputs[0], texture.inputs[0])
    link(math("MULTIPLY_ADD", tooth, 0.35, 1.0), texture.inputs["Scale"])
    link(texture.outputs["Vector"], color)
    depth = math("MULTIPLY_ADD", tooth, 0.25, groove)
    for name in ("Normal", "Coat Normal"):
        normal = bs.inputs[name]
        bump = node("ShaderNodeBump")
        bump.invert = True
        bump.inputs["Distance"].default_value = 0.000155
        link(depth, bump.inputs["Height"])
        link(normal.links[0].from_socket, bump.inputs["Normal"])
        link(bump.outputs["Normal"], normal)
    return opening


class Orbit:
    def __init__(
        self, rig, lash, down, performer, *, folds=None, portrait=False, trough=None,
        waterline=None, duct=None, relief=None,
    ):
        self.mesh = rig.objects["face"].data
        self.tissue = Tissue(
            rig.face_subdivision, rig.source.actors["face"], lash.groom, down.groom, performer,
            folds=folds,
        )
        slot = self.tissue.slot
        plate = mean = None
        if portrait:
            plate = _plate(rig.face_subdivision, rig.source.actors["face"], slot, folds)
            mean = _pigment(rig, slot, plate[0][:, 0], waterline, duct)
        self._opening = _adjust(self.mesh, slot, self.tissue.pigment, plate, mean)
        self._trough = None
        if trough is not None:
            from tear_trough import TearTrough

            detail = self.tissue.detail
            points = detail.evaluate(rig.source.actors["face"].vertices) * 1000
            lower = _margins(detail, points)[1]
            self._trough = TearTrough(
                self.mesh, slot, detail, points, lower, trough, relief=relief
            )

    def apply(self, snapshot):
        from bridge import BASIS, _floats

        face = snapshot.poses["face"]
        if self._opening is not None:
            self._opening.default_value = 1.0 - _closure(face.weights)
        if self._trough is not None:
            self._trough.apply(face.weights)
        p = self.tissue.deform(face)
        n = self.tissue.detail.normals(p)
        mesh = self.mesh
        mesh.attributes["position"].data.foreach_set("vector", _floats(p @ BASIS[:3, :3].T))
        mesh.update()
        mesh.normals_split_custom_set_from_vertices(n @ BASIS[:3, :3].T)
