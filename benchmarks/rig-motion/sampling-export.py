"""Fresh, unedited GLB import/export for the rig sampling follow-up."""
import json
from pathlib import Path
import sys

import bpy


def run(request):
    source = Path(request["input"])
    output = Path(request["output"])
    if not source.is_absolute() or not output.is_absolute() or any(output.iterdir()):
        raise ValueError("Absolute paths and an empty output directory required")
    if bpy.app.version_string != "4.3.2":
        raise ValueError(f"Expected Blender 4.3.2, got {bpy.app.version_string}")
    settings = request["settings"]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps, scene.render.fps_base = settings["fps"], 1.0
    scene.unit_settings.scale_length = 1.0
    scene.frame_start = 0
    if bpy.ops.import_scene.gltf(filepath=str(source)) != {"FINISHED"}:
        raise ValueError("GLB import failed")
    scene.frame_set(0)
    if scene.render.fps != settings["fps"] or scene.render.fps_base != 1.0:
        raise ValueError("Unexpected time base after import")
    path = output / "returned.glb"
    options = dict(export_format="GLB", export_extras=True, export_animation_mode="ACTIONS",
                   export_force_sampling=settings["forceSampling"], export_frame_step=1,
                   export_optimize_animation_size=settings["optimize"])
    if bpy.ops.export_scene.gltf(filepath=str(path), **options) != {"FINISHED"} or not path.stat().st_size:
        raise ValueError("GLB export failed")
    result = dict(version=bpy.app.version_string, fps=scene.render.fps, fpsBase=scene.render.fps_base,
                  options=options, bytes=path.stat().st_size)
    with (output / "blender.json").open("x", encoding="utf8") as stream:
        json.dump(result, stream, indent=2, allow_nan=False)
        stream.write("\n")


if __name__ == "__main__":
    run(json.loads(Path(sys.argv[sys.argv.index("--") + 1]).read_text(encoding="utf8")))
