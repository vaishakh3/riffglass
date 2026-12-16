"""Rest-space cartilage, film and pore response on a fitted Cycles head.

A separate chart keeps the ridge and the deep folds out of the very narrow
head UVs. This layer only affects the material on the welded display mesh.
"""

import numpy as np

_NAME = "PinnaChart"
_SIZE = (48, 66)
_PX = 5
# Outer rim, lobe, antihelix and junction with the temple on each donor ear.
_ANCHORS = ((-1, (5414, 5429, 5519, 5434)), (1, (12013, 12028, 12118, 12033)))


def _ease(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def chart(detail, actor):
    """Project the two pinnae onto a shared anatomical plane in the rest pose."""
    p = detail.evaluate(actor.vertices) * 1000
    x, y, z = p.T
    normal = detail.normals(p)
    ids = detail.ids
    # Restrict the projection by donor region, depth and facing. The helix
    # curls toward the scalp, so allow steep slopes on the inside of the rim.
    band = (((5414 <= ids) & (ids <= 5769)) | ((12013 <= ids) & (ids <= 12366))).astype(float)
    cover = np.concatenate((band, band[detail.pair].mean(1), band[detail.quads].mean(1)))
    cover *= _ease((abs(x) - 61) / 6) * _ease((z - 22) / 9) * _ease((63 - z) / 5)
    cover *= _ease((y - 681) / 8) * _ease((746 - y) / 7)
    cover *= _ease((np.sign(x) * normal[:, 0] + normal[:, 2] + 1.08) / 1.3)

    # Measure approximately along the ear from its outer edge toward the
    # temple. Normalize each side separately in nominal chart millimetres.
    span = 0.7 * z - 0.714 * abs(x)
    out = np.zeros_like(p)
    for side, anchors in _ANCHORS:
        indices = np.searchsorted(ids, anchors)
        if (indices == len(ids)).any() or not np.array_equal(ids[indices], anchors):
            raise ValueError("Expected the ear landmarks of the portrait head")
        rim, lobe, ridge, joint = indices
        width, height = span[joint] - span[ridge], y[rim] - y[lobe]
        if not (width > 1 and height > 1):
            raise ValueError("Degenerate portrait ear landmarks")
        # Give even the guard vertices a continuous chart. Resetting UVs
        # outside the mask would streak the last triangles at the boundary.
        pick = side * x > 0
        out[pick, 0] = (18 + 22.5 * (span[pick] - span[ridge]) / width) / _SIZE[0]
        out[pick, 1] = (11 + 50 * (y[pick] - y[lobe]) / height) / _SIZE[1]
    u, v = out[:, :2].T
    cover *= _ease((v - 0.13) / 0.09) * _ease((0.99 - v) / 0.06) * _ease((0.91 - u) / 0.14)
    out[:, 2] = cover
    return np.ascontiguousarray(out, dtype="f")


def image():
    """Pack scene-linear colour multipliers and bump height into one image."""
    y, x = np.mgrid[: _SIZE[1] * _PX, : _SIZE[0] * _PX]
    x, y = (x + 0.5) / _PX, (y + 0.5) / _PX

    def oval(u, v, rx, ry, slope=0):
        return np.exp(-(((x - u) / rx) ** 2) - ((y - v - slope * (x - u)) / ry) ** 2)

    def line(start, control, end, radius):
        # Integrate Gaussian discs along a quadratic Bézier guide. Weights
        # include the local arc length. Ease off toward both ends.
        a, b, c = (np.asarray(q) for q in (start, control, end))
        n = 22
        t = (np.arange(n)[:, None] + 0.5) / n
        p = (1 - t) ** 2 * a + 2 * t * (1 - t) * b + t**2 * c
        speed = 2 * np.linalg.norm((1 - t) * (b - a) + t * (c - b), axis=1)
        gain = _ease((t[:, 0] * (1 - t[:, 0])) / 0.145) * speed / (n * radius * np.sqrt(np.pi))
        # Separable discs avoid one full image evaluation per sample.
        horizontal = np.exp(-(((x[0] - p[:, :1]) / radius) ** 2))
        vertical = np.exp(-(((y[:, :1] - p[:, 1]) / radius) ** 2))
        return (vertical * gain) @ horizontal

    # Roll the helix above the scapha. Split the antihelix around the fossa.
    rim = line((15, 57), (8, 44), (16.8, 30), 2.35)
    scapha = line((19, 57), (8.9, 42), (18.2, 28), 2.03)
    edge = line((11, 53), (23.5, 63.2), (36, 44), 2.3)
    hollow = line((11, 52.2), (23.5, 59.6), (35, 42), 2.1)
    ridge = line((18.9, 52), (9.5, 32.6), (26.6, 28.2), 2.89)
    fork = line((16, 42), (18.8, 46.4), (20.6, 54), 2.2)
    fossa = oval(22.9, 48.8, 4.2, 2.2, 0.29)
    branch = line((16, 40), (22, 45.6), (30, 47), 1.64)
    # The root of the helix separates the two conchal recesses.
    bowl = oval(24.8, 35.7, 6.5, 5.8, -0.17)
    concha = line((20.1, 45), (14.8, 32), (27, 30.5), 1.55)
    cymba = oval(25.8, 42.8, 5.8, 2.5, 0.26)
    root = line((23, 39.2), (26.3, 42.9), (34.7, 38), 1.63)
    tragus = oval(33.6, 33.6, 2.76, 4.25, 0.43)
    canal = oval(29.5, 34.8, 2.65, 3.56, 0.37)
    antitragus = oval(25.9, 29.6, 2.8, 2.33, 0.2)
    notch = line((25.4, 31.8), (30, 22.7), (34.9, 32.4), 1.28)
    lobe = line((14.3, 30), (18.5, 24.7), (27.2, 23.6), 1.78)
    fold = (
        0.31 * scapha
        + 0.52 * hollow
        + 0.29 * fossa
        + 0.36 * bowl
        + 0.17 * concha
        + 0.23 * cymba
        + 0.93 * canal
        + 0.78 * notch
        + 0.19 * lobe
    )
    rise = (
        0.17 * rim
        + 0.24 * edge
        + 0.36 * ridge
        + 0.24 * fork
        + 0.23 * branch
        + 0.28 * root
        + 0.53 * tragus
        + 0.46 * antitragus
    )
    tissue = (
        0.32 * oval(19.9, 50, 7.7, 6, -0.31)
        + 0.17 * scapha
        + 0.19 * oval(27.1, 32, 10.2, 6)
        + 0.16 * oval(22, 22, 8, 6)
    )
    # Fine creases flanking the inner roll and the lobe.
    crease = line((15.1, 31.6), (17.8, 24.8), (25.9, 22.9), 0.61)
    crease += 0.55 * line((19.1, 24.2), (23.3, 21.5), (26.2, 22), 0.45)
    crease += 0.48 * line((29.8, 30.6), (32.6, 34.1), (31.6, 37.8), 0.51)
    crease += 0.66 * line((12.4, 38.3), (12, 43), (15.8, 48.6), 0.51)
    crease += 0.33 * line((20.5, 39.5), (23.8, 45), (28.1, 44.6), 0.46)
    crease += 0.48 * line((25.4, 25.3), (32, 26.2), (33, 31), 0.38)
    crease += 0.54 * line((21, 35), (18.6, 31.3), (29, 29), 0.43)
    crease += 0.44 * line((18.7, 33.2), (18.1, 31.3), (24.1, 29), 0.53)
    fold += 0.126 * crease
    fold += 0.38 * oval(30.6, 26.8, 2.95, 1.7, 0.3) + 0.11 * oval(24.8, 38.8, 6, 4)
    fold += 0.24 * oval(19, 51, 6.6, 3.3, -0.13)
    tissue += 0.22 * oval(28, 19, 4.8, 6.8) + 0.11 * oval(18.4, 39, 5.5, 10)
    # Low-amplitude grain breaks up the broad surfaces, especially along
    # the inner roll. The pore layer uses the actor's own rest coordinates.
    grain = 0.0
    rng = np.random.default_rng(1197)
    for freq, amp in ((1.54, 0.056), (2.8, 0.038), (5.3, 0.023)):
        for _ in range(6):
            a = rng.uniform(0, 2 * np.pi)
            b = rng.uniform(0, 2 * np.pi)
            grain += amp * np.cos((np.sin(a) * x + np.cos(a) * y) * freq + b) / 3
    grain *= 0.75 + oval(17, 36, 4.3, 7.8)
    height = rise - 0.58 * fold + 0.09 * grain
    fold += grain
    rgba = np.empty(x.shape + (4,), dtype="f")
    rgba[:, :, :3] = np.exp(
        -(fold[..., None] * [0.61, 0.83, 0.87] + tissue[..., None] * [0.17, 0.62, 0.53])
    )
    rgba[:, :, 3] = 0.5 + 0.38 * height
    return rgba


def _shader(tree, relief):
    node, link = tree.nodes.new, tree.links.new
    bs = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    uv = node("ShaderNodeAttribute")
    uv.attribute_name = _NAME
    split = node("ShaderNodeSeparateXYZ")
    link(uv.outputs["Vector"], split.inputs[0])
    sample = node("ShaderNodeTexImage")
    sample.image = relief
    sample.interpolation = "Cubic"
    sample.extension = "EXTEND"
    link(uv.outputs["Vector"], sample.inputs["Vector"])
    target = bs.inputs["Base Color"]
    mix = node("ShaderNodeMixRGB")
    mix.blend_type = "MULTIPLY"
    link(split.outputs["Z"], mix.inputs[0])
    link(target.links[0].from_socket, mix.inputs[1])
    link(sample.outputs["Color"], mix.inputs[2])
    link(mix.outputs[0], target)

    # Mask the strength, never the differentiated height. Inherit both
    # the tangent map and the rest-space pores under the cartilage.
    bump = node("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.0038
    link(sample.outputs["Alpha"], bump.inputs["Height"])
    link(split.outputs["Z"], bump.inputs["Strength"])
    link(bs.inputs["Normal"].links[0].from_socket, bump.inputs["Normal"])
    link(bump.outputs["Normal"], bs.inputs["Normal"])
    link(bump.outputs["Normal"], bs.inputs["Coat Normal"])


def bind(rig):
    """Bind after the detailed skin and before the moving folds and film."""
    import bpy

    mesh = rig.objects["face"].data
    actor = rig.source.actors["face"]
    slot = next(i for i, p in enumerate(actor.parts) if p.name == "Face")
    coords = chart(rig.face_subdivision, actor)
    # Reuse the existing pore, film and scatter controls. Cover fades to
    # zero at the temples, so those skin fields remain unchanged there.
    fields = (("SkinSurface", (0.51, -0.054, 0.119)), ("SkinTransport", (0.67, 0.235, 0.00148)))
    if (
        len(mesh.vertices) != len(coords)
        or mesh.attributes.get(_NAME)
        or any(mesh.attributes.get(name) is None for name, _ in fields)
    ):
        raise ValueError("Expected the freshly bound detailed portrait skin")
    layer = mesh.attributes.new(_NAME, "FLOAT_VECTOR", "POINT")
    layer.data.foreach_set("vector", coords.ravel())
    for name, value in fields:
        attr = mesh.attributes[name]
        current = np.empty_like(coords)
        attr.data.foreach_get("vector", current.ravel())
        current += coords[:, 2:] * (value - current)
        attr.data.foreach_set("vector", current.ravel())

    rgba = image()
    relief = bpy.data.images.new(
        "Ear relief", rgba.shape[1], rgba.shape[0], float_buffer=True, is_data=True, alpha=True
    )
    relief.alpha_mode = "CHANNEL_PACKED"
    relief.pixels.foreach_set(rgba.ravel())
    relief.update()
    _shader(mesh.materials[slot].node_tree, relief)
    mesh.update()
