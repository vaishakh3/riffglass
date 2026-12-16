"""Optional Cycles skin for the presenter. Bind once, before attaching Folds."""

import numpy as np


_NAMES = ("SkinPositionMM", "SkinSurface", "SkinTransport")


def _ease(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def _guard(detail, skin):
    # Interpolate the anatomical masks on the same display topology as the
    # face. Protect the tear film, lip lining, neck cut and material boundaries.
    weight = np.ones(len(detail.to_glb))
    for name in ("l-eye", "r-eye"):
        weight[detail.rings[name]] = 0
    weight[detail.rings["mouth"]] = np.array([0, 0, 0, 0, 0, 0, 0.07, 0.44])[:, None]
    weight[detail.neck] = 0
    edge = weight[detail.pair].mean(axis=1)
    center = weight[detail.quads].mean(axis=1)
    mask = np.concatenate((weight, edge, center))
    mask[detail.faces[detail.slots != skin]] = 0
    mask[detail.cut] = 0
    return mask


def _profile(mm, mask):
    x, y, z = mm.T
    a = abs(x)
    cover = mask * _ease((z - 68) / 39) * _ease((y - 640) / 18) * _ease((811 - y) / 33)

    def patch(cx, cy, rx, ry):
        return np.exp(-(((a - cx) / rx) ** 2 + ((y - cy) / ry) ** 2))

    # The medial cheek and nose have more prominent follicles. The wider
    # malar pad is softer and scatters light deeper than the bridge.
    nasal = patch(4, 703, 11, 15) * _ease((z - 125) / 22)
    inner = patch(23, 701, 15, 14)
    pad = patch(38, 694, 22, 20)
    brow = patch(0, 737, 11, 20)
    forehead = patch(0, 761, 35, 21)
    chin = patch(3, 647, 19, 13)
    pores = np.clip(0.32 + 0.55 * inner + 0.46 * nasal + 0.16 * pad + 0.28 * chin, 0, 1)
    oil = np.clip(0.11 + 0.74 * nasal + 0.19 * inner + 0.38 * brow + 0.48 * forehead + 0.31 * chin, 0, 1)
    rough_delta = cover * (0.021 - 0.114 * oil)
    coat = 0.071 + cover * (0.15 * oil - 0.042)
    coat_rough = 0.23 + cover * (0.108 - 0.154 * oil)
    scatter = 0.00222 + cover * (0.00072 * pad + 0.00035 * chin - 0.00068 - 0.00019 * nasal)
    return np.column_stack((cover * pores, rough_delta, coat)), np.column_stack(
        (cover, coat_rough, scatter)
    )


def fields(detail, actor, seed):
    """Return three immutable-in-time vector fields in display vertex order."""
    skin = next(i for i, part in enumerate(actor.parts) if part.name == "Face")
    mm = 1000 * detail.evaluate(actor.vertices)
    surface, transport = _profile(mm, _guard(detail, skin))
    # Translate the pattern for each actor. Do not sample at the current
    # world-space position, which would slide the fine detail during speech.
    origin = np.array([0.0, 700.0, 120.0]) + np.random.default_rng(seed).uniform(-17, 17, 3)
    return tuple(np.ascontiguousarray(v, dtype="f") for v in (mm - origin, surface, transport))


def bind(rig, *, seed):
    """Publish the fields once on the welded head mesh. No per-frame updates."""
    mesh = rig.objects["face"].data
    data = fields(rig.face_subdivision, rig.source.actors["face"], seed)
    if len(mesh.vertices) != len(data[0]) or any(mesh.attributes.get(name) for name in _NAMES):
        raise ValueError("Expected an unmodified subdivided presenter face")
    for name, values in zip(_NAMES, data):
        attr = mesh.attributes.new(name, "FLOAT_VECTOR", "POINT")
        attr.data.foreach_set("vector", values.ravel())
    mesh.update()


def finish(tree, bs, normal, *, pigment=None):
    """Replace the original pore layer. Keep the imported tangent map and roughness."""
    node, link = tree.nodes.new, tree.links.new

    def attr(name):
        n = node("ShaderNodeAttribute")
        n.attribute_name = name
        return n.outputs["Vector"]

    def split(name):
        n = node("ShaderNodeSeparateXYZ")
        link(attr(name), n.inputs[0])
        return n.outputs["X"], n.outputs["Y"], n.outputs["Z"]

    def op(operation, *args, clamp=False):
        n = node("ShaderNodeMath")
        n.operation = operation
        n.use_clamp = clamp
        for socket, value in zip(n.inputs, args):
            if isinstance(value, (float, int)):
                socket.default_value = value
            else:
                link(value, socket)
        return n.outputs[0]

    coords = attr(_NAMES[0])
    pore, rough, coat = split(_NAMES[1])
    cover, coat_rough, scale = split(_NAMES[2])

    def noise(size, detail):
        n = node("ShaderNodeTexNoise")
        n.noise_dimensions = "3D"
        n.inputs["Scale"].default_value = size
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = 0.57
        link(coords, n.inputs["Vector"])
        return n.outputs["Fac"]

    # A 3D section through the cell field yields different opening sizes.
    # Smoothly taper each shallow pit into its rim. One cell is about 0.6 mm.
    grain = node("ShaderNodeTexVoronoi")
    grain.voronoi_dimensions = "3D"
    grain.feature = "F1"
    grain.inputs["Scale"].default_value = 1.69
    grain.inputs["Randomness"].default_value = 0.84
    link(coords, grain.inputs["Vector"])
    pit = node("ShaderNodeMapRange")
    pit.interpolation_type = "SMOOTHSTEP"
    pit.inputs["From Min"].default_value = 0.018
    pit.inputs["From Max"].default_value = 0.371
    pit.inputs["To Min"].default_value = 1.0
    pit.inputs["To Max"].default_value = 0.0
    link(grain.outputs["Distance"], pit.inputs["Value"])
    film = noise(0.28, 2.0)
    tension = noise(1.32, 1.3)
    weight = op("MULTIPLY_ADD", film, -0.62, -0.34)
    crease = op("MULTIPLY_ADD", pit.outputs["Result"], weight, op("MULTIPLY", tension, 0.37))
    bump = node("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.82
    bump.inputs["Distance"].default_value = 0.000112
    link(op("MULTIPLY", pore, crease), bump.inputs["Height"])
    link(normal, bump.inputs["Normal"])
    link(bump.outputs["Normal"], bs.inputs["Normal"])
    link(bump.outputs["Normal"], bs.inputs["Coat Normal"])

    # Correlated changes to the two lobes let the same film catch the
    # window on the nose and break into softer highlights on the cheeks.
    variation = op("MULTIPLY", cover, op("SUBTRACT", film, 0.5))
    source = bs.inputs["Roughness"].links[0].from_socket
    offset = op("MULTIPLY_ADD", variation, -0.15, rough)
    link(op("ADD", source, offset, clamp=True), bs.inputs["Roughness"])
    link(op("MULTIPLY_ADD", variation, 0.19, coat, clamp=True), bs.inputs["Coat Weight"])
    link(coat_rough, bs.inputs["Coat Roughness"])
    link(scale, bs.inputs["Subsurface Scale"])

    if pigment is not None:
        # Visibility, texture, motion and lens samples all come from Cycles.
        # Emit the same local relief driving the bump, and a pigment estimate
        # before subsurface scattering. Blue is surface occupancy.
        luma = node("ShaderNodeRGBToBW")
        link(pigment, luma.inputs[0])
        signal = node("ShaderNodeCombineXYZ")
        # Complement the pits with a less anisotropic band of slightly
        # larger features. Work in rest-space millimetres, never screen UVs.
        tuft = op("SUBTRACT", noise(0.98, 1.54), 0.5)
        tooth = op("MULTIPLY", pore, op("SUBTRACT", crease, 0.12))
        roughness = op("MULTIPLY_ADD", cover, tuft, tooth)
        link(op("ADD", roughness, 1.0), signal.inputs[0])
        link(luma.outputs[0], signal.inputs[1])
        signal.inputs[2].default_value = 1.0
        out = node("ShaderNodeOutputAOV")
        out.aov_name = "SkinSignal"
        link(signal.outputs[0], out.inputs["Color"])
