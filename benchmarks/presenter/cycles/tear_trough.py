"""Fine lower orbital relief bound to the display skin in millimetres."""

import numpy as np


def _ramp(x):
    t = np.clip(x, 0.0, 1.0)
    return t * t * (3 - 2 * t)


def pressure(weights):
    """The lower fold gathers with a cheek lift and briefly at eye closure."""
    cheek = weights.get("cheek", weights.get("smile", 0.0))
    return 1.0 + 0.27 * _ramp(cheek) + 0.09 * _ramp(weights.get("blink", 0.0))


def fields(detail, points, lower, slot, calibration):
    """Signed crease distance and amplitude at each bind vertex, shared across UV cuts."""
    from lid_rings import SEAMS

    x, y, z = points.T
    v = lower - y
    weight = _ramp((v - 2.45) / 1.6) * _ramp((10.4 - v) / 2.1) * _ramp((z - 108) / 9)
    weight[detail.faces[detail.slots != slot]] = 0
    for eye in ("r-eye", "l-eye"):
        weight[detail.rings[eye][:5]] = 0
    distance = np.zeros_like(x)
    # A pronounced pair can run toward the temple. For shallow
    # folds, fade sooner into the cheek already shaded by the atlas.
    reach = _ramp((np.mean(calibration["contrast"]) - 0.19) / 0.08)
    for index, (side, pair) in enumerate(zip((-1, 1), SEAMS)):
        ends = np.array(pair[0])[[0, -1]]
        inner, outer = side * points[np.searchsorted(detail.ids, ends), 0]
        if inner >= outer:
            raise ValueError("Expected ordered lid corners")
        local = side * x > 0
        t = (side * x[local] - inner) / (outer - inner)
        strength = (calibration["contrast"][index] / 0.35) ** (0.8 - 0.45 * reach)
        weight[local] *= strength * _ramp((t - 0.05) / 0.13) * _ramp((0.73 + reach * 0.23 - t) / 0.37)
        arc = np.interp(t, np.linspace(0.22, 0.78, 5), calibration["belowMm"][index])
        distance[local] = v[local] - arc
    # Keep distance to the lash margin in Z for inspecting the protected region.
    return np.column_stack((distance.clip(-12, 12), weight, v.clip(-12, 12))).astype("f")


def _softness(nodes, contrast):
    # Keep the measured asymmetry of a pronounced pair. Gradually restore
    # the narrow profile from 0.20 to the 0.35 log-contrast fit limit.
    if not any(n.type == "OUTPUT_AOV" and n.aov_name == "SkinSignal" for n in nodes):
        return 0.0
    return float(_ramp((0.35 - max(contrast)) / 0.15))


def _tint_weights(soft, balance):
    # The atlas carries the observed fold. Retain part of the dynamic
    # occlusion but leave the measured 60 µm surface normal at full depth.
    gain = 1.0 - 0.54 * balance
    return gain * (0.105 - 0.405 * soft), gain * (-0.64 + 0.38 * soft)


def bind(mesh, slot, data, *, soft=0.0, balance=0.0):
    """Evaluate the narrow physical profile after interpolation on the welded display skin."""
    attr = mesh.attributes.new("TearTrough", "FLOAT_VECTOR", "POINT")
    attr.data.foreach_set("vector", data.ravel())
    tree = mesh.materials[slot].node_tree
    node, link = tree.nodes.new, tree.links.new
    value = node("ShaderNodeAttribute")
    value.attribute_name = attr.name
    split = node("ShaderNodeSeparateXYZ")
    link(value.outputs["Vector"], split.inputs[0])
    distance, weight, _ = split.outputs
    strength = node("ShaderNodeValue").outputs[0]
    strength.default_value = 1.0

    def math(op, *args):
        n = node("ShaderNodeMath")
        n.operation = op
        for socket, value in zip(n.inputs, args):
            if isinstance(value, float):
                socket.default_value = value
            else:
                link(value, socket)
        return n.outputs[0]

    # Approximate self-occlusion with a bounded neutral attenuation. Surface
    # slope remains light-dependent through both the skin and the film.
    # SkinSignal already restores narrow pigment changes over the trace.
    # Move part of the occlusion into a broader shoulder for shallow folds.
    # The bump and animated pressure stay independent of this tint.
    centre = math("SUBTRACT", distance, 0.37)
    phase = math("MULTIPLY", centre, centre)
    bell = math("EXPONENT", math("MULTIPLY", phase, -1.70))
    offset = math("ADD", distance, 1.20 * (1.0 - soft))
    width = -1.1 + 0.98 * soft
    shoulder = math("EXPONENT", math("MULTIPLY", math("MULTIPLY", offset, offset), width))
    amplitude = math("MULTIPLY", strength, weight)
    crease = math("MULTIPLY", bell, amplitude)
    catch = math("MULTIPLY", shoulder, amplitude)
    skin = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    color = skin.inputs["Base Color"]
    tint = node("ShaderNodeVectorMath")
    tint.operation = "SCALE"
    link(color.links[0].from_socket, tint.inputs[0])
    broad, narrow = _tint_weights(soft, balance)
    slope = math("MULTIPLY_ADD", catch, broad, 1.0)
    link(math("MULTIPLY_ADD", crease, narrow, slope), tint.inputs["Scale"])
    link(tint.outputs["Vector"], color)
    for name in ("Normal", "Coat Normal"):
        normal = skin.inputs[name]
        bump = node("ShaderNodeBump")
        bump.invert = True
        bump.inputs["Distance"].default_value = 0.000060
        link(crease, bump.inputs["Height"])
        link(normal.links[0].from_socket, bump.inputs["Normal"])
        link(bump.outputs["Normal"], normal)
    return strength


class TearTrough:
    def __init__(self, mesh, slot, detail, points, lower, calibration, *, relief=None):
        data = fields(detail, points, lower, slot, calibration)
        soft = _softness(mesh.materials[slot].node_tree.nodes, calibration["contrast"])
        balance = soft if relief is not None else 0.0
        if relief is not None:
            relief.trough_balance = balance
        self.control = bind(mesh, slot, data, soft=soft, balance=balance)

    def apply(self, weights):
        self.control.default_value = pressure(weights)
