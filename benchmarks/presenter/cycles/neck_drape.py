"""Fitted crew at the base of the throat, rested on the clavicle. Native rest mm."""

from copy import copy

import numpy as np

if __package__:
    from .fabric import _bell, _ease, _panel
else:
    from fabric import _bell, _ease, _panel


def _slack(high, narrow):
    # Raising and narrowing at once compresses the last course on the
    # trapezius. Leave room for the turn of its shortest triangles.
    return 1 - 0.8 * high * narrow


def _offset(points, high, narrow, inhale):
    x, y, z = points.T
    a = np.abs(x)
    side = np.tanh(x / 16)
    lane = _ease((z - 11) / 24)
    # Widen the sternocleidomastoid and turn its front plane upwards a little.
    # Smooth the deep step beneath the jaw, preserving the chin and lower lip.
    rise = _ease((y - 575) / 25) * _ease((629 - y) / 24)
    tendon = a - 21 - 0.42 * (y - 598) - 0.85 * side
    volume = 0.71 + 4.20 * _bell(a - 30, 16) + 0.68 * _bell(tendon, 8.2)
    dz = rise * lane * _ease((56 - a) / 17) * volume
    # Round the transition into the upper trapezius.
    root = _bell(y - 612, 12.6) * _ease((630 - y) / 7)
    flank = _ease((a - 19) / 25) * _ease((69 - a) / 18) * _bell(z - 29, 28)
    dx = side * flank * root * (3.15 - 1.42 * high)
    # The clavicular belly broadens into the base. Avoid a sharp notch
    # where the tapered cut abuts the two sides of the first rib.
    fill = _bell(a - 37, 11) * _bell(z - 54, 12) * _bell(y - 605 - 3 * high, 11)
    dx += 1.8 * side * fill
    dz += 0.87 * fill
    # Round the side of the collar and give it a low shoulder. The same
    # field continues across the piping, raglan welts and all skin charts.
    binding = _ease((y - 530) / 30) * _ease((609 + 7 * high - y) / 16)
    front = lane * _ease((87 - a) / 28)
    push = (0.73 - 1.95 * high - 2.45 * narrow) * _ease((a - 28) / 26)
    dx += side * binding * front * push
    wave = _bell(x + 27, 21) - 0.35 * _bell(x - 30, 13)
    height = -1.04 + 2.54 * high + 1.18 * narrow
    height -= 1.73 * wave * (1 - high) * (1 - narrow)
    height += 0.35 * np.sin(x / 8.7) * _bell(z - 76, 15)
    dy = binding * front * height
    shoulder = _ease((a - 18) / 45) * _ease((156 - a) / 59) * _ease((y - 507) / 69)
    dy += narrow * shoulder * (4.90 + 0.9 * _bell(x + 45, 33))
    dy *= _ease((612 - y) / 13)
    # Lift and open the bib on the inhale with less motion at the neck.
    breath = inhale * front * _ease((604 - y) / 44) * _ease((y - 490) / 45)
    mould = _slack(high, narrow) * np.column_stack((dx, dy, dz))
    mould[:, 1] += 0.72 * breath
    mould[:, 2] += 1.05 * breath
    return mould * _ease((625 - y) / 5)[:, None]


def _fit(actor, high, narrow, outfit):
    """Transport rest normals by the inverse transpose at 0.01 mm spacing."""
    def move(p, n, inhale):
        mm = p.astype(float) * 1000
        # The head shares the rest warp but keeps all of its original
        # expression offsets, including the mandibular floor in an open vowel.
        active = (mm[:, 1] > 490) & (mm[:, 1] < 625)
        q = mm[active]
        eps = 0.01

        def delta(x):
            return _offset(x, high, narrow, inhale)

        grad = np.stack([(delta(q + d) - delta(q - d)) / (2 * eps) for d in eps * np.eye(3)], axis=1)
        turned = np.linalg.solve(grad + np.eye(3), n[active, :, None])[..., 0]
        turned /= np.linalg.norm(turned, axis=1, keepdims=True)
        pos, normal = np.zeros_like(p), np.zeros_like(n)
        pos[active] = delta(q) * 0.001
        normal[active] = turned - n[active]
        return pos, normal

    result = copy(actor)
    p, n = actor.vertices.astype(float), actor.normals.astype(float)
    base, normal = move(p, n, 0)
    result.vertices = (p + base).astype(actor.vertices.dtype)
    result.normals = (n + normal).astype(actor.normals.dtype)
    if outfit:
        dp, dn = actor.deltas[0]
        raised, turn = move(p + dp, n + dn, 1)
        result.deltas = [((dp + (raised - base)).astype(dp.dtype), (dn + (turn - normal)).astype(dn.dtype))]
    return result


