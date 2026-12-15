"""Check the same Breeze GLB bytes as glb-loop.mjs in headless Blender 4.3.

blender --background --factory-startup --disable-autoexec -t 1 --python-exit-code 1 \
    --python benchmarks/glb-loop.py -- exports blender.json
"""
import hashlib
import json
import math
from pathlib import Path
import sys

import bpy
import numpy as np


def tips_of(rotor):
    # Match the most distant indexed point of each vane by its imported
    # material metadata, independent of vertex order and UV seam splits.
    mesh = rotor.data
    tips = []
    for n in range(1, 5):
        slot, = [i for i, m in enumerate(mesh.materials) if m.get("riffglassPart") == f"copy{n}/vane"]
        indices = {i for face in mesh.polygons if face.material_index == slot for i in face.vertices}
        tip = max((tuple(mesh.vertices[i].co) for i in indices), key=lambda p: sum(x*x for x in p))
        if math.dist(tip, (0, 0, 0)) < 0.11:
            raise ValueError("Missing vane tip")
        tips.append(tip)
    return np.array(tips, dtype=np.float64)


def distance(a, b):
    mm = float(np.linalg.norm(a - b, axis=1).max() * 1000)
    if not math.isfinite(mm):
        raise ValueError("Nonfinite vane position")
    return mm


def inspect(path, rpm, subdivisions, looping, reference):
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != reference["sha256"]:
        raise ValueError("The GLB bytes differ from the Three.js replay")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps, scene.render.fps_base = 24, 1.0
    scene.frame_start, scene.frame_end = 0, 96
    bpy.ops.import_scene.gltf(filepath=str(path.resolve()))
    rotor = scene.objects["rotor"]
    keys = 96 * subdivisions + 1 if looping else 95 * subdivisions + 2
    curves = list(rotor.animation_data.action.fcurves)
    if len(curves) != 7 or any(len(c.keyframe_points) != keys or tuple(c.range()) != (0, 96) for c in curves):
        raise ValueError("Incorrect imported rotor clock")
    tips = tips_of(rotor)
    basis = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]])  # Z-up rows to Y-up

    def at(frame):
        scene.frame_set(int(frame), subframe=frame % 1)
        m = np.asarray(rotor.matrix_world, dtype=np.float64)
        return (tips @ m[:3, :3].T + m[:3, 3]) @ basis

    def expected(frame):
        # The continuous authored path keeps advancing through frame 96,
        # even when the selected rpm will not complete a whole number of turns.
        t = frame / 24
        yaw = math.radians(-26 + 90 * t)
        roll = math.radians(12 + 6 * rpm * (t + 0.037))
        c, s = math.cos(yaw), math.sin(yaw)
        u, v = math.cos(roll), math.sin(roll)
        turn = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
        spin = np.array([[u, -v, 0], [v, u, 0], [0, 0, 1]])
        return ((tips @ basis) @ spin.T + [0, 0, 0.081]) @ turn.T + [0.139, 0.260, 0]

    poses = [at(i / 16) for i in range(96 * 16 + 1)]
    errors = [distance(pose, expected(i / 16)) for i, pose in enumerate(poses)]
    # Use the exact requested time from the Three.js probe. Blender's
    # single-precision clock can round and snap this pose to the last key.
    before = 96 - 1e-5
    last = at(before)
    quarters = reference["finalStepQuarters"]
    if np.shape(quarters) != (3, 4, 3):
        raise ValueError("Expected four world-space tips at three times")
    row = {
        "sha256": digest, "keys": keys,
        "maxDisplayedErrorMm": max(errors[:-1:16]),
        "maxInteriorErrorMm": max(errors[:95 * 16]),
        "maxLastFrameErrorMm": max(*errors[95 * 16:-1], distance(last, expected(before))),
        "preWrapBlenderFrame": scene.frame_current_final,
        "finalStepDisplacementMm": distance(poses[-1 - 16 // subdivisions], last),
        "wrapDisplacementMm": distance(last, poses[0]),
        "endpointErrorMm": errors[-1],
        "endpointGapMm": distance(poses[-1], poses[0]),
        "importedTravel96to97Mm": distance(poses[-1], at(97)),
        "vsThreeFinalStepQuartersMm": [
            distance(poses[-1 - (3 - i) * 4 // subdivisions], tip_positions)
            for i, tip_positions in enumerate(quarters)
        ],
    }
    # GLB can close the pose but does not turn repetition on. Check Blender's
    # native repeat across two seams. Leave the imported keys untouched.
    for action in bpy.data.actions:
        for curve in action.fcurves:
            modifier = curve.modifiers.new("CYCLES")
            modifier.mode_before = modifier.mode_after = "REPEAT"
    repeated = [(offset, at(seam + offset / 16)) for seam in (96, 192) for offset in range(-16, 17)]
    row["repeatPhaseDriftMm"] = max(distance(pose, poses[offset % (96 * 16)])
                                     for offset, pose in repeated if offset != 0)
    row["repeatBoundaryGapMm"] = max(distance(pose, poses[0]) for offset, pose in repeated if offset == 0)
    row["repeatTravel96to97Mm"] = distance(at(96), at(97))
    if rpm == 45:
        row["repeatContinuousErrorMm"] = max(distance(pose, expected(96 + offset / 16))
                                              for offset, pose in repeated)
    if rpm == 45 and max(row["vsThreeFinalStepQuartersMm"]) > 0.006 / subdivisions:
        raise ValueError("Player discrepancy on a matching cycle")
    if row["maxDisplayedErrorMm"] >= 0.001 or row["repeatPhaseDriftMm"] >= 0.001:
        raise ValueError("Displayed or repeated phase error")
    if looping and max(row["endpointGapMm"], row["repeatBoundaryGapMm"]) >= 0.001:
        raise ValueError("Loop did not close")
    return row


if not bpy.app.background or "--factory-startup" not in sys.argv[:sys.argv.index("--")]:
    raise RuntimeError("Run in a fresh background Blender process with --factory-startup")
folder, destination = map(Path, sys.argv[sys.argv.index("--") + 1:])
results = []
for rpm, subdivisions in [(45, 1), (45, 4), (65, 4)]:
    three = json.loads((folder / f"{rpm}-{subdivisions}.json").read_text(encoding="utf8"))
    if (rpm, subdivisions) != (three["rpm"], three["subdivisions"]):
        raise ValueError("Unexpected Three.js reference")
    result = {"rpm": rpm, "subdivisions": subdivisions}
    for mode in ("hold", "loop"):
        path = folder / f"breeze-{rpm}-{subdivisions}-{mode}.glb"
        result[mode] = inspect(path, rpm, subdivisions, mode == "loop", three[mode])
    hold, loop = result["hold"], result["loop"]
    if rpm == 45:
        limit = 0.26 / subdivisions**2
        if max(loop["maxLastFrameErrorMm"], loop["repeatContinuousErrorMm"]) >= limit or hold["endpointGapMm"] <= 29:
            raise ValueError("Unexpected error on the matching cycle")
    elif loop["finalStepDisplacementMm"] <= 200:
        raise ValueError("The deliberately mismatched cycle did not expose its closing blend")
    results.append(result)
with destination.open("x", encoding="utf8") as output:
    json.dump({"blender": bpy.app.version_string, "results": results}, output, indent=2)
    output.write("\n")
