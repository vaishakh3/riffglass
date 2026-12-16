"""Controlled relighting without the room, its window or its practical lamps.

All positions are world space metres in Blender axes. The neutral background
has a fixed camera response. Only the ambient sky enters shading paths.
"""

import math

# Key azimuth, elevation (degrees), RGB power ratio. Left and right use the
# camera's convention, as seen looking at the face. The actor stays still.
LIGHTS = {
    "front": (0, 23, (1.0, 0.971, 0.937)),
    "left": (-68, 23, (1.0, 0.971, 0.937)),
    "right": (68, 23, (1.0, 0.971, 0.937)),
    "overhead": (0, 78, (1.0, 0.971, 0.937)),
    "warm": (0, 23, (1.0, 0.708, 0.413)),
    "cool": (0, 23, (0.669, 0.842, 1.0)),
    "rim": (132, 23, (1.0, 0.971, 0.937)),
}
FOCUS = (0.0, -0.112, 0.715)


def arguments(parser):
    parser.add_argument(
        "--portrait-light",
        choices=LIGHTS,
        help="replace the set with a softbox, fill and a neutral background for controlled comparisons",
    )


def validate(parser, cfg):
    if cfg.portrait_light and (cfg.window_light or cfg.atelier or cfg.pane_glint or cfg.source_light_yaw):
        parser.error(
            "--portrait-light replaces the room and cannot be combined with apartment or rotated studio lighting"
        )


def design(name):
    azimuth, elevation, tone = LIGHTS[name]
    a, e = math.radians(azimuth), math.radians(elevation)
    direction = (math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))
    pos = tuple(x + 0.96 * d for x, d in zip(FOCUS, direction))
    # Match incident luminance when evaluating the change in illuminant colour.
    gain = sum(c * w for c, w in zip(tone, (0.2126, 0.7152, 0.0722)))
    return pos, tone, 24.0 / gain


def setup(scene, lamp, name):
    import bpy

    position, tint, power = design(name)
    lamp("Softbox", position, FOCUS, (1.1, 0.86), power * 0.956, tint)
    lamp("Bounce", (0, -0.836, 0.496), FOCUS, (1.48, 0.89), 4.25, (0.992, 0.974, 0.962))
    scene.world = bpy.data.worlds.new("Portrait sweep")
    scene.world.use_nodes = True
    tree = scene.world.node_tree
    background = tree.nodes.get("Background")
    mix = tree.nodes.new("ShaderNodeMixRGB")
    mix.inputs[1].default_value = (0.147, 0.157, 0.169, 1.0)
    mix.inputs[2].default_value = (0.462, 0.43, 0.388, 1.0)
    visibility = tree.nodes.new("ShaderNodeLightPath")
    tree.links.new(visibility.outputs["Is Camera Ray"], mix.inputs[0])
    tree.links.new(mix.outputs["Color"], background.inputs["Color"])
    background.inputs["Strength"].default_value = 1.0
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = -0.16

    def hot_spot(label, *_):
        # A brighter centre in the actual softbox. The tear-film solver
        # follows the key, including when it moves behind the head.
        return lamp(label, position, FOCUS, (0.127, 0.089), 0.044 * power, tint)

    return hot_spot
