"""Blender 4.3.2 reader. Run with blender -b -t 1 --factory-startup -P blender.py -- REQUEST.json."""
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Matrix
import numpy as np


def fresh(source):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps, scene.render.fps_base = 25, 1.0
    scene.unit_settings.scale_length = 1.0
    scene.frame_start = 0
    if bpy.ops.import_scene.gltf(filepath=str(source)) != {"FINISHED"}:
        raise ValueError("GLB import failed")
    scene.frame_set(0)
    return scene


def mute(owner):
    data = owner.animation_data
    if data:
        data.action = None
        for track in data.nla_tracks:
            track.mute = True


def activate(owner, name):
    # glTF importer stashes each action under the clip name. The generated
    # action name includes the object name and can also have numeric suffixes.
    data = owner.animation_data
    track = data.nla_tracks.get(name) if data else None
    if not track:
        return None
    strip, = track.strips
    data.action = strip.action
    return data.action.name


def corners(meshes, topology):
    graph = bpy.context.evaluated_depsgraph_get()
    pieces = []
    for obj in meshes:
        evaluated = obj.evaluated_get(graph)
        mesh = evaluated.data
        mesh.calc_loop_triangles()
        indices = np.empty(3 * len(mesh.loop_triangles), dtype=np.int32)
        mesh.loop_triangles.foreach_get("vertices", indices)
        if not np.array_equal(indices, topology.setdefault(obj.name, indices)):
            raise ValueError(f"Triangle order changed on {obj.name}")
        xyz = np.empty(3 * len(mesh.vertices), dtype=np.float32)
        mesh.vertices.foreach_get("co", xyz)
        matrix = np.asarray(evaluated.matrix_world, dtype=np.float64)
        world = xyz.reshape(-1, 3) @ matrix[:3, :3].T + matrix[:3, 3]
        world[:, 1] *= -1
        pieces.append(world[indices][:, [0, 2, 1]])  # Blender x,y,z -> glTF x,z,-y
    pose = np.ascontiguousarray(np.concatenate(pieces), dtype="<f8")
    if not np.isfinite(pose).all():
        raise ValueError("Nonfinite corner")
    return pose


def sample(scene, clip, output, row):
    name, times = clip["name"], clip["times"]
    if not name or Path(name).name != name or "\\" in name:
        raise ValueError("Unsafe clip name")
    if (not times or times[0] != 0 or times[-1] != clip["period"] or
            not all(math.isfinite(t) for t in times) or
            any(a >= b for a, b in zip(times, times[1:]))):
        raise ValueError("Expected ascending times from zero through the period")

    rig, = [obj for obj in scene.objects if obj.type == "ARMATURE"]
    helpers = {bone.custom_shape for bone in rig.pose.bones}
    meshes = [obj for obj in scene.objects if obj.type == "MESH" and obj not in helpers]
    # The standard Riffglass export has one mesh with zero or one shape-key datablock.
    keys, = [obj.data.shape_keys for obj in meshes]
    for obj in scene.objects:
        mute(obj)
    if keys:
        mute(keys)
        for key in keys.key_blocks[1:]:
            key.value = 0
    # Discard channels held by the importer's default action or the last clip.
    rig.data.pose_position = "REST"
    for bone in rig.pose.bones:
        bone.matrix_basis = Matrix.Identity(4)
    scene.frame_set(0)
    topology = {}
    bind = corners(meshes, topology)
    row.update(armature=rig.name, materialSlots=sum(len(obj.material_slots) for obj in meshes),
               joints={b.name: b.parent.name if b.parent else None for b in rig.data.bones},
               triangles=len(bind) // 3, samples=0, morphWeights={})
    if row["triangles"] != clip["triangles"]:
        raise ValueError(f"Expected {clip['triangles']} triangles, got {row['triangles']}")

    rig.data.pose_position = "POSE"
    row["armatureAction"] = activate(rig, name)
    row["morphAction"] = activate(keys, name) if keys else None
    if not row["armatureAction"]:
        raise ValueError(f"No armature track named {name}")
    with (output / (name + ".bin")).open("xb") as stream:
        bind.tofile(stream)
        for ms in times:
            frame, remainder = divmod(ms, 40)
            scene.frame_set(int(frame), subframe=remainder / 40)
            corners(meshes, topology).tofile(stream)
            row["samples"] += 1
            if ms == 500 and keys:
                posed = keys.evaluated_get(bpy.context.evaluated_depsgraph_get())
                weights = {k.name: k.value for k in posed.key_blocks[1:]}
                if not all(math.isfinite(w) for w in weights.values()):
                    raise ValueError("Nonfinite shape weight")
                row["morphWeights"] = weights
    if name == "ring" and (not row["morphAction"] or abs(row["morphWeights"].get("open", 0) - 0.8) > 0.001):
        raise ValueError("Expected animated open = 0.8 ± 0.001 at 500 ms")


def run(request):
    source, output = Path(request["input"]), Path(request["output"])
    if not source.is_absolute() or not output.is_absolute() or any(output.iterdir()):
        raise ValueError("Absolute paths and an empty output directory required")
    report = {"version": bpy.app.version_string, "clips": {}, "returned": {"pass": False, "errors": []}}
    try:
        scene = fresh(source)
    except Exception as error:
        scene = None
        failure = f"{type(error).__name__}: {error}"
    for clip in request["clips"]:
        row = report["clips"][clip["name"]] = {"pass": False, "errors": []}
        if scene is None:
            row["errors"].append(failure)
            continue
        try:
            sample(scene, clip, output, row)
            row["pass"] = True
        except Exception as error:
            row["errors"].append(f"{type(error).__name__}: {error}")

    # Never export a scene with the reader's muted tracks or pose changes.
    returned = report["returned"]
    try:
        fresh(source)
        path = output / "returned.glb"
        status = bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", export_extras=True)
        if status != {"FINISHED"} or not path.stat().st_size:
            raise ValueError("GLB export failed")
        returned.update({"pass": True, "bytes": path.stat().st_size})
    except Exception as error:
        returned["errors"].append(f"{type(error).__name__}: {error}")
    with (output / "blender.json").open("x", encoding="utf8") as stream:
        json.dump(report, stream, indent=2, allow_nan=False)
        stream.write("\n")


if __name__ == "__main__":
    run(json.loads(Path(sys.argv[sys.argv.index("--") + 1]).read_text(encoding="utf8")))
