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


def _pigment(mm):
    x, y, z = mm.T
    # Taper to unity before crossing the mandible. The cylindrical
    # albedo includes a strong red cast under the submandibular fold.
    tissue = _ease((629 + 0.0024 * x**2 - y) / 8) * _ease((z - 10) / 35)
    upper = _ease((y - 602) / 23)
    side = _ease((abs(x) - 10) / 25) * upper
    return 1 + tissue[:, None] * np.column_stack((
        -0.035 - 0.12 * upper + 0.47 * side,
        -0.038 + 0.06 * upper + 0.43 * side,
        -0.14 + 0.21 * upper + 0.41 * side,
    ))


def _finish(tree):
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
    film.inputs[1].default_value = 0.56
    film.inputs[2].default_value = 0.72
    link(grain.outputs["Fac"], film.inputs[0])
    base = bs.inputs["Base Color"]
    link(mult(base.links[0].from_socket, mult(attr("ThroatPigment"), film.outputs[0])), base)
    bump = create("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.000135
    bump.inputs["Strength"].default_value = 0.72
    normal = bs.inputs["Normal"]
    link(normal.links[0].from_socket, bump.inputs["Normal"])
    link(grain.outputs["Fac"], bump.inputs["Height"])
    link(bump.outputs["Normal"], normal)
    link(bump.outputs["Normal"], bs.inputs["Coat Normal"])
    bs.inputs["Subsurface Weight"].default_value = 0.46
    bs.inputs["Coat Weight"].default_value = 0.022


def bind(rig):
    for name, part in (("face", "Neck"), ("outfit", "OutfitNeck")):
        actor = rig.source.actors[name]
        slot = next(i for i, p in enumerate(actor.parts) if p.name == part)
        mesh = rig.objects[name].data
        points = rig.face_subdivision.evaluate(actor.vertices) if name == "face" else actor.vertices
        mm = 1000 * points.astype(float)
        if len(mesh.vertices) != len(mm) or mesh.attributes.get("ThroatMM"):
            raise ValueError("Expected a fresh throat surface")
        for key, data in (("ThroatMM", mm), ("ThroatPigment", _pigment(mm))):
            attr = mesh.attributes.new(key, "FLOAT_VECTOR", "POINT")
            attr.data.foreach_set("vector", np.ascontiguousarray(data, dtype="f").ravel())
        _finish(mesh.materials[slot].node_tree)
        mesh.update()
