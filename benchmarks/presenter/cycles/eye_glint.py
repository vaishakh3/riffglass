"""Optional camera reflections on the existing presenter eyes and lower tear rim.

Use Eyes in place of tearfilm_soft.Eyes, retaining tearfilm_soft.shade.
Distances are metres. Recompute from each pose, including subframe samples.
"""

import numpy as np

import tearfilm_soft as film


def _skylight(points, normals, camera, rotation):
    """Apply a soft horizon to the broad reflected cards, leaving the eye lamp alone.

    The uniform area lights approximate an opening onto sky above darker
    ground. Use the elevation of the reflected ray in world axes, not the
    height of a pixel in the eye. This also keeps the horizon level on roll.
    """
    view = film._unit(camera - points)
    ray = 2.0 * (normals * view).sum(1, keepdims=True) * normals - view
    elevation = ray @ rotation[1]
    return 0.45 + 0.55 * film._ease((elevation + 0.12) / 0.70)


def _meniscus(strip, lids, camera, rotation, shift, cards):
    """Integrate rectangular emitters over the curved, subpixel tear surface."""
    # Orient both eyes toward local +Z. Average unit tangents so the long
    # return down to the globe cannot dominate the small crest of the lip.
    along = np.gradient(strip, axis=0) * np.sign(strip[-1, 0, 0] - strip[0, 0, 0])
    across = film._unit(np.diff(strip, axis=1))
    across = np.pad(across, ((0, 0), (1, 1), (0, 0)), mode="edge")
    normal = film._unit(np.cross(along, across[:, :-1] + across[:, 1:]))

    # A single highlight can pass between two adjacent normals. Integrate
    # through each interval, then project its mean back onto the endpoints.
    t = (np.arange(16) + 0.5)[None, None, :, None] / 16

    def interpolate(field):
        a, b = field[:, :-1, None], field[:, 1:, None]
        return (a + (b - a) * t).reshape(-1, 3)

    points = interpolate(strip)
    normals = film._unit(interpolate(normal))
    # The lower lid is the reflective surface itself. Only the upper edge
    # blocks the incident ray. Fade by the local opening before a full blink.
    light = film._reflect(points, normals, camera, lids[:1], rotation, shift, cards)
    light = light.reshape(len(strip), strip.shape[1] - 1, t.size, 3).mean(axis=2)
    light = np.pad(light, ((0, 0), (1, 1), (0, 0)), mode="edge")
    upper = lids[0][lids[0, :, 0].argsort()]
    gap = np.interp(strip[:, 0, 0], upper[:, 0], upper[:, 1]) - strip[:, 0, 1]
    opening = film._ease((gap - 0.00022) / 0.00125)
    return 0.5 * (light[:, 1:] + light[:, :-1]) * opening[:, None, None]


def _water_shader(tree):
    """Replace just the camera-visible coat with the integrated reflection."""
    node, link = tree.nodes.new, tree.links.new
    coat = tree.nodes.get("Principled BSDF").inputs["Coat Weight"]
    fluid = coat.links[0].from_socket
    camera = node("ShaderNodeLightPath").outputs["Is Camera Ray"]
    reflected = node("ShaderNodeMath")
    reflected.operation = "MULTIPLY"
    link(camera, reflected.inputs[0])
    link(fluid, reflected.inputs[1])
    remaining = node("ShaderNodeMath")
    remaining.operation = "SUBTRACT"
    link(fluid, remaining.inputs[0])
    link(reflected.outputs[0], remaining.inputs[1])
    link(remaining.outputs[0], coat)

    # Keep the reflection on the front of the fluid, above the partly
    # transparent tissue. Preserve the original material on secondary rays.
    attr = node("ShaderNodeAttribute")
    attr.attribute_name = "tear_reflection"
    visible = node("ShaderNodeEmission")
    link(attr.outputs["Color"], visible.inputs["Color"])
    # A thin film already covers the crest before the underlying tissue
    # becomes transparent. Keep the dry root free from the camera return.
    coated = node("ShaderNodeMapRange")
    coated.interpolation_type = "SMOOTHSTEP"
    coated.inputs["From Min"].default_value = 0.046
    coated.inputs["From Max"].default_value = 0.237
    link(reflected.outputs[0], coated.inputs["Value"])
    link(coated.outputs["Result"], visible.inputs["Strength"])
    surface = tree.nodes.get("Material Output").inputs["Surface"]
    combined = node("ShaderNodeAddShader")
    link(surface.links[0].from_socket, combined.inputs[0])
    link(visible.outputs[0], combined.inputs[1])
    link(combined.outputs[0], surface)


