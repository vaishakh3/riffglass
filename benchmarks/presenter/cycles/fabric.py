"""Optional fitted clothing for the Cycles presenter. No frame history or simulation."""

from copy import copy

import numpy as np


def _ease(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def _bell(d, width):
    return np.exp(-((d / width) ** 2))


def _fold(d, width):
    # A broad slack side falls into the narrower compressed side.
    return _bell(d, width) - 0.49 * _bell(d + 1.16 * width, 0.68 * width)


def _offset(mm, layer, inhale):
    """One continuous deformation per sewn assembly, in rest millimetres."""
    x, y, z = mm.T
    front = _ease((z - 9) / 39)
    relax = 1 - 0.29 * inhale
    zero = np.zeros_like(x)
    if layer == "merino":
        # The raised shoulder gathers more slack. Let both darts carry
        # through the inlaid welt so neither side of the seam can separate.
        left = y - 494 + 0.45 * (x + 67) - 0.002 * (x + 67) ** 2
        right = y - 469 - 0.47 * (x - 22) + 0.0018 * (x - 22) ** 2
        draw = 3.14 * _fold(left, 10.3) * _bell(x + 70, 56)
        draw += 2.76 * _fold(right, 12.5) * _bell(x - 33, 53)
        draw += 1.66 * _fold(y - 506 - 0.4 * (x + 118), 8.6) * _bell(x + 124, 37)
        chest = front * _ease((522 - y) / 18) * _ease((y - 381) / 64)
        # Give the outside of the roll a soft oblique fold. Preserve the
        # contact lip and hidden return at the throat.
        radius = np.hypot(x, z - 20)
        band = _ease((y - 537 - 0.0074 * x * x) / 10) * _ease((576 - y) / 10) * _ease((radius - 52) / 6)
        rise = 1.47 * _fold(y - 551 - 0.14 * x - 0.003 * x * x, 6.8) * _bell(x - 8, 41)
        rise += 1.28 * _fold(y - 561 + 0.34 * (x + 42), 5.8) * _bell(x + 45, 22)
        roll = band * front * rise / 61
        return np.column_stack((roll * x, zero, roll * (z - 20) + chest * draw * relax))

    if layer == "jersey":
        # Two softer folds between the open fronts, below the mock neck.
        panel = front * _ease((540 - y) / 17) * _ease((y - 410) / 38)
        slack = 1.84 * _fold(y - 511 - 0.55 * x, 9.7) * _bell(x - 4, 24)
        slack += 1.67 * _fold(x + 24 + 0.25 * (y - 488), 9.4) * _bell(y - 488, 35)
        # Carry the soft side roll down over the shoulder. The rib used
        # to draw in just above the yoke and expose the underside of the
        # jacket. Leave the lip against the throat and front grain alone.
        rim = _ease((np.hypot(x, z - 20) - 48) / 5) * _ease((abs(x) - 15) / 20)
        band = _ease((z + 2) / 17) * _ease((59 - z) / 14)
        band *= _ease((y - 574) / 11) * _ease((603 - y) / 8)
        lift = (0.78 + 1.10 * _ease((592 - y) / 8)) * band
        lift += 3.85 * _bell(y - 571, 7.4) * _bell(z - 40, 19)
        lift += 1.45 * _bell(y - 578.8, 5.4) * _bell(z - 56, 9.6)
        return np.column_stack((np.sign(x) * rim * lift, zero, panel * slack * relax))

    # Ease the back stand down around the neck. The taper ends before the
    # front notch. Every stitched edge and its thread follow the same field.
    nape = _ease((y - 567) / 34) * _ease((61 - z) / 32) * _ease((100 - np.hypot(x, z - 20)) / 32)
    dx = -0.056 * x * nape
    dy = -(5.4 + 0.015 * x) * nape
    dz = -0.024 * (z - 20) * nape
    # Ease the stand around the rolled rib. The higher left shoulder
    # leaves a little more slack. Taper the adjustment at the front notch
    # and spread it over both sides of the fold and the sewn shoulder.
    across, height, depth = x + dx, y + dy, z + dz
    side, left = abs(across), across < 0
    wing = _ease((side - 35) / 13) * _ease((89 - side) / 25)
    reach = _ease((depth + 10) / 24) * _ease((80 - depth) / 30)
    front_arc = _ease((depth - 21) / 33)
    low = _ease((594 + 2 * left - 0.19 * (depth - 20) - height) / 10)
    take = 2.05 + 1.47 * left + 4.56 * front_arc + low * (1.79 - 0.96 * front_arc)
    take -= (across > 0) * (0.21 + 1.11 * _bell(depth - 41, 17) * (0.7 + 0.3 * low))
    dx -= np.sign(across) * take * wing * reach * _ease((height - 571) / 13)
    tip = _ease((depth - 50) / 19) * _ease((94 - depth) / 24)
    dz -= (3.2 + left) * tip * _ease((height - 553) / 22) * _ease((75 - side) / 14)
    # Break the long, stiff collar planes at different heights. Keep all
    # displacement away from the pressed studs and buttonholes.
    bend = front * _ease((y - 481) / 21) * _ease((593 - y) / 22)
    crease = 2.63 * _fold(y - 542 - 0.34 * (x + 95), 12) * _bell(x + 93, 44)
    crease += 1.92 * _fold(y - 528 + 0.49 * (x - 92), 11.5) * _bell(x - 92, 36)
    curl = 2.30 * _bell(x + 69 + 0.29 * (523 - y), 10) * _bell(y - 518, 36)
    curl += 2.01 * _bell(x - 65 - 0.21 * (520 - y), 11) * _bell(y - 541, 31)
    return np.column_stack((dx, dy, dz + bend * (crease * relax + curl)))


def _fit(mm, normals, layer, inhale):
    # Map the normals by the inverse transpose of the same deformation.
    # Using the original smooth normals preserves the tiny seam bevels.
    eps = 0.01
    gradient = np.stack(
        [
            (_offset(mm + d, layer, inhale) - _offset(mm - d, layer, inhale)) / (2 * eps)
            for d in eps * np.eye(3)
        ],
        axis=1,
    )
    n = np.linalg.solve(gradient + np.eye(3), normals[..., None])[..., 0]
    n /= np.linalg.norm(n, axis=1, keepdims=True)
    return mm + _offset(mm, layer, inhale), n


def _panel(faces, rows, reverse=False):
    # Each source quad appears as two ordered triangles. Do not assume
    # the indexed vertex buffer retained the generator's vertex order.
    q = faces.reshape(rows - 1, -1, 6)
    g = np.vstack((np.column_stack((q[:, :, 0], q[:, -1, 5])), np.r_[q[-1, :, 1], q[-1, -1, 2]]))
    if not (
        np.array_equal(g[1:, :-1], q[:, :, 1])
        and np.array_equal(g[1:, 1:], q[:, :, 2])
        and np.array_equal(g[:-1, 1:], q[:, :, 5])
        and np.array_equal(q[:, :, 0], q[:, :, 3])
        and np.array_equal(q[:, :, 2], q[:, :, 4])
    ):
        raise ValueError("Expected a continuous presenter cloth panel")
    return g[:, ::-1] if reverse else g


def _round_edge(mm, n, parts):
    # Ease the knife-edge turn between the standing collar and the blade.
    # The reverse face of the stand meets the obverse of the point.
    for side in ("L", "R"):
        stand = _panel(parts["OutfitStand" + side], 6, side == "R")
        point = _panel(parts["OutfitPoint" + side], 18, side == "L")
        a, b = stand[-1], point[0]
        if not np.array_equal(mm[a], mm[b]):
            raise ValueError("Open collar fold")
        t = _ease((56 - mm[a, 2:3]) / 21)
        mm[a] = mm[b] = mm[a] + 0.23 * t * (mm[stand[-2]] + mm[point[1]] - 2 * mm[a])
        center = n[b] - n[a]
        center /= np.maximum(np.linalg.norm(center, axis=1, keepdims=True), 1e-8)
        for i, sign in ((a, -1), (b, 1)):
            new = n[i] + t * (sign * center - n[i])
            n[i] = new / np.linalg.norm(new, axis=1, keepdims=True)


def tailor(source):
    """Return an independent display rig. Only the outfit buffers differ."""
    original = source.actors["outfit"]
    if tuple(original.shapes) != ("inhale",):
        raise ValueError("Expected the presenter's signed inhale target")
    parts = {part.name: part.faces for part in original.parts}
    jacket = "OutfitDenimR" in parts
    groups = {"merino": []} if not jacket else {"jersey": [], "denim": []}
    for name, faces in parts.items():
        if name in ("OutfitNeck", "OutfitBrass", "OutfitEyelets"):
            continue
        layer = "jersey" if name in ("OutfitBinding", "OutfitJersey") else "denim"
        groups[layer if jacket else "merino"].append(faces.ravel())
    groups = {k: np.unique(np.concatenate(v)) for k, v in groups.items()}

    def fitted(points, normals, inhale):
        mm, n = 1000 * points, normals.copy()
        for layer, ids in groups.items():
            mm[ids], n[ids] = _fit(mm[ids], n[ids], layer, inhale)
        if jacket:
            # Keep the original return where the rib turns against skin.
            # Fade the extra loft in over the next three outer rows.
            band = _panel(parts["OutfitBinding"], 20)[:8]
            rise = _ease((np.arange(8) - 5) / 3)[:, None, None]
            base = points[band] * 1000
            mm[band] = base + rise * (mm[band] - base)
            _round_edge(mm, n, parts)
        # Add only the correction. Preserve every stationary region exactly,
        # down to the smallest signed deltas at the hidden collar contact.
        change = (mm - 1000 * points) * 0.001
        stationary = ~change.any(axis=1)
        n[stationary] = normals[stationary]
        return change, n - normals

    actor = copy(original)
    p, n = original.vertices.astype(float), original.normals.astype(float)
    dp, dn = original.deltas[0]
    rest, normal = fitted(p, n, 0)
    raised, turn = fitted(p + dp, n + dn, 1)
    actor.vertices = (p + rest).astype(original.vertices.dtype)
    actor.normals = (n + normal).astype(original.normals.dtype)
    actor.deltas = [((dp + (raised - rest)).astype(dp.dtype), (dn + (turn - normal)).astype(dn.dtype))]
    shot = copy(source)
    shot.actors = dict(source.actors, outfit=actor)
    return shot


# Distances to the sewing lines and turned rims, measured on the settled
# cloth before breathing. Evaluate the narrow creases *after* interpolation.
_REST = "ClothRestMM"
_CUT = "ClothCutMM"
_COTTON = ("OutfitPoint", "OutfitDenim", "OutfitStand", "OutfitHem", "OutfitFacing")
_KNIT = ("OutfitRoll", "OutfitBinding", "OutfitJersey", "OutfitYoke", "OutfitL", "OutfitR", "OutfitBack")


def _length(mm, axis):
    first = np.take(mm, [0], axis=axis)
    return np.cumsum(np.linalg.norm(np.diff(mm, axis=axis, prepend=first), axis=2), axis=axis)


def fields(actor):
    """Point attributes. Distances stay in the cloth's frame under every pose."""
    mm = np.asarray(actor.vertices, float) * 1000
    cut = np.full(mm.shape, 80.0)
    # The exposed stand is faced in matching indigo. Only the hidden
    # return behind the shoulder shows the pale weft of the reverse.
    cut[:, 2] = np.maximum(0, mm[:, 2] - 25)
    for part in actor.parts:
        name = part.name
        if name.startswith(("OutfitPoint", "OutfitDenim")):
            blade = name.startswith("OutfitPoint")
            g = _panel(part.faces, 18 if blade else 48, name.endswith("L"))
            u, v = _length(mm[g], 1), _length(mm[g], 0)
            if blade:
                edge = np.minimum(u, v[-1] - v)

                def corner(i, j):
                    x, y = u - u[:, j : j + 1], v - v[i]
                    return np.minimum(np.hypot(np.minimum(x, 0), y), np.hypot(x, np.maximum(y, 0)))

                # The needle turns at these exact vertices in jacket._tailor.
                stitch = np.minimum(corner(14, 3), corner(12, 6))
            else:
                edge = u
                stitch = np.minimum(abs(u - u[:, 4:5]), abs(u - u[:, 12:13]))
                stop = np.maximum(0, np.maximum(u[:, 17:18] - u, u - u[:, 37:38]))
                yoke = np.hypot(stop, np.minimum(abs(v - v[16]), abs(v - v[18])))
                stitch = np.minimum(stitch, yoke)
            cut[g, 0], cut[g, 1] = stitch, edge
        elif name.startswith(("OutfitHem", "OutfitFacing")):
            ids = np.unique(part.faces)
            cut[ids, 1] = 0.0
        elif name in ("OutfitYoke", "OutfitR", "OutfitL", "OutfitBack") or name.startswith("OutfitLock"):
            g = _panel(part.faces, 37)
            u = _length(mm[g], 1)
            if name.startswith("OutfitLock"):
                cut[g, 0] = abs(u - u[:, 3:4])
            else:
                cut[g, 0] = 2.3 + np.minimum(u, u[:, -1:] - u)
        elif name in ("OutfitRoll", "OutfitBinding"):
            g = _panel(part.faces, 29 if name == "OutfitRoll" else 20)
            v = _length(mm[g], 0)
            cut[g, 1] = abs(v - v[5])
    return tuple(np.ascontiguousarray(x, dtype="f") for x in (mm, cut))


def _finish(tree, bs, name):
    """Keep the original tangent relief, dyed yarn and roughness inputs."""
    create, link = tree.nodes.new, tree.links.new
    denim = name.startswith(_COTTON)

    def attr(key):
        node = create("ShaderNodeAttribute")
        node.attribute_name = key
        return node.outputs["Vector"]

    def op(action, *values):
        node = create("ShaderNodeMath")
        node.operation = action
        for socket, value in zip(node.inputs, values):
            if isinstance(value, (int, float)):
                socket.default_value = value
            else:
                link(value, socket)
        return node.outputs[0]

    def falloff(d, span):
        node = create("ShaderNodeMapRange")
        node.interpolation_type = "SMOOTHSTEP"
        node.inputs["From Max"].default_value = span
        node.inputs["To Min"].default_value = 1
        node.inputs["To Max"].default_value = 0
        link(d, node.inputs["Value"])
        return node.outputs["Result"]

    dist = create("ShaderNodeSeparateXYZ")
    link(attr(_CUT), dist.inputs[0])
    stitch, edge = dist.outputs["X"], dist.outputs["Y"]
    pinch = falloff(stitch, 1.46 if denim else 1.08)
    shoulder = falloff(edge, 3.1 if denim else 4.4)
    seam = falloff(op("MINIMUM", stitch, edge), 9.6 if denim else 12.8)
    noise = create("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 0.076 if denim else 0.056
    noise.inputs["Detail"].default_value = 2.25
    noise.inputs["Roughness"].default_value = 0.54
    link(attr(_REST), noise.inputs["Vector"])
    fibre = op("SUBTRACT", noise.outputs["Fac"], 0.5)
    # Broken-in edges wear through to a paler yarn. The shallow groove
    # under the needle line is more compressed and gathers little nap.
    groove = op("MULTIPLY", pinch, -0.25 if denim else -0.14)
    loft = op("MULTIPLY_ADD", shoulder, 0.37 if denim else 0.09, groove)
    slub = op("MULTIPLY_ADD", seam, 0.89 if denim else 0.38, 0.57 if denim else 0.33)
    relief = op("MULTIPLY_ADD", fibre, slub, loft)
    bump = create("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.00062 if denim else 0.00054
    bump.inputs["Strength"].default_value = 0.68
    link(relief, bump.inputs["Height"])
    link(bs.inputs["Normal"].links[0].from_socket, bump.inputs["Normal"])
    link(bump.outputs[0], bs.inputs["Normal"])

    color = bs.inputs["Base Color"].links[0].from_socket
    if name.startswith(("OutfitStand", "OutfitDenim")):
        # The weft dominates the reverse of the 3/1 twill. This is diffuse
        # reflectance only. Deep folds still receive the actual room light.
        back = create("ShaderNodeNewGeometry").outputs["Backfacing"]
        weft = create("ShaderNodeMixRGB")
        lining = op("MULTIPLY", falloff(dist.outputs["Z"], 33.0), 0.54)
        link(op("MULTIPLY", back, lining), weft.inputs[0])
        link(color, weft.inputs[1])
        weft.inputs[2].default_value = (0.49, 0.55, 0.59, 1)
        color = weft.outputs[0]
    fade = create("ShaderNodeMixRGB")
    fade.blend_type = "MULTIPLY"
    fade.inputs[0].default_value = 1
    link(color, fade.inputs[1])
    link(op("MAXIMUM", 0.43, op("ADD", relief, 1)), fade.inputs[2])
    link(fade.outputs[0], bs.inputs["Base Color"])
    sheen = bs.inputs["Sheen Weight"]
    link(op("MULTIPLY_ADD", relief, 0.073, sheen.default_value), sheen)


def bind(rig):
    """Install once on the completed Bridge. No per-sample work is needed."""
    actor = rig.source.actors["outfit"]
    mesh = rig.objects["outfit"].data
    if len(mesh.vertices) != len(actor.vertices) or any(mesh.attributes.get(key) for key in (_REST, _CUT)):
        raise ValueError("Expected the original presenter outfit topology")
    for key, data in zip((_REST, _CUT), fields(actor)):
        attr = mesh.attributes.new(key, "FLOAT_VECTOR", "POINT")
        attr.data.foreach_set("vector", data.ravel())
    mesh.update()
    for part, material in zip(actor.parts, mesh.materials, strict=True):
        if part.name.startswith(_COTTON) or part.name in _KNIT or part.name.startswith("OutfitLock"):
            tree = material.node_tree
            _finish(tree, tree.nodes["Principled BSDF"], part.name)
