# Secondary check in Blender, outside the shared-viewer timing matrix.
# Input files are the fixed portfolio generated and preflighted by readback.mjs.
import bpy
import json
import math
from pathlib import Path
from mathutils import Matrix

def color(channel):
    encoded = channel * 12.92 if channel <= 0.0031308 else 1.055 * channel ** (1 / 2.4) - 0.055
    return f"{round(255 * encoded):02x}"


def inspect(case, kind):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 24
    scene.frame_start = 0
    scene.frame_end = 48
    file = Path(case["name"], kind + ".glb")
    bpy.ops.import_scene.gltf(filepath=str(file.resolve()))
    scene.frame_set(0)
    counts = {name: 0 for name in case["parts"]}
    bounds = {name: [[math.inf, -math.inf] for _ in range(3)] for name in counts}
    meshes = []
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        mesh = obj.data
        used = set()
        for polygon in mesh.polygons:
            mat = mesh.materials[polygon.material_index]
            if mat.name not in counts:
                raise ValueError("Unknown material " + mat.name)
            base = mat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value
            if "#" + "".join(color(v) for v in base[:3]) != case["parts"][mat.name]["color"]:
                raise ValueError("Wrong material color " + mat.name)
            counts[mat.name] += len(polygon.vertices) - 2
            for index in polygon.vertices:
                used.add(index)
                x, y, z = obj.matrix_world @ mesh.vertices[index].co
                for axis, value in enumerate((x, z, -y)):
                    pair = bounds[mat.name][axis]
                    pair[0], pair[1] = min(pair[0], value), max(pair[1], value)
        meshes.append((obj, [(mesh.vertices[i].co.copy(), obj.matrix_world @ mesh.vertices[i].co) for i in sorted(used)]))
    if any(n == 0 for n in counts.values()) or sum(counts.values()) != case["triangles"]:
        raise ValueError("Triangle or part count changed")
    delta = max(abs(bounds[name][a][s] - case["parts"][name]["bounds"][a][s])
                for name in counts for a in range(3) for s in range(2))
    result = {"triangles": sum(counts.values()), "parts": len(counts),
              "maxBoundsErrorMetres": round(delta, 9), "passed": delta <= 0.0001}
    if kind == "model":
        return result
    worst, frame = 0, 0
    for i in range(48):
        scene.frame_set(i)
        rotation = Matrix.Rotation(math.tau * i / 48, 3, "Z")
        for obj, points in meshes:
            world = obj.matrix_world.copy()
            error = max(((world @ local) - (rotation @ rest)).length for local, rest in points)
            if error > worst:
                worst, frame = error, i
    result.update({"maxVertexErrorMetres": round(worst, 9), "worstFrame": frame,
                   "frames": 48, "passed": result["passed"] and worst <= 0.0001})
    return result


report = {"blender": bpy.app.version_string, "trials": []}
for case in json.loads(Path("cases.json").read_text(encoding="utf8")):
    row = {"name": case["name"]}
    for kind in ("model", "turn"):
        try:
            row[kind] = inspect(case, kind)
        except Exception as error:
            row[kind] = {"passed": False, "error": str(error).replace(str(Path.cwd()), "<scratch>")[:400]}
    report["trials"].append(row)
Path("readback.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")
