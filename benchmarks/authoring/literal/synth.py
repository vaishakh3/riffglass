import bpy


def build(
    *, a = 0.09, b = "#36cfa2", c = 0.14, d = 0.32, e = "#fff1cb",
    f = 0.09, g = 0.14, h = "#36cfa2", i = 0.09, j = "#fff1cb",
    k = 0.32, l = 0.14, m = "#fff1cb"
):
    scene = bpy.context.scene
    product = bpy.data.objects.new("product", None)
    scene.collection.objects.link(product)

    def linear(n):
        v = n / 255
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4

    def add(id, color, x, y, z):
        mesh = bpy.context.object
        mesh.name = id
        mesh.parent = product
        mesh.location = x, -z, y
        material = bpy.data.materials.new(id)
        material.use_nodes = True
        shader = material.node_tree.nodes.get("Principled BSDF")
        rgb = [linear(n) for n in bytes.fromhex(color[1:])]
        shader.inputs["Base Color"].default_value = (*rgb, 1)
        shader.inputs["Roughness"].default_value = 0.36
        mesh.data.materials.append(material)

    def box(id, width, height, depth, color, x, y, z):
        bpy.ops.mesh.primitive_cube_add(size=1)
        bpy.context.object.scale = width, depth, height
        add(id, color, x, y, z)

    def cylinder(id, radius, height, color, x, y, z):
        bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=radius, depth=height, end_fill_type="TRIFAN")
        for face in bpy.context.object.data.polygons:
            face.use_smooth = abs(face.normal.z) < 0.5
        add(id, color, x, y, z)

    box("chassis", 1.20, 0.20, 0.72, "#253957", 0, 0.10, 0)
    box("pad_left", k, 0.05, 0.14, b, -0.30, 0.225, -0.20)
    box("pad_right", d, 0.05, 0.14, h, 0.30, 0.225, -0.20)
    cylinder("dial_left", f, 0.12, j, -0.35, 0.26, l)
    cylinder("dial_mid", i, 0.12, e, 0, 0.26, c)
    cylinder("dial_right", a, 0.12, m, 0.35, 0.26, g)
    return product


# Export
import json
import math
import os
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 24
scene.frame_start, scene.frame_end = 0, 48
scene.frame_set(0)
edits = {}
if "--literal" in sys.argv:
    with open("override.json", encoding="utf8") as file:
        edits = json.load(file)
product = build(**edits)
bpy.ops.export_scene.gltf(filepath=os.path.abspath("model.glb"), export_animations=False)
for frame in [0, 48]:
    product.rotation_euler.z = math.tau * frame / 48
    product.keyframe_insert(data_path="rotation_euler", frame=frame)
for curve in product.animation_data.action.fcurves:
    for key in curve.keyframe_points:
        key.interpolation = "LINEAR"
scene.frame_set(0)
bpy.ops.export_scene.gltf(filepath=os.path.abspath("turn.glb"), export_force_sampling=True, export_frame_range=True)