def _smooth(actor, slack):
    ids = next(p.faces for p in actor.parts if p.name == "OutfitNeck")
    grid = _panel(ids[:15 * 46 * 2], 16)
    p = actor.vertices[grid] * 1000
    # Relax the steep lateral change in skin direction. Keep the jaw rim
    # and lower loop fixed, as the lip belongs to another shading group.
    x, _, z = p[:, :-1].transpose(2, 0, 1)
    w = slack * _ease((abs(x) - 19) / 16) * _ease((z - 16) / 18)
    w *= _ease(np.arange(16)[:, None] / 4) * _ease((15 - np.arange(16)[:, None]) / 4)

    def mix(n):
        g = n[grid[:, :-1]].copy()
        for _ in range(5):
            flank = 0.5 * (np.roll(g, 1, axis=1) + np.roll(g, -1, axis=1))
            along = 0.5 * (np.roll(g, 1, axis=0) + np.roll(g, -1, axis=0))
            g += w[:, :, None] * (0.21 * along + 0.41 * flank - 0.62 * g)
        g /= np.linalg.norm(g, axis=2, keepdims=True)
        n[grid[1:-1, :-1]] = g[1:-1]
        n[grid[1:-1, -1]] = g[1:-1, 0]
        return n

    dp, dn = actor.deltas[0]
    raised = mix(actor.normals + dn)
    actor.normals = mix(actor.normals)
    actor.deltas[0] = (dp, raised - actor.normals)


def tailor(source):
    outfit = source.actors["outfit"]
    parts = {p.name: p.faces for p in outfit.parts}
    # 15 rows of 46 quads followed by the zipper between 46 and 162
    # segments. Reject the taller jersey, which has a different opening.
    if (
        tuple(outfit.shapes) != ("inhale",)
        or "OutfitRoll" not in parts
        or len(parts.get("OutfitNeck", ())) != 15 * 46 * 2 + 46 + 162
    ):
        raise ValueError("Neck fitting needs the fitted ribbed crew")
    rim = 1000 * outfit.vertices[_panel(parts["OutfitRoll"], 29)[0]]
    # Estimate height and rib taper from the actual rim of the garment.
    # The SDK take carries no tailoring parameters at playback.
    high = _ease((rim[:, 1].max() - 605) / 7)
    narrow = _ease((rim[:, 1].min() - 577 - 7 * high) / 9)
    shot = copy(source)
    shot.actors = dict(source.actors)
    for name in ("face", "outfit"):
        shot.actors[name] = _fit(source.actors[name], high, narrow, name == "outfit")
    _smooth(shot.actors["outfit"], _slack(high, narrow))
    return shot


def _field(mm):
    x, y, z = mm.T
    # Taper into the jaw. The boundary rises along the sides.
    flank = _ease((abs(x) - 19) / 26)
    return _ease((629 + 17 * flank - y) / 16) * _ease((z - 6) / 34)


