"""Optional Cycles check. Use Blender in background mode with --python-exit-code 1."""

import math
from pathlib import Path
import sys
import tempfile

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import shutter


def read(path, layer):
    data = path.read_bytes()
    names, width, rows = shutter._planes(data, layer)
    # Read every raw beauty and guide plane before any denoising or tone mapping.
    shape = len(names), width
    image = np.stack([np.ndarray(shape, "<f4", data, int(row) + 8) for row in rows])
    return {name: image[:, i] for i, name in enumerate(names)}


def check(folder):
    if not bpy.app.background:
        raise RuntimeError("Run in a fresh background Blender process")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    render, layer = scene.render, scene.view_layers[0]
    render.engine = "CYCLES"
    render.resolution_x, render.resolution_y, render.resolution_percentage = 64, 48, 100
    render.use_persistent_data = render.use_motion_blur = True
    settings, cycles = render.image_settings, scene.cycles
    cycles.device = "CPU"
    cycles.samples, cycles.sample_offset, cycles.seed = 12, 7, 2801
    cycles.sampling_pattern = "AUTOMATIC"
    cycles.use_adaptive_sampling = cycles.use_animated_seed = True
    layer.samples = 2

    # An area light and defocus make sample reuse visible on otherwise simple geometry.
    bpy.ops.object.camera_add(location=(0, 0, 4))
    scene.camera = bpy.context.object
    lens = scene.camera.data.dof
    lens.use_dof, lens.focus_distance, lens.aperture_fstop = True, 3.4, 3.6
    bpy.ops.object.light_add(type="AREA", location=(1, 1, 2.5))
    light = bpy.context.object.data
    light.size, light.energy = 2, 60
    bpy.ops.mesh.primitive_plane_add(size=10, location=(0, 0, -0.8))
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.7)
    ball = bpy.context.object
    bpy.ops.object.shade_smooth()
    clay = bpy.data.materials.new("Clay")
    clay.diffuse_color = (0.6, 0.17, 0.065, 1)
    # A scalar shader AOV exercises dynamic pass counts, e.g. a skin mask.
    mask = layer.aovs.add()
    mask.name, mask.type = "Surface", "VALUE"
    clay.use_nodes = True
    writer = clay.node_tree.nodes.new("ShaderNodeOutputAOV")
    writer.aov_name = mask.name
    writer.inputs["Value"].default_value = 0.5
    ball.data.materials.append(clay)

    def state():
        return (
            cycles.samples,
            cycles.sample_offset,
            cycles.seed,
            cycles.sampling_pattern,
            cycles.use_adaptive_sampling,
            cycles.use_animated_seed,
            cycles.use_denoising,
            layer.samples,
            layer.cycles.denoising_store_passes,
            render.use_motion_blur,
            render.use_border,
            render.use_crop_to_border,
            render.border_min_x,
            render.border_min_y,
            render.border_max_x,
            render.border_max_y,
            settings.file_format,
            settings.color_depth,
            settings.exr_codec,
        )

    def pose(t):
        ball.location.x = (t - 4) * speed
        scene.frame_set(math.floor(t), subframe=t % 1)

    before = state()

    def split(name, **options):
        path = folder / name
        shutter.expose(scene, path, 4, 10, pose, **options)
        assert state() == before and scene.frame_current_final == 4 and ball.location.x == 0
        return read(path, layer.name)

    speed = 0
    frozen = split("frozen.exr")
    speed = 1
    moving = split("moving.exr")
    red = layer.name + ".Combined.R"
    assert np.max(np.abs(moving[red] - frozen[red])) > 0.01, "No subframe motion"
    # An off-centre subject must retain every raw beauty and guide value
    # even under motion. The periphery uses fewer paths and should differ.
    region = split("subject.exr", subject_box=(0.125, 0.25, 0.625, 0.875), outer_samples=1)
    assert region.keys() == moving.keys()
    assert np.max(moving[layer.name + ".Surface.X"]) > 0.4, "Missing scalar material mask"
    for key in region:
        np.testing.assert_allclose(
            region[key][12:42, 8:40], moving[key][12:42, 8:40], rtol=2e-6, atol=1e-6, err_msg=key
        )
    assert np.max(np.abs(region[red][:6] - moving[red][:6])) > 0.001, "No path reduction"

    def fail(t):
        pose(t)
        if t != 4:
            raise RuntimeError("test interruption")

    try:
        shutter.expose(scene, folder / "abort.exr", 4, 10, fail)
        raise AssertionError("Missing pose error")
    except RuntimeError as error:
        assert str(error) == "test interruption"
    assert state() == before and ball.location.x == 0

    # The three fixed-seed ranges must reconstruct a single Classic 12-path render.
    cycles.sampling_pattern = "TABULATED_SOBOL"
    cycles.use_denoising = cycles.use_adaptive_sampling = cycles.use_animated_seed = False
    render.use_motion_blur = False
    layer.samples = 0
    layer.cycles.denoising_store_passes = True
    settings.file_format = "OPEN_EXR_MULTILAYER"
    settings.exr_codec, settings.color_depth = "NONE", "32"
    scene.update_tag()
    pose(4)
    bpy.ops.render.render(scene=scene.name)
    path = folder / "single.exr"
    bpy.data.images["Render Result"].save_render(str(path), scene=scene)
    single = read(path, layer.name)
    assert frozen.keys() == single.keys()
    for name in single:
        np.testing.assert_allclose(frozen[name], single[name], rtol=2e-6, atol=1e-6, err_msg=name)
    print(f"Shutter passed on {len(single)} EXR channels, including motion and error restoration")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as work:
        check(Path(work))
