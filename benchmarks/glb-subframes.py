"""Read the four Breeze exports from glb-subframes.mjs in Blender.

blender --background --factory-startup --disable-autoexec -t 1 --python-exit-code 1 \
    --python benchmarks/glb-subframes.py -- glbs three.json blender.json
"""
import hashlib
import json
import math
from pathlib import Path
import struct
import sys

import bpy
import numpy as np


def inspect(path, reference):
    data = path.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if digest != reference["sha256"]:
        raise ValueError("The GLB bytes differ from the Three.js replay.")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 24
    scene.render.fps_base = 1.0
    scene.frame_start, scene.frame_end = 0, 96
    bpy.ops.import_scene.gltf(filepath=str(path.resolve()))
    rotor = scene.objects["rotor"]

    # Breeze stores its five rotor primitives in one shared Float32 position
    # table. Compare unique imported vertices independently of UV seams or
    # material splits. Convert Blender Z-up coordinates to glTF Y-up.
    size = struct.unpack_from("<I", data, 12)[0]
    gltf = json.loads(data[20:20+size])
    index = next(node["mesh"] for node in gltf["nodes"] if node["name"] == "rotor")
    primitives = gltf["meshes"][index]["primitives"]
    positions, = {p["attributes"]["POSITION"] for p in primitives}
    accessor = gltf["accessors"][positions]
    view = gltf["bufferViews"][accessor["bufferView"]]
    offset = 28 + size + view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
    vertices = np.frombuffer(data, "<f4", 3 * accessor["count"], offset).reshape(-1, 3)
    points = np.unique([[x, z, -y] for x, y, z in (v.co for v in rotor.data.vertices)], axis=0)
    if len(points) != reference["vertices"] or not np.array_equal(points, np.unique(vertices, axis=0)):
        raise ValueError("Blender imported a different set of rotor points.")

    # Analytic world transform for the 45 rpm wheel turning on its stand.
    # The imported scene's frame zero and fractional Blender frames use the
    # same 24 Hz clock, including the hold from frame 95 to the endpoint.
    basis = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]])
    groups = ["displayed", "halves", "quarters", "eighths", "sixteenths", "held"]
    worst = dict.fromkeys(groups, 0.0)
    for i in range(96 * 16 + 1):
        scene.frame_set(i // 16, subframe=(i % 16) / 16)
        matrix = np.asarray(rotor.matrix_world, dtype=np.float64)
        actual = ((points @ basis.T) @ matrix[:3, :3].T + matrix[:3, 3]) @ basis
        t = min(i / 16, 95) / 24
        yaw = math.radians(-26 + 90 * t)
        roll = math.radians(12 + 270 * (t + 0.037))
        c, s = math.cos(yaw), math.sin(yaw)
        u, v = math.cos(roll), math.sin(roll)
        turn = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
        spin = np.array([[u, -v, 0], [v, u, 0], [0, 0, 1]])
        expected = (points @ spin.T + [0, 0, 0.081]) @ turn.T + [0.139, 0.260, 0]
        error = float(np.linalg.norm(actual - expected, axis=1).max() * 1000)
        if not math.isfinite(error):
            raise ValueError("Nonfinite animated position")
        group = "held" if i > 95 * 16 else next(g for n, g in zip([16, 8, 4, 2, 1], groups) if i % n == 0)
        worst[group] = max(worst[group], error)
    return {"sha256": digest, "vertices": len(points), "worstMm": worst, "maxMm": max(worst.values())}


folder, measurements, destination = map(Path, sys.argv[sys.argv.index("--") + 1:])
source = json.loads(measurements.read_text(encoding="utf8"))["results"]
rows = {n: inspect(folder / f"breeze-{n}.glb", source[str(n)]) for n in [1, 2, 4, 8]}
report = {"blender": bpy.app.version_string, "samples": 1537, "results": rows}
with destination.open("x", encoding="utf8") as output:
    json.dump(report, output, indent=2)
    output.write("\n")
previous = math.inf
for n, row in rows.items():
    if row["maxMm"] >= previous / 3 or max(row["worstMm"][g] for g in ["displayed", "held"]) >= 0.001:
        raise ValueError(f"Unexpected motion error at {n} subdivisions")
    previous = row["maxMm"]
