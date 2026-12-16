"""Finer normal detail in a fixed facial UV frame, inherited by expressive poses."""


def finish(tree, bs, normal):
    """Superimpose two scales of relief while preserving the imported bump."""
    link = tree.links.new

    def make(t):
        return tree.nodes.new("ShaderNode" + t)

    def math(op, a, b):
        inst = make("Math")
        inst.operation = op
        for i, v in enumerate((a, b)):
            if isinstance(v, (int, float)):
                inst.inputs[i].default_value = v
            else:
                link(v, inst.inputs[i])
        return inst.outputs[0]

    coords = make("TexCoord").outputs["UV"]

    def noise(size, detail, warp):
        grain = make("TexNoise")
        grain.noise_dimensions = "2D"
        link(coords, grain.inputs["Vector"])
        grain.inputs["Scale"].default_value = size
        grain.inputs["Roughness"].default_value = 0.63
        grain.inputs["Detail"].default_value = detail
        grain.inputs["Distortion"].default_value = warp
        return grain.outputs["Fac"]

    # In this atlas the skin on one cheek occupies about 150 pixels in
    # the base map. Derive a soft depression at each irregular pore centre.
    dots = make("TexVoronoi")
    dots.voronoi_dimensions = "2D"
    dots.feature = "F1"
    dots.inputs["Scale"].default_value = 356.0
    link(coords, dots.inputs["Vector"])
    wells = math("MAXIMUM", math("SUBTRACT", 0.32, dots.outputs["Distance"]), 0.0)
    fields = noise(35.0, 3.0, 0.18)
    pores = math("MULTIPLY", math("MULTIPLY", wells, fields), -2.5)
    tension = noise(176.0, 2.3, 0.25)
    relief = math("ADD", math("MULTIPLY", tension, 0.69), pores)
    bump = make("Bump")
    bump.inputs["Strength"].default_value = 0.66
    bump.inputs["Distance"].default_value = 0.000194
    link(normal, bump.inputs["Normal"])
    link(relief, bump.inputs["Height"])
    link(bump.outputs[0], bs.inputs["Normal"])
    link(bump.outputs[0], bs.inputs["Coat Normal"])
    # Break the film of sebum into soft highlights over rougher areas.
    weight = math("ADD", math("MULTIPLY", fields, 0.13), 0.006)
    link(weight, bs.inputs["Coat Weight"])
