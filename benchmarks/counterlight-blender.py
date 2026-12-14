# Compare animation transforms independently of triangles, UV seams and
# material support. Blender is Z-up and glTF is Y-up.
import bpy
import json
import sys
from mathutils import Matrix

src, dst, hz, count = sys.argv[-4:]
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = int(hz)
bpy.ops.import_scene.gltf(filepath=src)
rig = next(node for node in scene.objects if node.type == 'ARMATURE')
to_blender = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
to_gltf = to_blender.inverted()
frames = []
for tick in range(int(count)):
    scene.frame_set(tick)
    frame = {}
    for bone in rig.pose.bones:
        skin = bone.matrix @ bone.bone.matrix_local.inverted()
        world = rig.matrix_world @ skin @ rig.matrix_world.inverted()
        frame[bone.name] = [list(row) for row in to_gltf @ world @ to_blender][:3]
    frames.append(frame)
with open(dst, 'w', encoding='utf8') as out:
    json.dump({'version': bpy.app.version_string, 'frames': frames}, out)
