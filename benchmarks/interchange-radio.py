"""Show the 24 imported radio parts assembled and separated in Blender."""
from pathlib import Path
import sys

import bpy
from mathutils import Vector

source, destination, width, samples = sys.argv[-4:]
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = int(samples)
scene.cycles.max_bounces = 4
scene.cycles.filter_width = 2
scene.cycles.sample_clamp_indirect = 3
scene.cycles.use_denoising = False
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.024
scene.cycles.adaptive_min_samples = min(32, scene.cycles.samples)
scene.render.threads_mode = "FIXED"
scene.render.threads = 1
scene.render.resolution_x = int(width)
scene.render.resolution_y = int(width) // 2
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "JPEG" if destination.endswith(".jpg") else "PNG"
scene.render.image_settings.quality = 96
scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.color_depth = "8"
scene.render.filepath = str(Path(destination).resolve())
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"

world = bpy.data.worlds.new("Softbox")
world.use_nodes = True
world.node_tree.nodes.get("Background").inputs[0].default_value = (0.46, 0.55, 0.7, 1)
world.node_tree.nodes.get("Background").inputs[1].default_value = 0.32
scene.world = world

target = Vector((0, 0, 0.43))
eye = Vector((0.60, -0.82, 0.38))
right = Vector((-eye.y, eye.x, 0)).normalized()
bpy.ops.object.camera_add(location=target + eye * 5)
camera = bpy.context.object
camera.rotation_euler = (-eye).to_track_quat("-Z", "Y").to_euler()
camera.data.type = "ORTHO"
camera.data.ortho_scale = 2.47
scene.camera = camera


def lamp(position, color, energy, width, height):
    bpy.ops.object.light_add(type="AREA", location=position)
    obj = bpy.context.object
    obj.rotation_euler = (target - obj.location).to_track_quat("-Z", "Y").to_euler()
    obj.data.shape = "RECTANGLE"
    obj.data.energy = energy
    obj.data.color = color
    obj.data.size = width
    obj.data.size_y = height


bpy.ops.mesh.primitive_plane_add(size=50)
floor = bpy.context.object
surface = bpy.data.materials.new("Studio sweep")
surface.use_nodes = True
shader = surface.node_tree.nodes.get("Principled BSDF")
shader.inputs["Base Color"].default_value = (0.055, 0.096, 0.125, 1)
shader.inputs["Roughness"].default_value = 0.68
floor.data.materials.append(surface)
lamp((-1.25, -1.65, 2.6), (1, 0.84, 0.68), 160, 1.3, 1.75)
lamp((1.8, 1.4, 2.2), (0.85, 0.93, 1), 220, 1.6, 0.55)
lamp((-1.7, 1.45, 0.9), (1, 0.68, 0.35), 52, 1.7, 0.31)
lamp((1, -2.4, 1.05), (1, 0.9, 0.77), 48, 1.25, 1.25)


def separate(key):
    if key == "handle":
        return (0, 0, 0.145)
    if key.startswith("lug"):
        return (0, 0, 0.065)
    if key.startswith("foot"):
        return (0, 0, -0.12)
    if key in ("speaker", "bezel", "hub"):
        return (0, {"speaker": -0.16, "bezel": -0.32, "hub": -0.46}[key], 0)
    if key == "dial":
        return (0, -0.128, 0)
    if key == "display":
        return (0, -0.11, 0)
    if key == "pointer":
        return (0, -0.252, 0)
    if key.startswith("mark") or key == "needle":
        return (0, -0.195, 0)
    if key == "trim":
        return (0, 0.19, 0)
    if key == "port" or key.startswith("vent"):
        return (0, 0.325, 0)
    if key == "socket":
        return (0, 0.44, 0)
    assert key == "body"
    return (0, 0, 0)


for exploded in (False, True):
    status = bpy.ops.import_scene.gltf(filepath=str(Path(source).resolve()))
    assert status == {"FINISHED"}
    nodes = {obj.get("riffglassPart"): obj for obj in bpy.context.selected_objects if obj.type == "MESH"}
    assert len(nodes) == 24 and None not in nodes
    root = nodes["body"].parent
    root.location = right * (0.478 if exploded else -0.675)
    if exploded:
        root.location.z = 0.12
        for key, obj in nodes.items():
            obj.location += Vector(separate(key))
bpy.ops.render.render(write_still=True)
