"""Compare Blender camera playback to the stored Daybreak lens at 24 fps."""
from hashlib import sha256
import json
from pathlib import Path
import struct
import sys
import bpy

path = Path(sys.argv[-1]).resolve()
data = path.read_bytes()
end = 20 + struct.unpack_from("<I", data, 12)[0]
doc = json.loads(data[20:end])
clip, = doc["animations"]
assert clip["name"] == "Daybreak"


def samples(index):
    accessor = doc["accessors"][index]
    view = doc["bufferViews"][accessor["bufferView"]]
    assert accessor["componentType"] == 5126 and accessor["type"] == "SCALAR"
    assert accessor["count"] == 85 and view["byteLength"] == 85 * 4
    offset = end + 8 + view["byteOffset"] + accessor.get("byteOffset", 0)
    return struct.unpack_from("<85f", data, offset)


channel, = [ch for ch in clip["channels"] if ch["target"]["path"] == "pointer"]
assert channel["target"]["extensions"]["KHR_animation_pointer"]["pointer"] == "/cameras/0/perspective/yfov"
sampler = clip["samplers"][channel["sampler"]]
times, lens = samples(sampler["input"]), samples(sampler["output"])
assert abs(lens[-1] - lens[0]) > 0.1 and lens[-1] == lens[-2]

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 24
scene.render.resolution_x = 960
scene.render.resolution_y = 540
assert bpy.ops.import_scene.gltf(filepath=str(path)) == {"FINISHED"}
camera, = [node for node in scene.objects if node.type == "CAMERA"]
errors = []
for frame in range(84):
    assert abs(times[frame] - frame / 24) < 1e-6
    scene.frame_set(frame)
    posed = camera.evaluated_get(bpy.context.evaluated_depsgraph_get())
    assert posed.data.type == "PERSP" and posed.data.sensor_fit == "VERTICAL"
    errors.append(abs(posed.data.angle_y - lens[frame]))

assert max(errors) < 1e-6
print(json.dumps({"blender": bpy.app.version_string, "sha256": sha256(data).hexdigest(),
                  "samples": len(errors), "peakRadiansVsStored": max(errors)}))
