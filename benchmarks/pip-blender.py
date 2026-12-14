"""Inspect the three GLBs written by pip-paint.mjs inside Blender."""
import json
from pathlib import Path
import sys

import bpy
from mathutils.kdtree import KDTree


root = Path(sys.argv[sys.argv.index("--") + 1]).resolve()
report = []
for name in ("Pip", "PaintedPip", "PackedPip"):
    path = root / (name + ".glb")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    result = bpy.ops.import_scene.gltf(filepath=str(path))
    assert result == {"FINISHED"}
    meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    points = [obj.matrix_world @ v.co for obj in meshes for v in obj.data.vertices]
    layers = [
        {"name": c.name, "format": c.data_type, "domain": c.domain, "count": len(c.data)}
        for mesh in meshes for c in mesh.data.color_attributes
    ]
    row = {
        "model": path.name,
        "version": bpy.app.version_string,
        "triangles": sum(len(obj.data.polygons) for obj in meshes),
        "materials": len(bpy.data.materials),
        "vertices": len(points),
        "layers": layers,
    }
    assert row["triangles"] == 21320
    if not report:
        reference = KDTree(len(points))
        for index, point in enumerate(points):
            reference.insert(point, index)
        reference.balance()
    else:
        assert layers
        assert len(points) == report[0]["vertices"]
        row["maxNearestVertexDistance"] = max(reference.find(p)[2] for p in points)
        assert row["maxNearestVertexDistance"] < 0.0001
    report.append(row)

text = json.dumps(report, indent=2)
(root / "blender.json").write_text(text + "\n", encoding="utf-8")
print(text)