def _pigment(mm, shadow=0):
    x, y, _ = mm.T
    upper = _ease((y - 595) / 28)
    side = _ease((abs(x) - 15) / 22) * upper
    # Preserve the crest above the collar. Compensate more for the
    # undershading on deeper swatches where the neck meets the jaw.
    lift = 0.5 * shadow * (_ease((y - 570) / 25) + _ease((y - 602) / 16))
    return 1 + _field(mm)[:, None] * np.column_stack((
        -0.06 - 0.12 * upper + 0.26 * side + (0.24 + 0.14 * side) * lift,
        -0.08 + 0.05 * upper + 0.32 * side + (0.16 + 0.04 * side) * lift,
        -0.16 + 0.15 * upper + 0.27 * side + 0.23 * lift,
    ))


def _flank(mm, rise):
    # The 46-segment join turns abruptly from below the jaw onto the
    # clavicle. Round the shading direction on both sides with a radial
    # bias in Blender axes (+X, -Z, +Y) about throat._AXIS, here in mm.
    x, y, z = mm.T
    a = np.arctan2(x, z - 27.7)
    w = _bell(abs(x) - 46, 14) * _bell(y - 604, 12) * _ease((z - 20) / 16)
    w *= _ease((626 - y) / 10)
    # Follow the rise of the turned rib near the sternomastoid.
    # The lower chart includes some steep, nearly edge-on triangles.
    up = 0.34 * rise * _bell(z - 58, 7) * _ease((abs(x) - 30) / 11)
    return 1.65 * w[:, None] * np.column_stack((np.sin(a), -np.cos(a), up))


def _swatch(rig, part, *, original=False):
    index = part.info["pbrMetallicRoughness"]["baseColorTexture"]["index"]
    texture = rig.source.gltf["textures"][index]["source"]
    image = rig.images[texture, "sRGB"]
    # One sample for both charts. In throat._maps the front 40% at
    # 604–613 mm excludes both the collar and the upper jaw blend.
    width, height = image.size
    if (width, height) != (384, 128):
        raise ValueError("Expected a 384 by 128 cylindrical neck texture")
    pixels = np.empty(width * height * 4, dtype="f")
    image.pixels.foreach_get(pixels)
    # Blender reads this packed 8-bit PNG bottom up in sRGB.
    chart = pixels.reshape(height, width, 4)[::-1]
    # Above 639 mm the donor map has no mottle or portrait grading.
    band = chart[20:34] if original else chart[60:69]
    swatch = np.median(band[:, 115:269, :3], axis=(0, 1))
    return np.where(swatch <= 0.04045, swatch / 12.92, ((swatch + 0.055) / 1.055) ** 2.4)


