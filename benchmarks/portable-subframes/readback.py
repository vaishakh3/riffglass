"""Inspect only the frozen GLBs and audited derivatives produced by run.mjs.
Invoke with -- <directory> <case id>; each Blender process handles ten clips.
"""
import hashlib
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Matrix
import numpy as np


def color(channel):
    encoded = channel * 12.92 if channel <= 0.0031308 else 1.055 * channel ** (1 / 2.4) - 0.055
    return f"{round(255 * encoded):02x}"


def inspect(folder, case, row):
    file = folder / row["file"]
    assert file.parent == folder and file.suffix == ".glb"
    assert row["sha256"] == hashlib.sha256(file.read_bytes()).hexdigest()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 24
    scene.render.fps_base = 1.0
    scene.frame_start, scene.frame_end = 0, 48
    bpy.ops.import_scene.gltf(filepath=str(file.resolve()))
    scene.frame_set(0)
    triangles = 0
    bounds = {name: [] for name in case["parts"]}
    meshes = []
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        mesh = obj.data
        used = set()
        for polygon in mesh.polygons:
            mat = mesh.materials[polygon.material_index]
            base = mat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value
            assert "#" + "".join(color(v) for v in base[:3]) == case["parts"][mat.name]["color"]
            triangles += len(polygon.vertices) - 2
            for index in polygon.vertices:
                used.add(index)
                x, y, z = obj.matrix_world @ mesh.vertices[index].co
                bounds[mat.name].append((x, z, -y))
        corners = [(mesh.vertices[i].co.copy(), obj.matrix_world @ mesh.vertices[i].co) for i in sorted(used)]
        local = np.asarray([tuple(c) for c, _ in corners])
        world = np.asarray(obj.matrix_world, dtype=np.float64)
        rest = local @ world[:3, :3].T + world[:3, 3]
        meshes.append((obj, corners, local, rest))
    assert triangles == row["triangles"] and triangles > 0
    for name, points in bounds.items():
        assert points
        limits = np.stack([np.min(points, axis=0), np.max(points, axis=0)], axis=1)
        assert np.max(np.abs(limits - case["parts"][name]["bounds"])) <= 0.0001

    # Keep the exact original frame-start loop and Blender float32 formula
    # separate from the off-grid probe. These values determine the old check.
    largest, worst_frame = 0.0, 0
    for i in range(48):
        scene.frame_set(i)
        rotation = Matrix.Rotation(math.tau * i / 48, 3, "Z")
        for obj, corners, _, _ in meshes:
            world = obj.matrix_world.copy()
            error = max(((world @ local) - (rotation @ rest)).length for local, rest in corners)
            if error > largest:
                largest, worst_frame = error, i
    replay = {"maxVertexErrorMetres": round(largest, 9), "worstFrame": worst_frame, "passed": largest <= 0.0001}
    origin = case["parents"]["three" if row["family"] == "sparse" else row["family"]]
    if row["family"] == "three":
        origin = origin["baked"]
    matched = None
    if row["n"] <= 1:
        matched = all(value == origin["blender"][key] for key, value in replay.items())

    groups = {"displayed": [0, 0], "interior": [0, 0], "tail": [0, 0]}
    for i in range(48 * 16 + 1):
        frame = i / 16
        scene.frame_set(i // 16, subframe=(i % 16) / 16)
        angle = math.tau * (min(frame, 47) if row["hold"] else frame) / 48
        c, s = math.cos(angle), math.sin(angle)
        rotation = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])
        group = "tail" if frame > 47 else "interior" if i % 16 else "displayed"
        for obj, _, local, rest in meshes:
            world = np.asarray(obj.matrix_world, dtype=np.float64)
            actual = local @ world[:3, :3].T + world[:3, 3]
            mm = float(np.linalg.norm(actual - rest @ rotation.T, axis=1).max() * 1000)
            if not math.isfinite(mm):
                raise ValueError("Nonfinite world coordinate")
            if mm > groups[group][0]:
                groups[group] = [mm, frame]
    return {"file": row["file"], "sha256": row["sha256"], "original": replay, "matchesArchive": matched, "blender": groups}


directory, case_id = sys.argv[sys.argv.index("--") + 1:]
folder = Path(directory)
report = json.loads((folder / "three.json").read_text(encoding="utf8"))
case = next(c for c in report["cases"] if c["id"] == case_id)
rows = [inspect(folder, case, row) for row in case["rows"]]
output = {"blender": bpy.app.version_string, "id": case_id, "rows": rows}
with (folder / f"blender-{case_id}.json").open("x", encoding="utf8") as file:
    json.dump(output, file, indent=2)
    file.write("\n")
print("Imported", len(rows), "clips", case_id)
