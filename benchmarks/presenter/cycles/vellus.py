"""Fine facial down bound to Mira's evaluated display triangles.

Construct Vellus(rig) once, then call its apply() after every rig.apply().
Positions and lengths use metres except inside the anatomical mask.
"""

import numpy as np


def _unit(v):
    return v / np.maximum(1.0e-15, np.linalg.norm(v, axis=-1, keepdims=True))


def _ramp(q):
    t = np.clip(q, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _fields(p):
    """Density and comb fields on the rest surface, expressed in mm."""
    x, y, z = (1000.0 * p).T
    a, side = np.abs(x), np.sign(x)

    def tuft(cx, cy, rx, ry):
        return np.exp(-(((a - cx) / rx) ** 2) - ((y - cy) / ry) ** 2)

    # The frontier behind the ear and at the temple follows the sideburn.
    back = 61.0 + 29.0 * _ramp((y - 680.0) / 27.0) + 7.0 * _ramp((y - 730.0) / 17.0)
    active = _ramp((z - back) / 8.0) * _ramp((y - 626.0) / 8.0) * _ramp((752.0 - y) / 13.0)
    # Protect the nostrils, vermilion and the whole brow/lid complex.
    oral = np.hypot(x / 31.5, (y - 670.0) / 21.0)
    orbital = np.hypot((a - 29.0) / 22.8, (y - 727.0) / 13.1)
    active *= _ramp((oral - 1.0) / 0.24) * _ramp((orbital - 1.0) / 0.19)
    active *= 1.0 - _ramp((y - 645.0) / 8.0) * _ramp((25.0 - a) / 7.0)
    active *= 1.0 - _ramp((y - 728.0) / 8.0) * _ramp((59.0 - a) / 5.0)
    active *= _ramp((69.0 - a) / 4.0)

    # The broad patches overlap at the angle of the jaw. Keep a soft
    # transition from translucent cheek down to the longer side tufts.
    chin = tuft(13.0, 639.0, 24.0, 10.0) * _ramp((z - 95.0) / 18.0)
    cheek = tuft(43.0, 700.0, 20.0, 19.0)
    jaw_line = 633.0 + 0.0105 * a * a
    jaw = np.exp(-(((y - jaw_line) / 16.0) ** 2)) * _ramp((a - 11.0) / 20.0)
    sideburn = tuft(61.5, 699.0, 9.0, 34.0) * _ramp((117.0 - z) / 21.0)
    temple = tuft(59.0, 727.0, 7.7, 20.0)
    # Weak coherent variation breaks up perfectly symmetric density.
    drift = 0.104 * np.sin(0.38 * x + 0.27 * y) + 0.075 * np.cos(0.19 * z - 0.35 * y + 0.11 * x)
    density = 0.19 * chin + 0.63 * cheek + 1.03 * jaw + 1.02 * sideburn + 0.54 * temple
    density = active * density * (1.0 + drift)
    return density, chin, cheek, jaw, sideburn, temple, side, drift


def _support(detail, model):
    """Reject whole display cells touching the protected facial boundaries."""
    slot = next(i for i, p in enumerate(model.parts) if p.name == "Face")
    protected = np.zeros(detail.count, bool)
    protected[detail.neck] = True
    for name in ("r-eye", "l-eye", "mouth"):
        protected[detail.rings[name].ravel()] = True
    avoid = protected[detail.quads].any(axis=1) | detail.brow_quads
    return detail.faces[(detail.slots == slot) & ~np.repeat(avoid, 8)]


def _neck_taper(detail, model, mesh, roots):
    """Fade before the face-to-neck material boundary below the mandible."""
    slot = next(i for i, p in enumerate(model.parts) if p.name == "Neck")
    cells = detail.faces[detail.slots == slot]
    pairs = np.concatenate([cells[:, [i, (i + 1) % 3]] for i in range(3)])
    edges, count = np.unique(np.sort(pairs, axis=1), axis=0, return_counts=True)
    a, b = mesh[edges[count == 1]].transpose(1, 0, 2)
    ab = b - a
    span = np.maximum(1.0e-16, np.sum(ab * ab, axis=1))
    taper = np.ones(len(roots))
    near = (roots[:, 1] < a[:, 1].max() + 0.005) & (roots[:, 2] < a[:, 2].max() + 0.005)
    ids = np.flatnonzero(near)
    for offset in range(0, len(ids), 256):
        pick = ids[offset : offset + 256]
        d = roots[pick, None] - a
        along = np.clip(np.einsum("ijk,jk->ij", d, ab) / span, 0.0, 1.0)
        d -= along[:, :, None] * ab
        distance = np.sqrt(np.einsum("ijk,ijk->ij", d, d).min(1))
        taper[pick] = _ramp((distance - 0.00185) / 0.00265)
    return taper


class Groom:
    """Fixed follicles, each with a comb direction in its triangle basis."""

    def __init__(self, rig, density=1.0, seed=545617):
        if not 0.0 < density <= 2.0:
            raise ValueError("Expected vellus density in (0, 2]")
        model = rig.source.actors["face"]
        self.detail = rig.face_subdivision
        mesh = self.detail.evaluate(model.vertices)
        faces = _support(self.detail, model)
        a, b, c = mesh[faces].transpose(1, 0, 2)
        cross = np.cross(b - a, c - a)
        area = 0.5e6 * np.linalg.norm(cross, axis=1)
        # Draw follicles by physical area. Use one fixed pool at all levels
        # so that changing the density never reseeds the retained hairs.
        rng = np.random.default_rng(seed)
        profile = _fields(mesh)[0]
        rate = np.maximum(profile[faces].max(1), _fields((a + b + c) / 3.0)[0])
        rate = np.maximum(rate, 1.0e-6)
        count = rng.poisson(2.0 * area * rate)
        ids = np.repeat(np.arange(len(faces)), count)
        s, t = rng.random((2, len(ids)))
        s = np.sqrt(s)
        bary = np.column_stack((1.0 - s, s * (1.0 - t), s * t))
        p = np.einsum("ij,ijk->ik", bary, mesh[faces[ids]])
        local, chin, cheek, jaw, sideburn, temple, side, drift = _fields(p)
        local *= _neck_taper(self.detail, model, mesh, p)
        keep = rng.random(len(p)) * 2.0 * rate[ids] < density * local
        self.faces = faces[ids[keep]]
        self.weights = bary[keep]
        if not len(self.faces):
            raise ValueError("No facial hair roots at this density")

        # A fine, short nap on the cheek. Sweep toward the jaw angle, and
        # turn a little forward directly in front of the ear.
        n = _unit(cross[ids])
        d = np.stack(
            (
                side * (0.24 + 0.21 * cheek - 0.18 * chin + 0.08 * temple),
                -1.0 + 0.09 * drift,
                -0.18 - 0.52 * jaw - 0.27 * chin + 0.43 * sideburn + 0.15 * drift,
            ),
            axis=1,
        )
        flow = _unit(d - n * np.sum(d * n, axis=1, keepdims=True))
        angle = rng.normal(0.0, 0.214, len(p)) + drift
        flow = np.cos(angle[:, None]) * flow + np.sin(angle[:, None]) * np.cross(n, flow)
        # Express a material tangent as two edge coefficients. It will turn
        # with the face, including the local shear of speech and smiling.
        u, v = (b - a)[ids], (c - a)[ids]
        coeff = np.stack((np.cross(flow, v), np.cross(u, flow)), axis=1)
        self.comb = (np.einsum("ijk,ik->ij", coeff, n) / (2.0e-6 * area[ids, None]))[keep]

        # Four points per fibre, including a root just beneath the skin.
        # Integrate a shallow curl at three successive tangent directions.
        full = np.clip(0.31 + 0.15 * cheek + 0.32 * jaw + 0.54 * sideburn + 0.23 * temple, 0.25, 1.03)
        length = 0.001 * np.clip(full * rng.lognormal(-0.059, 0.31, len(p)), 0.18, 1.46)
        pitch = np.deg2rad(np.clip(rng.normal(25.0 + 6.0 * jaw, 7.0, len(p)), 13.0, 48.0))
        twist = rng.normal(0.0, 0.138, len(p))
        stations = np.array([1.0 / 6.0, 0.5, 5.0 / 6.0])
        tilt = pitch[:, None] * (1.08 - 0.68 * stations)
        twist = twist[:, None] * stations
        directions = np.stack(
            (np.cos(tilt) * np.cos(twist), np.cos(tilt) * np.sin(twist), np.sin(tilt)), axis=2
        )
        offsets = np.zeros((len(self.faces), 4, 3))
        offsets[:, 1:] = np.cumsum(directions[keep], axis=1) * (length[keep, None, None] / 3.0)
        diameter = np.clip(rng.normal(15.8 + 2.7 * sideburn + 0.98 * jaw, 3.1, len(p)), 8.4, 26.2)
        self.radius = 0.5e-6 * diameter[keep, None] * np.array([0.92, 1.0, 0.63, 0.043])
        offsets[..., 2] -= 1.6 * self.radius[:, :1]
        self.offsets = offsets
        self.melanin = np.clip(
            0.177 + 0.127 * sideburn + 0.051 * temple + 0.025 * drift + rng.normal(0.0, 0.055, len(p)),
            0.054,
            0.42,
        )[keep]

    def positions(self, frame):
        display = self.detail.evaluate(frame.poses["face"].vertices)
        tri = display[self.faces]
        root = np.einsum("ij,ijk->ik", self.weights, tri)
        u, v = tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]
        normal = _unit(np.cross(u, v))
        tangent = _unit(self.comb[:, :1] * u + self.comb[:, 1:] * v)
        basis = np.stack((tangent, np.cross(normal, tangent), normal), axis=1)
        return root[:, None] + self.offsets @ basis


