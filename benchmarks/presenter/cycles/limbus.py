"""Scatter pigment across the narrow cornea–sclera transition in eye UVs.

The tissue near the limbus scatters between a dark ciliary border and the
paler sclera. Approximate just the radial mixing in linear colour. Use the
same embedded sRGB texture for every tap. Neither the air interface nor the
recessed iris receives a different image, aperture or direction.
"""

# Millimetres across the eye chart. A pair of short and long taps spans
# about 0.33 and 0.66 mm respectively at the 6.1 mm limbus.
SIZE = (32.4, 19.0, 0.0)
STEP = 0.054
SHARE = 0.625
FAR = 0.20
INNER = (5.10, 5.60, 0.0, 1.0)
OUTER = (6.28, 7.10, SHARE, 0.0)


def _mapping(k):
    """Scale UV about (0.5, 0.5) so each sample stays on its own radial line."""
    d = k * STEP
    return (1.0 + d, 1.0 + d, 1.0), (-0.5 * d, -0.5 * d, 0.0)


def scatter(tree, original, *, iris_scale=1.0):
    """Blend a small annulus of the globe texture before lighting and occlusion."""
    link, node = tree.links.new, tree.nodes.new
    uv = node("ShaderNodeTexCoord").outputs["UV"]
    center = node("ShaderNodeVectorMath")
    center.operation = "SUBTRACT"
    center.inputs[1].default_value = (0.5, 0.5, 0.0)
    link(uv, center.inputs[0])
    point = node("ShaderNodeVectorMath")
    point.operation = "MULTIPLY"
    point.inputs[1].default_value = tuple(s / iris_scale for s in SIZE)
    link(center.outputs[0], point.inputs[0])
    radius = node("ShaderNodeVectorMath")
    radius.operation = "LENGTH"
    link(point.outputs[0], radius.inputs[0])

    def ramp(args):
        r = node("ShaderNodeMapRange")
        r.interpolation_type = "SMOOTHSTEP"
        for name, value in zip(("From Min", "From Max", "To Min", "To Max"), args):
            r.inputs[name].default_value = value
        link(radius.outputs["Value"], r.inputs["Value"])
        return r.outputs["Result"]

    def tap(k):
        scale, offset = _mapping(k)
        m = node("ShaderNodeMapping")
        m.vector_type = "POINT"
        m.inputs["Scale"].default_value = scale
        m.inputs["Location"].default_value = offset
        link(uv, m.inputs["Vector"])
        tex = node("ShaderNodeTexImage")
        tex.image = original.image
        tex.interpolation = original.interpolation
        tex.extension = "EXTEND"
        link(m.outputs["Vector"], tex.inputs["Vector"])
        return tex.outputs["Color"]

    def mix(fac, a, b):
        result = node("ShaderNodeMixRGB")
        if isinstance(fac, float):
            result.inputs[0].default_value = fac
        else:
            link(fac, result.inputs[0])
        link(a, result.inputs[1])
        link(b, result.inputs[2])
        return result.outputs[0]

    band = node("ShaderNodeMath")
    band.operation = "MULTIPLY"
    link(ramp(INNER), band.inputs[0])
    link(ramp(OUTER), band.inputs[1])
    near = mix(0.5, tap(-1), tap(1))
    far = mix(0.5, tap(-2), tap(2))
    return mix(band.outputs[0], original.outputs["Color"], mix(FAR, near, far))
