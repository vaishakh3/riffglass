// Read the nine static exports in one Blender process. No scene rendering.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(process.argv[2] ?? 'docs/examples/tidelands/build/models');
const source = `
import bpy, json, sys
from pathlib import Path

root = Path(sys.argv[-1])
models = {}
for name in ("bridge", "ferry", "headland", "loft", "pine", "sedge", "stack", "tower", "workshop"):
    asset = json.loads((root / (name + ".mesh.manifest.json")).read_text())["asset"]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    result = bpy.ops.import_scene.gltf(filepath=str(root / (name + ".glb")))
    assert result == {"FINISHED"}, name
    meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    assert len(meshes) == 1, name
    obj = meshes[0]
    mesh = obj.data
    mesh.calc_loop_triangles()
    assert len(mesh.loop_triangles) == asset["triangles"], name
    labels = {mesh.materials[f.material_index]["riffglassPart"] for f in mesh.polygons}
    assert labels == {part["key"] for part in asset["parts"]}, name
    if name in ("headland", "pine", "sedge", "stack"):
        assert len(mesh.color_attributes) > 0, name
    # Compare world-space bounds after converting Z-up back to Y-up.
    points = [obj.matrix_world @ vertex.co for vertex in mesh.vertices]
    axes = [[v.x for v in points], [v.z for v in points], [-v.y for v in points]]
    delta = max(abs(limit - value) for bounds, axis in zip(asset["bounds"], axes)
                for limit, value in zip(bounds, [min(axis), max(axis)]))
    assert delta < 1e-5, (name, delta)
    models[name] = {"triangles": len(mesh.loop_triangles), "namedParts": len(labels),
                    "colorLayers": len(mesh.color_attributes), "maxBoundsErrorMetres": round(delta, 9)}
print("TIDELANDS " + json.dumps({"blender": bpy.app.version_string, "models": models}))
`;
const output = execFileSync(process.argv[3] ?? 'blender', [
  '--background', '--factory-startup', '--disable-autoexec', '-t', '1', '--python-exit-code', '1',
  '--python-expr', source, '--', root,
], { encoding: 'utf8' });
const result = JSON.parse(output.split('\n').find(line => line.startsWith('TIDELANDS ')).slice(10));
assert.equal(Object.keys(result.models).length, 9);
console.log(JSON.stringify(result, null, 2));