def _finish(tree, tint, shadow):
    create, link = tree.nodes.new, tree.links.new
    bs = tree.nodes["Principled BSDF"]

    def attr(name):
        node = create("ShaderNodeAttribute")
        node.attribute_name = name
        return node.outputs["Vector"]

    def mult(a, b):
        node = create("ShaderNodeVectorMath")
        node.operation = "MULTIPLY"
        link(a, node.inputs[0])
        link(b, node.inputs[1])
        return node.outputs[0]

    # Anchor the grain in rest millimetres across both skin charts.
    grain = create("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 1.15
    grain.inputs["Detail"].default_value = 1.35
    grain.inputs["Roughness"].default_value = 0.62
    link(attr("ThroatMM"), grain.inputs["Vector"])
    film = create("ShaderNodeMath")
    film.operation = "MULTIPLY_ADD"
    grain_gain = 0.60 + 0.17 * shadow
    film.inputs[1].default_value = grain_gain
    film.inputs[2].default_value = 1 - 0.5 * grain_gain
    link(grain.outputs["Fac"], film.inputs[0])
    base = bs.inputs["Base Color"]
    matte = create("ShaderNodeAttribute")
    matte.attribute_name = "ThroatDiffuse"
    colour = create("ShaderNodeMixRGB")
    link(matte.outputs["Fac"], colour.inputs[0])
    link(base.links[0].from_socket, colour.inputs[1])
    colour.inputs[2].default_value = (*tint, 1)
    link(mult(colour.outputs[0], mult(attr("ThroatPigment"), film.outputs[0])), base)
    bump = create("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.000135
    bump.inputs["Strength"].default_value = 0.72
    normal = bs.inputs["Normal"]
    relief = create("ShaderNodeVectorMath")
    relief.operation = "ADD"
    link(normal.links[0].from_socket, relief.inputs[0])
    link(attr("ThroatFlank"), relief.inputs[1])
    smooth = create("ShaderNodeVectorMath")
    smooth.operation = "NORMALIZE"
    link(relief.outputs[0], smooth.inputs[0])
    link(smooth.outputs[0], bump.inputs["Normal"])
    link(grain.outputs["Fac"], bump.inputs["Height"])
    link(bump.outputs["Normal"], normal)
    link(bump.outputs["Normal"], bs.inputs["Coat Normal"])
    bs.inputs["Subsurface Weight"].default_value = 0.46
    bs.inputs["Coat Weight"].default_value = 0.022


def _pin(data, subdivision):
    # Evaluate nonlinear fields once on the original 46 cut points. The
    # upper mesh has additional midpoints where the lower is still linear.
    if subdivision is not None:
        border = subdivision.cut[len(subdivision.neck):]
        data[border] = data[subdivision.pair[~subdivision.inside]].mean(axis=1)
    return np.ascontiguousarray(data, dtype="f").ravel()


def _balance(mm, gain, swatch, tint, amount):
    # The front-light lift overexposes the throat under a side window.
    # Estimate where the bake (portrait.periphery._throat) eases back
    # to the original swatch. Account for the additional diffuse mix
    # below so the two corrections disappear together above the jaw.
    _, y, z = mm.T
    grade = _ease((626 - y) / 11) * _ease((z - 6) / 34)
    bias = grade + (1 - grade) * amount
    expected = swatch + bias[:, None] * (tint - swatch)
    target = np.clip(np.maximum(swatch, 1e-5) / np.maximum(expected, 1e-5), 0.5, 1)
    weight = _ease((y - 568) / 35)
    return gain + weight[:, None] * np.minimum(target - gain, 0)


def bind(rig, *, balance=False):
    upper = next(part for part in rig.source.actors["face"].parts if part.name == "Neck")
    tint = _swatch(rig, upper)
    if balance:
        swatch = _swatch(rig, upper, original=True)
    shadow = 1 - _ease((tint[0] - 0.23) / 0.22)
    # A low collar has gentler slopes. Measure the fitted rim once for
    # both charts to preserve the shared direction across the cut.
    outfit = rig.source.actors["outfit"]
    roll = next(part.faces for part in outfit.parts if part.name == "OutfitRoll")
    rim = outfit.vertices[_panel(roll, 29)[0]]
    rise = _ease((1000 * rim[:, 1].max() - 605) / 7)
    for name, part in (("face", "Neck"), ("outfit", "OutfitNeck")):
        actor = rig.source.actors[name]
        slot = next(i for i, p in enumerate(actor.parts) if p.name == part)
        mesh = rig.objects[name].data
        subdivision = rig.face_subdivision if name == "face" else None
        points = subdivision.evaluate(actor.vertices) if subdivision is not None else actor.vertices
        mm = 1000 * points.astype(float)
        if len(mesh.vertices) != len(mm) or mesh.attributes.get("ThroatMM"):
            raise ValueError("Expected a fresh throat surface")
        amount = (0.47 - 0.13 * shadow) * _field(mm) * _ease((mm[:, 1] - 577) / 17)
        pigment = _pigment(mm, shadow)
        if balance:
            pigment = _balance(mm, pigment, swatch, tint, amount)
        for key, data in (
            ("ThroatMM", mm),
            ("ThroatPigment", pigment),
            ("ThroatFlank", _flank(mm, rise)),
        ):
            attr = mesh.attributes.new(key, "FLOAT_VECTOR", "POINT")
            attr.data.foreach_set("vector", _pin(data, subdivision))
        attr = mesh.attributes.new("ThroatDiffuse", "FLOAT", "POINT")
        attr.data.foreach_set("value", _pin(amount, subdivision))
        _finish(mesh.materials[slot].node_tree, tint, shadow)
        mesh.update()
