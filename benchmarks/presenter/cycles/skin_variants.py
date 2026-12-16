"""Specialize the portrait skin material only where a layer must have zero support.

A fixed assignment to welded display triangles lets Cycles fold constant
inputs before ray tracing. Each copy shares the original images and all
live point attributes. Never classify from a sampled expression.
"""

import numpy as np


def _variants(detail, slot, support):
    # Interpolation can reach a field on the whole triangle even if two
    # corners are clear. The first bit reserves the original material for
    # both orbital controls, whose value nodes change at every pose.
    active = support[detail.faces].any(axis=1)
    bits = 1 << np.arange(active.shape[1], dtype=np.int32)
    codes = active.astype(np.int32) @ bits
    skin = detail.slots == slot
    return {
        code: np.flatnonzero(skin & (codes == code))
        for code in np.unique(codes[skin])
        if not code & 1
    }


def _support(mesh, relief, film):
    def active(name, *channels):
        field = mesh.attributes.get(name)
        if not field or field.domain != "POINT" or field.data_type != "FLOAT_VECTOR":
            raise ValueError(f"Expected a welded portrait field for {name}")
        values = np.empty((len(mesh.vertices), 3), dtype="f")
        field.data.foreach_get("vector", values.ravel())
        return (values[:, channels] != 0).any(1)

    # Only the masks gate shading. The other channels can still carry
    # nonzero coordinates and distances outside their area of influence.
    eye = active("OrbitalTint", 0, 2) | active("LidPlate", 0, 2)
    if mesh.attributes.get("TearTrough") is not None:
        eye |= active("TearTrough", 1)

    # Use Film's interpolation on *all* possible ring corners, including
    # enclosed edge and centre points that may acquire a highlight later.
    lip = film._display(np.ones((*film.rings.shape, 3), dtype="f"))[:, 0] != 0
    # FinishFilm is initialized from the uncompressed profile. Pressure
    # only multiplies it. This runs once, before applying any poses.
    pores = active("SkinSurface", 0) | active("SkinTransport", 0) | active("FinishFilm", 0, 1, 2)
    ear = active("PinnaChart", 2)
    # As in Folds.apply, pack all nine possible amplitudes in groups
    # of three. A relaxed face can have zero depths almost everywhere.
    folds = relief.amplitude.reshape(3, 3, len(mesh.vertices)).any(1).T
    return np.column_stack((eye, lip, pores, ear, folds))


def _zero(tree, name, *, x_only=False):
    # Set input defaults explicitly. Disconnecting alone can expose an
    # old nonzero default or a texture node's implicit coordinate source.
    attrs = [n for n in tree.nodes if n.type == "ATTRIBUTE" and n.attribute_name == name]
    if len(attrs) != 1:
        raise ValueError(f"Expected one portrait shader attribute for {name}")
    socket = attrs[0].outputs["Vector"]
    if x_only:
        if len(socket.links) != 1 or socket.links[0].to_node.type != "SEPXYZ":
            raise ValueError(f"Expected separated portrait channels for {name}")
        socket = socket.links[0].to_node.outputs["X"]
    for link in tuple(socket.links):
        link.to_socket.default_value = 0.0 if x_only else (0.0, 0.0, 0.0)
        tree.links.remove(link)


def bind(rig, relief, film):
    """Call once after all of the portrait shaders have been installed."""
    mesh = rig.objects["face"].data
    detail = rig.face_subdivision
    slots = detail.slots.copy()
    if len(mesh.materials) != len(rig.source.actors["face"].parts) or len(mesh.polygons) != len(slots):
        raise ValueError("Expected the original welded portrait materials")
    variants = _variants(detail, relief.slot, _support(mesh, relief, film))
    for mask, indices in variants.items():
        material = mesh.materials[relief.slot].copy()
        tree = material.node_tree
        _zero(tree, "OrbitalTint")
        _zero(tree, "LidPlate")
        if mesh.attributes.get("TearTrough") is not None:
            _zero(tree, "TearTrough")
        if not mask & 2:
            _zero(tree, "LipSurface")
        if not mask & 4:
            _zero(tree, "FinishFilm")
            # Preserve the other channels, including the roughness and
            # scattering scale outside the area covered by pores.
            _zero(tree, "SkinSurface", x_only=True)
            _zero(tree, "SkinTransport", x_only=True)
        if not mask & 8:
            _zero(tree, "PinnaChart")
        for bit, name in zip((16, 32, 64), ("ForeheadDepth", "CanthusDepth", "CheekDepth")):
            if not mask & bit:
                _zero(tree, name)
        slots[indices] = len(mesh.materials)
        mesh.materials.append(material)
    mesh.attributes["material_index"].data.foreach_set("value", slots)
    mesh.update()
