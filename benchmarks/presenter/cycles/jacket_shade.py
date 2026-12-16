"""Optional Cycles material for the chore jacket. Keep the OutfitNeck skin branch first."""


def shade(tree, bs, part, tone):
    """Use the exported colour, stitched geometry, UVs and tangent-space relief."""
    if part == "OutfitNeck":
        return tone
    if part == "OutfitBrass":
        bs.inputs["Metallic"].default_value = 0.74
        bs.inputs["Roughness"].default_value = 0.415
        bs.inputs["Specular IOR Level"].default_value = 0.375
        return tone
    knit = part in ("OutfitBinding", "OutfitJersey")
    thread = part in ("OutfitThread", "OutfitEyelets")
    bs.inputs["Sheen Weight"].default_value = 0.157 if knit else (0.098 if thread else 0.076)
    bs.inputs["Sheen Tint"].default_value = (
        (0.87, 0.78, 0.63, 1.0) if knit or thread else (0.46, 0.57, 0.75, 1.0)
    )
    bs.inputs["Sheen Roughness"].default_value = 0.72
    bs.inputs["Specular IOR Level"].default_value = 0.21 if knit else 0.257
    if thread:
        return tone
    add, link = tree.nodes.new, tree.links.new
    warp = add("ShaderNodeVectorMath")
    warp.operation = "MULTIPLY"
    warp.inputs[1].default_value = (2.76, 0.53, 1.0)
    link(add("ShaderNodeTexCoord").outputs["UV"], warp.inputs[0])
    wash = add("ShaderNodeTexNoise")
    wash.inputs["Scale"].default_value = 6.3 if knit else 3.4
    wash.inputs["Detail"].default_value = 2.0
    wash.inputs["Roughness"].default_value = 0.53
    link(warp.outputs[0], wash.inputs["Vector"])

    def vary(center, span):
        m = add("ShaderNodeMath")
        m.operation = "MULTIPLY_ADD"
        m.inputs[1].default_value = span
        m.inputs[2].default_value = center - 0.5 * span
        link(wash.outputs["Fac"], m.inputs[0])
        return m.outputs[0]

    link(vary(0.872 if knit else 0.785, 0.137), bs.inputs["Roughness"])
    dye = add("ShaderNodeMixRGB")
    dye.blend_type = "MULTIPLY"
    dye.inputs[0].default_value = 1.0
    if isinstance(tone, (tuple, list)):
        dye.inputs[1].default_value = tone
    else:
        link(tone, dye.inputs[1])
    link(vary(1.0, 0.153 if knit else 0.465), dye.inputs[2])
    return dye.outputs[0]
