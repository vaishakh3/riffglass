"""Optional millimetre-scale sebum and tissue response for the Cycles Face.

Layer this over the detailed skin, folds and optional lip film. The base
pigment, normal map and material boundaries remain in their original charts.
"""

import numpy as np


_DRY = "FinishDry"
_FILM = "FinishFilm"
_TISSUE = "FinishTissue"
_SCALE = 0.181
_BALANCED_SCALE = 0.36
_BUMP = 0.00078


def _ease(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def _coverage(detail, slot):
    """Stay off the wet lip, lash margin, socket interior, ears and neck cut."""
    m = np.ones(len(detail.to_glb))
    m[detail.rings["mouth"]] = 0
    for name in ("r-eye", "l-eye"):
        m[detail.rings[name]] = np.array([0, 0, 0, 0, 0, 0.22, 0.68, 0.96])[:, None]
    out = np.r_[m, m[detail.pair].mean(1), m[detail.quads].mean(1)]
    out[detail.faces[detail.slots != slot]] = 0
    out[detail.cut] = 0
    return out


class Surface:
    """Dry and wet limits in rest space. Distances here are millimetres."""

    def __init__(self, points, guard, *, balanced=False):
        x, y, z = points.T
        a = abs(x)

        def patch(cx, cy, rx, ry):
            return np.exp(-(((a - cx) / rx) ** 2 + ((y - cy) / ry) ** 2))

        cover = guard * _ease((z - 74) / 35) * _ease((68 - a) / 16)
        cover *= _ease((y - 633) / 18) * _ease((805 - y) / 28)
        bridge = patch(3, 711, 10, 24) * _ease((z - 117) / 18)
        tip = patch(6, 701, 13, 9)
        forehead = patch(0, 760, 31, 22)
        pad = patch(37, 697, 24, 17)
        orbit = patch(30, 724, 17, 12)
        chin = patch(4, 647, 18, 12)
        oil = np.clip(
            0.13
            + 0.46 * bridge
            + 0.39 * tip
            + 0.51 * forehead
            + 0.23 * patch(19, 704, 12, 13)
            + 0.27 * chin
            + 0.21 * orbit,
            0,
            1,
        )

        def vec(*cols):
            return np.ascontiguousarray(cover[:, None] * np.column_stack(cols), dtype="f")

        # Add offsets to the actual roughness map and the existing two
        # lobes. A drier broad base gives the narrower film room to vary.
        if balanced:
            # Hero skin already has regional oil and a roughness texture.
            # Leave that broad response intact. Vary coat coverage more
            # than either lobe width so one wet patch cannot make both
            # reflections simultaneously bright and nearly mirror sharp.
            self.dry = vec(
                0.020 + 0.022 * oil - 0.042 * orbit,
                -0.011 - 0.031 * oil + 0.011 * orbit,
                0.011 + 0.071 * oil,
            )
            self.film = vec(
                -0.016 - 0.012 * oil,
                0.034 + 0.039 * oil,
                -0.019 - 0.014 * oil,
            )
        else:
            self.dry = vec(
                0.022 + 0.050 * oil - 0.060 * orbit,
                -0.011 - 0.064 * oil + 0.012 * orbit,
                0.026 + 0.051 * oil,
            )
            self.film = vec(
                -0.066 - 0.078 * oil,
                0.083 + 0.235 * oil,
                -0.081 - 0.078 * oil,
            )
        # Changes to base IOR level, subsurface share and scattering
        # scale in metres. Keep the cushion softer than the nasal bridge.
        self.tissue = vec(
            -0.068 - 0.040 * oil + 0.114 * orbit,
            -0.071 - 0.035 * oil + 0.045 * pad + 0.108 * orbit,
            -0.00026 - 0.00011 * bridge + 0.00015 * pad - 0.00024 * orbit,
        )
        # Same order as Relief.pressure, measured separately on each
        # side. Only vary the strength, never the location, of the film.
        self.banks = np.column_stack(
            (forehead, patch(48, 730, 10, 9), patch(31, 714, 18, 11), patch(21, 685, 15, 19))
        )
        self.right = _ease((x + 9) / 18)

    def sample(self, pressure):
        left, right = (self.banks @ pressure).T
        load = left + self.right * (right - left)
        # Compressed fine folds disturb the smooth interface. Bound the
        # change and leave substantial reflection even during a smile.
        return np.ascontiguousarray(self.film * (1 - 0.28 * np.tanh(load[:, None])), dtype="f")


def _shader(tree, *, balanced=False):
    node, link = tree.nodes.new, tree.links.new
    bs = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")

    def vector(name):
        n = node("ShaderNodeAttribute")
        n.attribute_name = name
        return n.outputs["Vector"]

    # Use the same pinned millimetre coordinates at both scales. The
    # balanced film spans about 2.8 mm, above the pore layer and smaller
    # than the existing 5.5 mm patches. The weaker film also reduces the
    # bump strength via its vector length below.
    noise = node("ShaderNodeTexNoise")
    noise.noise_dimensions = "3D"
    noise.inputs["Scale"].default_value = _BALANCED_SCALE if balanced else _SCALE
    noise.inputs["Detail"].default_value = 1.15
    noise.inputs["Roughness"].default_value = 0.46
    link(vector("SkinPositionMM"), noise.inputs["Vector"])
    wet = node("ShaderNodeMapRange")
    wet.interpolation_type = "SMOOTHSTEP"
    wet.inputs["From Min"].default_value = 0.395
    wet.inputs["From Max"].default_value = 0.661
    link(noise.outputs["Fac"], wet.inputs["Value"])

    film = vector(_FILM)
    blend = node("ShaderNodeVectorMath")
    blend.operation = "MULTIPLY_ADD"
    link(film, blend.inputs[0])
    link(wet.outputs["Result"], blend.inputs[1])
    link(vector(_DRY), blend.inputs[2])

    def add(values, names):
        split = node("ShaderNodeSeparateXYZ")
        link(values, split.inputs[0])
        for socket, name in zip(split.outputs, names):
            target = bs.inputs[name]
            n = node("ShaderNodeMath")
            n.operation = "ADD"
            n.use_clamp = True
            if target.is_linked:
                link(target.links[0].from_socket, n.inputs[0])
            else:
                n.inputs[0].default_value = target.default_value
            link(socket, n.inputs[1])
            link(n.outputs[0], target)

    add(blend.outputs["Vector"], ("Roughness", "Coat Weight", "Coat Roughness"))
    add(vector(_TISSUE), ("Specular IOR Level", "Subsurface Weight", "Subsurface Scale"))

    # Give just the outer film a slight change of slope. Fade its strength
    # instead of differentiating the mask across a protected mesh boundary.
    power = node("ShaderNodeVectorMath")
    power.operation = "LENGTH"
    link(film, power.inputs[0])
    coat = bs.inputs["Coat Normal"]
    bump = node("ShaderNodeBump")
    bump.inputs["Distance"].default_value = _BUMP
    link(power.outputs["Value"], bump.inputs["Strength"])
    link(noise.outputs["Fac"], bump.inputs["Height"])
    link(coat.links[0].from_socket, bump.inputs["Normal"])
    link(bump.outputs["Normal"], coat)


class SkinFinish:
    def __init__(self, rig, relief, *, balanced=False):
        mesh = self.mesh = rig.objects["face"].data
        actor = rig.source.actors["face"]
        detail = rig.face_subdivision
        self.relief = relief
        if mesh.attributes.get("SkinPositionMM") is None or any(
            mesh.attributes.get(k) for k in (_DRY, _FILM, _TISSUE)
        ):
            raise ValueError("Expected the freshly bound detailed skin")
        self.surface = Surface(
            1000 * detail.evaluate(actor.vertices), _coverage(detail, relief.slot), balanced=balanced
        )
        for name, values in (
            (_DRY, self.surface.dry),
            (_FILM, self.surface.film),
            (_TISSUE, self.surface.tissue),
        ):
            field = mesh.attributes.new(name, "FLOAT_VECTOR", "POINT")
            field.data.foreach_set("vector", values.ravel())
        _shader(mesh.materials[relief.slot].node_tree, balanced=balanced)
        mesh.update()

    def apply(self, snapshot):
        profile = self.surface.sample(self.relief.pressure(snapshot.poses["face"]))
        self.mesh.attributes[_FILM].data.foreach_set("vector", profile.ravel())
        self.mesh.update()
