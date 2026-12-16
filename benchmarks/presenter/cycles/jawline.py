"""Lower the oil film on the underside of the presenter’s jaw in Cycles."""

import numpy as np


def _ramp(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3 - 2 * t)


def _weights(detail, actor):
    # Work in the undeformed head. The same smooth transition then stays
    # attached through speech, rotation and all shutter samples.
    points = detail.evaluate(actor.vertices)
    _, y, z = points.T
    down = -detail.normals(points)[:, 1]
    chin = _ramp((0.656 - y) / 0.020) * _ramp((z - 0.095) / 0.020)
    return (chin * _ramp((down - 0.26) / 0.57)).astype("f")


def apply(rig):
    """Call once after Bridge has installed its face mesh and skin materials."""
    face = rig.source.actors["face"]
    slot = next(i for i, part in enumerate(face.parts) if part.name == "Face")
    mesh = rig.objects["face"].data
    tree = mesh.materials[slot].node_tree
    bs = next(node for node in tree.nodes if node.type == "BSDF_PRINCIPLED")
    dry = mesh.attributes.new("JawDryness", "FLOAT", "POINT")
    dry.data.foreach_set("value", _weights(rig.face_subdivision, face))
    attr = tree.nodes.new("ShaderNodeAttribute")
    attr.attribute_name = dry.name
    mask = attr.outputs["Fac"]

    def math(op, a, b):
        node = tree.nodes.new("ShaderNodeMath")
        node.operation = op
        tree.links.new(a, node.inputs[0])
        if isinstance(b, float):
            node.inputs[1].default_value = b
        else:
            tree.links.new(b, node.inputs[1])
        return node.outputs[0]

    # Keep the pore relief and pigment. A drier surface spreads its glossy
    # reflection, with less synthetic sheen over the explicit fine hair.
    rough = bs.inputs["Roughness"]
    raised = math("ADD", rough.links[0].from_socket, math("MULTIPLY", mask, 0.13))
    tree.links.new(raised, rough)
    film = math("ADD", math("MULTIPLY", mask, -0.82), 1.0)
    for channel in ("Coat Weight", "Sheen Weight"):
        target = bs.inputs[channel]
        original = target.links[0].from_socket if target.is_linked else float(target.default_value)
        tree.links.new(math("MULTIPLY", film, original), target)
