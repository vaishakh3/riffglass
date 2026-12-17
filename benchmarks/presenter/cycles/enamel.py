"""Rest-space material fields for the presenter's teeth and mouth lining.

Call bind(rig) once after Bridge construction. Only point attributes and
shader inputs change. The SDK mesh, vertex paint and pose buffers stay intact.
"""

import numpy as np


def _ramp(x):
    t = np.clip(x, 0, 1)
    return t * t * (3 - 2 * t)


def _shells(faces):
    # Vertex order changes on GLB export. Each closed loft is one component.
    links = {}
    for i, j, k in faces.tolist():
        links.setdefault(i, set()).update((j, k))
        links.setdefault(j, set()).update((k, i))
        links.setdefault(k, set()).update((i, j))
    while links:
        todo, found = [next(iter(links))], []
        while todo:
            v = todo.pop()
            if v in links:
                found.append(v)
                todo.extend(links.pop(v))
        yield np.asarray(sorted(found))


def _dentine(q, axis, height, side, lobe, phase, upper, rgb, layer):
    # Each crown has a short bare enamel rim. The warmer, opaque dentine
    # behind it ends in gently unequal lobes that follow the cutting edge.
    # Measure from this crown's own bevel in mm, including its local tilt.
    x = q @ axis
    edge = np.min(height + 0.48 * (x[:, None] - x) ** 2, axis=1)
    depth = height - edge
    reach = (1.67 if upper else 1.25) + 0.31 * np.sin(phase) - 0.51 * lobe
    bare = 1 - _ramp((depth - reach + 0.89) / 1.78)
    rim = 1 - _ramp(depth / 0.38)
    thin = bare * (1 - 0.74 * rim)

    # Keep the lingual return and the buried root. Soften interproximal
    # shadows by scattering more at the narrow faces of adjacent crowns.
    front = q @ [-axis[2], 0, axis[0]]
    face = _ramp((front + 0.62) / 1.23) * (1 - _ramp((depth - 4.4) / 3.8))
    flank = side * _ramp(depth / 0.99)
    value = (0.868 if upper else 0.678) * (1 + 0.043 * np.sin(phase))
    gain = value * (1 - 0.21 * thin) + 0.29 * flank
    tint = gain[:, None] * (1 - thin[:, None] * [0.051, 0.018, -0.083])
    rgb *= 1 + face[:, None] * (tint - 1)
    layer[:, 0] += face * (0.032 + 0.016 * lobe - 0.018 * rim)
    layer[:, 1] *= 1 + face * (0.45 * thin - 0.78 * flank)
    layer[:, 2] += face * (0.083 * thin + 0.165 * flank)
    return rgb, layer


def _arch(actor, part, p, color, layer, dentine):
    upper = part.name == "OralUpper"
    # The gingival cuff spans the arch while the individual crowns are narrow.
    shells = list(_shells(part.faces))
    gum = max(shells, key=lambda ids: np.ptp(p[ids, 0]))
    crowns = sorted((s for s in shells if s is not gum), key=lambda s: p[s, 0].mean())
    if len(crowns) != 8 or np.ptp(p[gum, 0]) < 30:
        raise ValueError("Expected the eight presenter crowns and a gingival cuff")
    color[gum] *= (1.08, 0.91, 0.91)
    layer[gum] = (0.46, 0.0, 0.51)

    # Tangent and outward vector follow the arch through neighbouring crowns.
    centers = np.array([p[ids].mean(0) for ids in crowns])
    tangent = np.gradient(centers, axis=0)
    tangent[:, 1] = 0
    tangent /= np.linalg.norm(tangent, axis=1)[:, None]
    for ids, mid, axis in zip(crowns, centers, tangent, strict=True):
        q = p[ids] - mid
        h = q[:, 1] * (1 if upper else -1)
        h = (h - h.min()) / np.ptp(h)  # zero at the cutting edge
        u = q @ axis
        u /= np.abs(u).max()
        front = np.clip(actor.normals[ids] @ [-axis[2], 0, axis[0]], 0, 1)
        side = _ramp((np.abs(u) - 0.66) / 0.34)
        back = _ramp((abs(mid[0]) - 3) / 20)
        phase = 1.87 * mid[0]
        # The thin incisal band follows the uneven dentine lobes. Retain a
        # short opalescent rim and the warmer neck already in the vertex paint.
        lobe = np.cos(8.6 * u + phase)
        edge = np.exp(-(((h - 0.07 - 0.031 * lobe - 0.041 * side) / 0.141) ** 2))
        neck = _ramp((h - 0.43) / 0.49)
        tint = np.array([0.916, 0.899, 0.878] if upper else [0.823, 0.796, 0.779])
        gain = (1 - 0.23 * back) * (1 + 0.035 * np.sin(phase))
        gain *= (1 - 0.12 * neck - 0.046 * side) * (1 + 0.036 * front * lobe)
        color[ids] *= (gain[:, None] * tint) * (
            1 - edge[:, None] * [0.143, 0.108, 0.032] - neck[:, None] * [0, 0.038, 0.068]
        )
        # Roughness, true transmission and Burley scattering are interpolated
        # independently. The thinner bite transmits more than the opaque root.
        layer[ids, 0] = 0.381 + 0.05 * neck + 0.023 * side + 0.012 * lobe
        layer[ids, 1] = 0.009 + 0.123 * edge + 0.021 * side
        layer[ids, 2] = 0.495 + 0.163 * edge - 0.061 * neck
        if dentine:
            color[ids], layer[ids] = _dentine(
                q, axis, h * np.ptp(q[:, 1]), side, lobe, phase, upper, color[ids], layer[ids]
            )


