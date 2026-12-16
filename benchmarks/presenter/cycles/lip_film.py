"""Optional Cycles relief and moisture for the two moving lips.

Bind once after Folds. Apply at every sampled pose, including shutter taps.
Only point attributes and the Face material change.
"""

import numpy as np


_COORDS = "LipCoordinates"
_STATE = "LipSurface"


def _ramp(x):
    t = np.clip(x, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _span(p):
    # Two incident edges give a local arc length even on a curved smile.
    edges = np.linalg.norm(np.roll(p, -1, axis=1) - p, axis=2)
    return edges + np.roll(edges, 1, axis=1)


def _opening(p):
    # Five opposed pairs on the inner rim, projected onto their own local
    # lip-to-lip axes. The upper rim has twice the sampling density here.
    between = p[:, 30:21:-2] - p[:, 5:10]
    axis = between[7]
    return (between[1] * axis).sum(axis=1) / np.maximum(np.linalg.norm(axis, axis=1), 1e-6)


class Film:
    """Track the authored lip rings in source metres, before subdivision."""

    def __init__(self, detail, actor, seed):
        self.detail = detail
        self.slot = next(i for i, part in enumerate(actor.parts) if part.name == "Face")
        self.rings = rings = np.asarray(detail.rings["mouth"])
        if rings.shape != (8, 38):
            raise ValueError("Expected the presenter mouth rings")
        self.source = detail.to_glb[rings]
        rest = 1000 * actor.vertices[self.source].astype(float)
        self.span = _span(rest)
        self.opening = _opening(rest)
        self.x = x = rest[:, :, 0]
        self.columns = x[1, 5:10]
        if (
            not np.isfinite(rest).all()
            or np.any(self.span < 1e-6)
            or np.any(np.diff(self.columns) <= 0)
            or not x[4, 0] < 0 < x[4, 14]
        ):
            raise ValueError("Degenerate lip landmarks")

        # Only interpolate within the lip strip. Keep the material seam,
        # the inner contact ring and the outer skin boundary free of relief.
        region = np.zeros(len(detail.to_glb), bool)
        region[rings] = True
        self.edges = np.flatnonzero(region[detail.pair].all(1))
        self.centers = np.flatnonzero(region[detail.quads].all(1))
        # Each ring runs along the lower arc from corner 0 to corner 14,
        # then returns along the upper arc. Fade before the pinched corners.
        lower = np.arange(rings.shape[1]) < 15
        corner = np.where(x < 0, -x[4, 0], x[4, 14])
        taper = _ramp((0.86 - abs(x) / corner) / 0.28)
        self.body = taper * np.array([0, 0, 0.28, 0.70, 1, 0.91, 0.48, 0])[:, None]
        self.rim = taper * np.array([0, 0, 0.08, 0.29, 0.71, 1, 0.61, 0])[:, None]
        self.wet = taper * np.where(
            lower,
            np.array([0, 0, 0.56, 1, 0.93, 0.62, 0.19, 0])[:, None],
            np.array([0, 0, 0.46, 0.67, 0.44, 0.21, 0.05, 0])[:, None],
        )
        # The release mainly uncovers the inner edge. Keep the drier
        # outer surface steady as the mouth opens.
        self.margin = np.array([0, 0, 1, 1, 0.64, 0.25, 0.05, 0])[:, None]

        # Sample elongated furrows in bind space. Use distance around the
        # roll so the pattern continues as the inner lip comes into view.
        arc = np.linalg.norm(np.diff(rest, axis=0), axis=2).cumsum(axis=0)
        arc = np.vstack((np.zeros_like(x[0]), arc))
        coords = np.stack((0.42 * x, 0.127 * arc, 0.063 * rest[:, :, 2] + 2.7 * lower), axis=2)
        offset = np.random.default_rng([seed, 73]).uniform(-12, 12, 3)
        self.coordinates = self._display(coords + offset)

    def _display(self, values):
        d = self.detail
        result = np.zeros((d.vertex_count, 3), dtype="f")
        result[self.rings] = values
        result[len(d.to_glb) + self.edges] = result[d.pair[self.edges]].mean(axis=1)
        result[len(d.to_glb) + len(d.pair) + self.centers] = result[d.quads[self.centers]].mean(axis=1)
        return result

    def sample(self, vertices):
        """Return furrow depth, exposed film and broad roll height per point."""
        p = 1000 * vertices[self.source].astype(float)
        squeeze = np.tanh((1.0 - _span(p) / self.span) / 0.135)
        # Rest gaps vary even on a closed mouth. Respond to local changes
        # in millimetres, with a soft band around first contact.
        gap = _opening(p) - self.opening
        release = np.interp(self.x, self.columns, _ramp((gap - 0.1) / 5.3))
        press = np.interp(self.x, self.columns, _ramp((-gap - 0.04) / 0.86))
        depth = self.body * (0.80 + 0.44 * squeeze)
        film = self.wet * (0.61 + self.margin * (0.39 * release - 0.34 * press))
        roll = self.rim * (0.12 + 0.29 * squeeze + 0.64 * press)
        return self._display(np.stack((depth, film, roll), axis=2))


def _shader(tree, *, portrait=False):
    node, link = tree.nodes.new, tree.links.new
    bs = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")

    def field(name):
        attr = node("ShaderNodeAttribute")
        attr.attribute_name = name
        return attr.outputs["Vector"]

    def op(operation, *args):
        n = node("ShaderNodeMath")
        n.operation = operation
        for slot, value in zip(n.inputs, args):
            if isinstance(value, float):
                slot.default_value = value
            else:
                link(value, slot)
        return n.outputs[0]

    split = node("ShaderNodeSeparateXYZ")
    link(field(_STATE), split.inputs[0])
    depth, film, roll = split.outputs
    noise = node("ShaderNodeTexNoise")
    noise.noise_dimensions = "3D"
    noise.inputs["Scale"].default_value = 1.0
    noise.inputs["Detail"].default_value = 0.52
    noise.inputs["Roughness"].default_value = 0.49
    link(field(_COORDS), noise.inputs["Vector"])
    profile = node("ShaderNodeMapRange")
    profile.interpolation_type = "SMOOTHSTEP"
    profile.inputs["From Min"].default_value = 0.40
    profile.inputs["From Max"].default_value = 0.68
    link(noise.outputs["Fac"], profile.inputs["Value"])
    furrow = profile.outputs["Result"]

    # One height unit is 100 microns. Keep the incoming pores and folds.
    height = op("MULTIPLY_ADD", depth, op("SUBTRACT", 0.36, furrow), roll)
    bump = node("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.0001
    bump.inputs["Strength"].default_value = 1.0
    link(bs.inputs["Normal"].links[0].from_socket, bump.inputs["Normal"])
    link(height, bump.inputs["Height"])
    link(bump.outputs["Normal"], bs.inputs["Normal"])
    link(bump.outputs["Normal"], bs.inputs["Coat Normal"])

    # Let a broken clear film catch the actual lights across the crests.
    # Both standard skin and the detail pass feed these sockets.
    light = op("MULTIPLY", film, op("MULTIPLY_ADD", furrow, -0.85, 1.0))
    coat, gloss, grain = (0.24, -0.021, -0.01) if portrait else (0.46, -0.056, -0.045)
    for name, scale in (("Coat Weight", coat), ("Coat Roughness", gloss), ("Roughness", grain)):
        target = bs.inputs[name]
        base = target.links[0].from_socket if target.is_linked else float(target.default_value)
        link(op("MULTIPLY_ADD", light, scale, base), target)


class LipFilm:
    def __init__(self, rig, *, seed, portrait=False):
        self.mesh = mesh = rig.objects["face"].data
        self.film = Film(rig.face_subdivision, rig.source.actors["face"], seed)
        if len(mesh.vertices) != len(self.film.coordinates) or any(
            mesh.attributes.get(name) for name in (_COORDS, _STATE)
        ):
            raise ValueError("Expected fresh lip attributes on the welded display mesh")
        attr = mesh.attributes.new(_COORDS, "FLOAT_VECTOR", "POINT")
        attr.data.foreach_set("vector", self.film.coordinates.ravel())
        mesh.attributes.new(_STATE, "FLOAT_VECTOR", "POINT")
        _shader(mesh.materials[self.film.slot].node_tree, portrait=portrait)

    def apply(self, snapshot):
        values = self.film.sample(snapshot.poses["face"].vertices)
        self.mesh.attributes[_STATE].data.foreach_set("vector", values.ravel())
        self.mesh.update()