def _cards(eyes, rotation, shift):
    """Use the same studio, light visibility and optional diffuser as the cap."""
    lamp = eyes.lamp
    cards = film._studio(eyes.rig.scene, eyes.bounce_fraction, lamp)
    if not lamp.hide_render and lamp.visible_glossy and lamp.data.energy > 0:
        light = lamp.data
        spot = film._window(lamp.matrix_world, (light.size, light.size_y), light.energy, light.color)
        if eyes.focus:
            center = rotation @ np.mean(eyes.pivot, axis=0) + shift
            origin = center[[0, 2, 1]] * [1, -1, 1]
            cards, spot, _ = eyes.focus.diffuser(
                cards, spot, origin, opening=eyes.opening, portrait=getattr(eyes, "portrait", False)
            )
        cards.append(spot)
    return cards


class Eyes(film.Eyes):
    """Keep the calibrated gaze, pupil, optical aperture and lid geometry."""

    def _install(self):
        # The two rims share one material. Only broaden transport on the
        # opaque sclera, where the thin tissue scatters across the limbus.
        _water_shader(self.parts[0].data.materials[0].node_tree)
        for i, part in enumerate(self.rig.source.actors["eyes"].parts):
            if part.name in ("EyeR", "EyeL"):
                tree = self.rig.objects["eyes"].data.materials[i].node_tree
                bs = tree.nodes.get("Principled BSDF")
                bs.inputs["Subsurface Weight"].default_value = 0.36
                bs.inputs["Subsurface Scale"].default_value = 0.00083
        for rim in self.parts:
            rim.data.color_attributes.new(name="tear_reflection", type="FLOAT_COLOR", domain="POINT")
        self._installed = True

    def apply(self):
        super().apply()
        # The base constructor calls apply once after creating both eyes.
        if not getattr(self, "_installed", False):
            self._install()
        frame = self.rig.current
        eyes = frame.poses["eyes"]
        transform = eyes.joints["head"] @ self.bind
        rotation, shift = transform[:3, :3], transform[:3, 3]
        camera = (frame.camera[:3, 3] - shift) @ rotation
        cards = _cards(self, rotation, shift)
        room = []
        if self.opening is not None:
            room = film._studio(self.rig.scene, self.bounce_fraction, self.lamp, room_only=True)
        mesh = self.rig.objects["eyes"].data
        broad = mesh.color_attributes["studio_reflection"].data
        color = np.empty((len(broad), 4), dtype=np.float32)
        broad.foreach_get("color", color.ravel())
        for row, grid, rim in zip(self.seams, self.grids, self.parts):
            ids = grid.ravel()
            points = (eyes.vertices[ids] - shift) @ rotation
            normals = film._unit(eyes.normals[ids] @ rotation)
            lids = (frame.poses["face"].vertices[row] - shift) @ rotation
            sky = _skylight(points, normals, camera, rotation)[:, None]
            color[ids, :3] *= sky
            if room:
                # The indoor reflector has no outside horizon. Restore only
                # the share removed by the sky gradient on the broad cards.
                bounce = film._reflect(points, normals, camera, lids, rotation, shift, room)
                color[ids, :3] += (1.0 - sky) * bounce

            strip, _ = film._strip(lids, None, points.reshape(*grid.shape, 3))
            light = _meniscus(strip, lids, camera, rotation, shift, cards)
            rgba = np.ones((len(rim.data.vertices), 4), dtype=np.float32)
            rgba[:, :3] = light.reshape(-1, 3)
            rim.data.color_attributes["tear_reflection"].data.foreach_set("color", rgba.ravel())
            rim.data.update()
        broad.foreach_set("color", color.ravel())
        mesh.update()