def _tongue_surface(q, top, color, layer):
    # Use the same midline and sulcus width as oral._tongue, in rest mm.
    # Papillae cover the upper blade. The tip, sides and groove stay wetter.
    x, _, z = q.T
    x = x - 0.5 * (x.min() + x.max())
    back = z.max() - z
    sulcus = np.exp(-((x / 2.1) ** 2)) * _ramp(back / 24)
    blade = _ramp((top - 0.08) / 0.68) * (0.33 + 0.67 * _ramp(back / 8))
    cover = blade * (1 - 0.8 * sulcus)

    # Approximate shallow neutral scatter above the vascular tissue. Retain
    # the painted linear luminance and make the dorsum less translucent.
    light = color @ [0.2126, 0.7152, 0.0722]
    color += (0.18 + 0.19 * cover[:, None]) * (light[:, None] - color)
    layer[:, 0] = 0.399 + 0.158 * cover
    layer[:, 2] = 0.5 - 0.11 * cover
    return color, layer


def _fields(actor, *, dentine=False, tongue_surface=False):
    p = actor.vertices.astype(float) * 1000
    color = actor.colors[:, :3].astype(float)
    layer = np.full_like(color, np.nan)
    for part in actor.parts:
        if part.name == "OralTongue":
            ids = np.unique(part.faces)
            q = p[ids]
            tip = _ramp((q[:, 2] - q[:, 2].min()) / np.ptp(q[:, 2]))
            top = np.maximum(0, actor.normals[ids, 1])
            # Dorsal papillae catch more diffuse light than the ventral blade.
            color[ids] *= [1.34, 1.22, 1.17]
            color[ids] += (0.46 + 0.54 * tip[:, None]) * (
                [0.074, 0.011, 0.009] + top[:, None] * [0.039, 0.019, 0.015]
            )
            layer[ids, 0] = 0.377 + 0.122 * top
            layer[ids, 1:] = (0, 0.5)
            if tongue_surface:
                color[ids], layer[ids] = _tongue_surface(q, top, color[ids], layer[ids])
        elif part.name in ("OralUpper", "OralLower"):
            _arch(actor, part, p, color, layer, dentine)
    if not np.isfinite(layer).all():
        raise ValueError("Unexpected presenter oral parts")
    return color, layer


def _lining(vertices, ids):
    # Use the display mesh's rest coordinates, including subdivided points.
    # A warm inner cheek fades into the darker far wall and a rosier palate.
    x, y, z = (1000 * vertices[ids]).T
    depth = z.max() - z
    cheek = _ramp((np.abs(x) - 11) / 23)
    palate = _ramp((y - 669) / 29)
    light = (0.46 + 0.54 * np.exp(-depth / 40)) * (1 + 0.14 * cheek + 0.14 * palate)
    color = np.zeros_like(vertices)
    color[ids] = light[:, None] * [0.257, 0.048, 0.041]
    return color


