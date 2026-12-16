"""Optional Cycles merino shader. In the cloth-only outfit branch:
    tone = drape.shade(tree, bs, part, tone)
The existing normal map, vertex tint and repeating knit UVs remain in use.
"""

_TINT = {
    "mulberry": (0.77, 0.47, 0.50, 1.0),
    "teal": (0.46, 0.72, 0.70, 1.0),
    "forest": (0.35, 0.52, 0.40, 1.0),
    "slate": (0.58, 0.72, 0.81, 1.0),
}


def shade(tree, bs, part, tone, *, mulberry=False, sweater=None):
    """Add a soft, dyed nap and gentle non-repeating variation along the wales."""
    if part == "OutfitNeck":
        return tone
    roll = part == "OutfitRoll"
    welt = part.startswith("OutfitLock")
    bs.inputs["Sheen Weight"].default_value = 0.138 if roll else 0.122
    if sweater is None:
        sweater = "mulberry" if mulberry else "teal"
    bs.inputs["Sheen Tint"].default_value = _TINT[sweater]
    bs.inputs["Sheen Roughness"].default_value = 0.68
    bs.inputs["Specular IOR Level"].default_value = 0.20
    if welt:
        return tone
    add, link = tree.nodes.new, tree.links.new
    # Unwrapped UV coordinates survive breathing. A single fibre bundle
    # spans several stitches, so its colour varies more slowly than a rib.
    uv = add("ShaderNodeTexCoord").outputs["UV"]
    grain = add("ShaderNodeVectorMath")
    grain.operation = "MULTIPLY"
    grain.inputs[1].default_value = (1.65, 0.74, 1.0)
    link(uv, grain.inputs[0])
    yarn = add("ShaderNodeTexNoise")
    yarn.noise_dimensions = "3D"
    yarn.inputs["Scale"].default_value = 8.3 if roll else 7.6
    yarn.inputs["Detail"].default_value = 2.0
    yarn.inputs["Roughness"].default_value = 0.52
    link(grain.outputs[0], yarn.inputs["Vector"])

    def vary(center, amplitude):
        node = add("ShaderNodeMath")
        node.operation = "MULTIPLY_ADD"
        node.inputs[1].default_value = amplitude
        node.inputs[2].default_value = center - amplitude / 2
        link(yarn.outputs["Fac"], node.inputs[0])
        return node.outputs[0]

    link(vary(0.86 if roll else 0.88, 0.105), bs.inputs["Roughness"])
    dye = add("ShaderNodeMixRGB")
    dye.blend_type = "MULTIPLY"
    dye.inputs[0].default_value = 1.0
    if isinstance(tone, (tuple, list)):
        dye.inputs[1].default_value = tone
    else:
        link(tone, dye.inputs[1])
    link(vary(1.0, 0.37), dye.inputs[2])
    return dye.outputs[0]
