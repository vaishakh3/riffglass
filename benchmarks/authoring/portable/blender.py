import bpy
import json
import math
import os

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 24
scene.frame_start, scene.frame_end = 0, 48
scene.frame_set(0)
product = bpy.data.objects.new("product", None)
scene.collection.objects.link(product)


def linear(byte):
    v = byte / 255
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


with open("input.json", encoding="utf8") as source:
    parts = json.load(source)["parts"]
for part in parts:
    name, size = part["id"], part["size"]
    x, y, z = part["at"]
    shape = part["shape"]
    if shape == "box":
        bpy.ops.mesh.primitive_cube_add(size=1)
        bpy.context.object.scale = size[0], size[2], size[1]
    elif shape == "cylinder":
        bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=size[0], depth=size[1], end_fill_type="TRIFAN")
    else:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=size[0])
    mesh = bpy.context.object
    mesh.name = name
    mesh.parent = product
    mesh.location = x, -z, y
    for face in mesh.data.polygons:
        face.use_smooth = shape == "sphere" or (shape == "cylinder" and abs(face.normal.z) < 0.5)
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    rgb = [linear(b) for b in bytes.fromhex(part["color"][1:])]
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Roughness"].default_value = 0.36
    mesh.data.materials.append(material)

bpy.ops.export_scene.gltf(filepath=os.path.abspath("model.glb"), export_animations=False)
for frame in [0, 48]:
    product.rotation_euler.z = math.tau * frame / 48
    product.keyframe_insert(data_path="rotation_euler", frame=frame)
for curve in product.animation_data.action.fcurves:
    for key in curve.keyframe_points:
        key.interpolation = "LINEAR"
scene.frame_set(0)
bpy.ops.export_scene.gltf(filepath=os.path.abspath("turn.glb"), export_force_sampling=True, export_frame_range=True)