def shade(tree, bs, part, tone, *, tongue_fill=0.0):
    """Apply the base oral materials. bind() adds the spatial variation."""
    tongue = part == "OralTongue"
    lining = part == "Mouth"
    tissue = tongue or lining
    bs.subsurface_method = "BURLEY"
    values = {
        "IOR": 1.386 if tissue else 1.49,
        "Roughness": 0.53 if lining else 0.445 if tongue else 0.385,
        "Specular IOR Level": 0.214 if lining else 0.25,
        "Subsurface Weight": 0.48,
        "Subsurface Radius": (1.0, 0.42, 0.27) if tissue else (1.0, 0.815, 0.68),
        "Subsurface Scale": 0.00177 if tissue else 0.00123,
        "Coat Weight": 0.04 if lining else 0.14 if tongue else 0.081,
        "Coat IOR": 1.334,
        "Coat Roughness": 0.31 if lining else 0.258,
    }
    for name, value in values.items():
        bs.inputs[name].default_value = value
    if tissue:
        # Approximate unresolved diffuse interreflection in the enclosed mouth.
        # This low floor inherits the tissue color for all rays and all views.
        bs.inputs["Emission Strength"].default_value = 0.077 if lining else 1.67 * tongue_fill
        tree.links.new(tone, bs.inputs["Emission Color"])
        if lining:
            return tone
    noise = tree.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 2.8 if tongue else 1.52
    noise.inputs["Detail"].default_value = 1.0
    noise.inputs["Roughness"].default_value = 0.41
    bump = tree.nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.000062 if tongue else 0.000019
    bump.inputs["Strength"].default_value = 0.34 if tongue else 0.13
    link = tree.links.new
    link(_read(tree, "OralRest"), noise.inputs["Vector"])
    link(noise.outputs["Fac"], bump.inputs["Height"])
    link(bump.outputs["Normal"], bs.inputs["Normal"])
    return tone


def _read(tree, name):
    node = tree.nodes.new("ShaderNodeAttribute")
    node.attribute_name = name
    return node.outputs["Vector"]


def _write(mesh, name, data):
    attr = mesh.attributes.new(name, "FLOAT_VECTOR", "POINT")
    attr.data.foreach_set("vector", np.ascontiguousarray(data, dtype=np.float32).ravel())


def _saliva(tree, bs, roughness):
    # Keep some fill for the limited diffuse path depth. Let the saliva
    # follow the existing fine relief with a smoother lobe than the tissue.
    bs.inputs["Emission Strength"].default_value *= 0.8
    link = tree.links.new
    link(bs.inputs["Normal"].links[0].from_socket, bs.inputs["Coat Normal"])
    scale = tree.nodes.new("ShaderNodeMath")
    scale.operation = "MULTIPLY"
    scale.inputs[1].default_value = 0.7
    link(roughness, scale.inputs[0])
    link(scale.outputs[0], bs.inputs["Coat Roughness"])


def bind(rig, *, dentine=False, tongue_surface=False):
    """Attach one fixed material sample to each existing display vertex."""
    actor = rig.source.actors["oral"]
    mesh = rig.objects["oral"].data
    color, layer = _fields(actor, dentine=dentine, tongue_surface=tongue_surface)
    _write(mesh, "OralRest", actor.vertices * 1000)
    _write(mesh, "OralTint", color)
    _write(mesh, "OralLayer", layer)
    for part, material in zip(actor.parts, mesh.materials, strict=True):
        tree = material.node_tree
        bs = tree.nodes.get("Principled BSDF")
        tint = _read(tree, "OralTint")
        tree.links.new(tint, bs.inputs["Base Color"])
        if part.name == "OralTongue":
            tree.links.new(tint, bs.inputs["Emission Color"])
        separate = tree.nodes.new("ShaderNodeSeparateXYZ")
        tree.links.new(_read(tree, "OralLayer"), separate.inputs[0])
        for i, key in enumerate(("Roughness", "Transmission Weight", "Subsurface Weight")):
            tree.links.new(separate.outputs[i], bs.inputs[key])
        if tongue_surface and part.name == "OralTongue":
            _saliva(tree, bs, separate.outputs[0])

    face = rig.source.actors["face"]
    slot = next(i for i, part in enumerate(face.parts) if part.name == "Mouth")
    mesh = rig.objects["face"].data
    detail = rig.face_subdivision
    if detail is None:
        positions, faces = face.vertices, face.parts[slot].faces
    else:
        positions = detail.evaluate(face.vertices)
        faces = detail.faces[detail.slots == slot]
    _write(mesh, "MouthTint", _lining(positions, np.unique(faces)))
    tree = mesh.materials[slot].node_tree
    bs = tree.nodes.get("Principled BSDF")
    tone = shade(tree, bs, "Mouth", _read(tree, "MouthTint"))
    tree.links.new(tone, bs.inputs["Base Color"])