def _material(bpy):
    mat = bpy.data.materials.new("Mira.Vellus")
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    node = tree.nodes.new
    out = node("ShaderNodeOutputMaterial")
    pigment = node("ShaderNodeAttribute")
    pigment.attribute_name = "VellusMelanin"
    hair = node("ShaderNodeBsdfHairPrincipled")
    hair.parametrization = "MELANIN"
    if hasattr(hair, "model"):
        hair.model = "CHIANG"
    tree.links.new(pigment.outputs["Fac"], hair.inputs["Melanin"])
    for name, value in (
        ("Melanin Redness", 0.31),
        ("Roughness", 0.57),
        ("Radial Roughness", 0.61),
        ("Random Color", 0.0),
        ("Random Roughness", 0.095),
    ):
        if hair.inputs.get(name) is not None:
            hair.inputs[name].default_value = value
    tree.links.new(hair.outputs[0], out.inputs["Surface"])
    return mat


class Vellus:
    """Create a single animated Cycles hair-curves object in world space."""

    def __init__(self, rig, *, density=1.0, seed=545617):
        import bpy

        self.rig = rig
        self.groom = groom = Groom(rig, density, seed)
        name = "Mira.Vellus"
        data = bpy.data.hair_curves.new(name)
        count, steps = groom.radius.shape
        data.add_curves([steps] * count)
        if hasattr(data, "set_types"):
            data.set_types(type="CATMULL_ROM")

        def attribute(key, kind, domain):
            return data.attributes.get(key) or data.attributes.new(name=key, type=kind, domain=domain)

        radius = attribute("radius", "FLOAT", "POINT")
        radius.data.foreach_set("value", np.ascontiguousarray(groom.radius, dtype="f").ravel())
        resolution = attribute("resolution", "INT", "CURVE")
        resolution.data.foreach_set("value", np.full(count, 2, dtype="i"))
        tone = attribute("VellusMelanin", "FLOAT", "CURVE")
        tone.data.foreach_set("value", np.ascontiguousarray(groom.melanin, dtype="f"))
        data.materials.append(_material(bpy))
        self.obj = bpy.data.objects.new(name, data)
        rig.scene.collection.objects.link(self.obj)
        self.apply()

    def apply(self):
        xyz = self.groom.positions(self.rig.current)
        coords = xyz[:, :, [0, 2, 1]] * [1.0, -1.0, 1.0]
        data = self.obj.data
        data.attributes["position"].data.foreach_set(
            "vector", np.ascontiguousarray(coords, dtype="f").ravel()
        )
        if hasattr(data, "tag_positions_changed"):
            data.tag_positions_changed()
        data.update_tag()
