"""Read the same GLBs with Blender, compare evaluated poses, edit and re-export."""
import json
from pathlib import Path
import sys

import bpy
import numpy as np


root = Path(sys.argv[-1])


def inspect(case, editable):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 100
    name = case["name"]
    path = root / (name + ("-editable" if editable else "") + ".glb")
    assert bpy.ops.import_scene.gltf(filepath=str(path)) == {"FINISHED"}
    # Blender adds an unmaterialed helper mesh for bone display.
    meshes = [obj for obj in scene.objects if obj.type == "MESH" and obj.material_slots]
    triangles = sum(len(obj.data.polygons) for obj in meshes)
    slots = sum(len(obj.material_slots) for obj in meshes)
    assert triangles == case["standard"]["triangles"]
    assert slots == case["standard"]["draws"]
    labels = {obj.get("riffglassPart", obj.data.get("riffglassMeshPart")): obj for obj in meshes}
    if editable:
        assert sorted(labels) == case["keys"] and len(labels) == len(meshes)
        if name == "CreekCrossing":
            for key, obj in labels.items():
                if "/" in key:
                    assert obj.parent["riffglassNamespace"] == key.split("/")[0]

    batches = []
    for obj in meshes:
        groups = {}
        for face in obj.data.polygons:
            key = obj.material_slots[face.material_index].material["riffglassPart"]
            groups.setdefault(key, []).extend(face.vertices)
        batches.append((obj, groups))
    poses = []
    for frame in case["framesAt100Hz"]:
        scene.frame_set(frame)
        depsgraph = bpy.context.evaluated_depsgraph_get()
        pose = {}
        for obj, groups in batches:
            posed = obj.evaluated_get(depsgraph)
            xyz = np.empty(len(posed.data.vertices) * 3, dtype=np.float32)
            posed.data.vertices.foreach_get("co", xyz)
            world = np.asarray(posed.matrix_world)
            points = xyz.reshape((-1, 3)) @ world[:3, :3].T + world[:3, 3]
            for key, indices in groups.items():
                assert key not in pose
                pose[key] = points[indices]
        assert sorted(pose) == case["keys"]
        poses.append(pose)
    if editable:
        if name == "Model":
            labels["dial"].location.x += 0.05
        scene.frame_set(0)
        result = bpy.ops.export_scene.gltf(filepath=str(root / (name + "-back.glb")),
                                          export_format="GLB", export_extras=True)
        assert result == {"FINISHED"}
    return len(meshes), poses


report = {"version": bpy.app.version_string, "results": {}}
for case in json.loads((root / "cases.json").read_text(encoding="utf8")):
    baseline, before = inspect(case, False)
    split, after = inspect(case, True)
    worst, samples, movement = 0, 0, 0
    for a, b in zip(before, after):
        for key in case["keys"]:
            assert a[key].shape == b[key].shape
            worst = max(worst, float(np.linalg.norm(a[key] - b[key], axis=1).max()))
            movement = max(movement, float(np.linalg.norm(a[key] - before[0][key], axis=1).max()))
            samples += len(a[key])
    assert samples == case["three"]["indexedCornerSamples"]
    assert worst < 1e-6, (case["name"], worst)
    assert len(before) == 1 or movement > 0.01
    report["results"][case["name"]] = {
        "standardMeshObjects": baseline, "editableMeshObjects": split,
        "indexedCornerSamples": samples, "maxDistanceMetres": worst, "motionFromFirstMetres": movement,
    }
(root / "blender.json").write_text(json.dumps(report, indent=2), encoding="utf8")
