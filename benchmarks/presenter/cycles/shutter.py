"""A centred shutter over a single SDK shot. Only the renderer needs Blender."""

from mmap import mmap
from pathlib import Path
import struct
import tempfile

import numpy as np


def schedule(index, frames, samples, taps=3, span=0.5):
    """Equal-time midpoint strata. Split a fixed path count, holding the shot edges."""
    if any(type(v) is not int for v in (index, frames, samples, taps)) or not 0 <= index < frames:
        raise ValueError("Choose a valid integer frame and sample counts")
    if (
        taps not in (3, 4, 5)
        or not taps <= samples <= 2**24
        or type(span) not in (int, float)
        or not 0 < span <= 1
    ):
        raise ValueError("Use 3–5 taps, at least one path each and up to one frame of exposure")
    result = []
    for i in range(taps):
        offset = round(i * samples / taps)
        count = round((i + 1) * samples / taps) - offset
        at = index + (i + 0.5 - taps / 2) * span / taps
        result.append((min(frames - 1, max(0, at)), count, offset))
    return result


def _planes(data, layer):
    """Zero-copy view of Blender's uncompressed, full-frame FLOAT scanlines."""
    if struct.unpack_from("<I", data)[0] != 20000630 or struct.unpack_from("<I", data, 4)[0] & ~1024 != 2:
        raise ValueError("Expected a single-part OpenEXR 2 scanline file")
    pos = 8

    def string():
        nonlocal pos
        end = data.find(b"\0", pos)
        if end < 0:
            raise ValueError("Incomplete OpenEXR header")
        name = data[pos:end].decode("utf-8")
        pos = end + 1
        return name

    fields = {}
    while name := string():
        string()
        (size,) = struct.unpack_from("<I", data, pos)
        fields[name] = pos + 4
        pos += 4 + size
    x, y, right, top = struct.unpack_from("<4i", data, fields["dataWindow"])
    width, height = right + 1, top + 1
    if x or y or min(width, height) <= 0 or data[fields["compression"]] != 0:
        raise ValueError("Expected a full-frame uncompressed image")
    table, pos = pos, fields["channels"]
    channels = []
    while name := string():
        if struct.unpack_from("<I4xII", data, pos) != (2, 1, 1):
            raise ValueError("Expected full-resolution float channels")
        pos += 16
        channels.append(name)
    needed = {
        f"{layer}.{kind}.{c}"
        for kind, suffix in (
            ("Combined", "RGBA"),
            ("Denoising Albedo", "RGB"),
            ("Denoising Normal", "XYZ"),
            ("Denoising Depth", "Z"),
        )
        for c in suffix
    }
    if not needed.issubset(channels):
        raise ValueError("Missing Cycles beauty or guide channels")
    # Blender can write the scanlines in any order. Read its actual row table.
    rows = np.frombuffer(data, "<u8", height, table).copy()
    stride = 4 * width * len(channels)
    if int(rows.min()) < table + height * 8 or int(rows.max()) + stride + 8 > len(data):
        raise ValueError("Truncated OpenEXR scanlines")
    return channels, width, rows


def _accumulate(path, layer, previous, count, final):
    """Sum like-for-like noisy passes. Write the mean back into the final EXR."""
    with path.open("r+b") as file, mmap(file.fileno(), 0) as data:
        names, width, rows = _planes(data, layer)
        shape = len(rows), len(names), width
        if previous is None:
            total = np.zeros(shape, dtype=np.float32)
        else:
            prior, total = previous
            if prior != names or total.shape != shape:
                raise ValueError("Cycles channels or resolution changed during exposure")
        for y, offset in enumerate(rows):
            pos = int(offset)
            if struct.unpack_from("<iI", data, pos) != (y, width * len(names) * 4):
                raise ValueError("Unexpected Cycles scanline")
            planes = np.ndarray(shape[1:], "<f4", data, pos + 8)
            total[y] += planes
            if final:
                np.divide(total[y], count, out=planes)
            del planes
        if not np.isfinite(total).all():
            raise ValueError("Non-finite Cycles exposure")
        return names, total


def expose(scene, path, index, frames, pose, *, taps=3, span=0.5):
    """Render a single opaque shot into one temporary multilayer EXR.

    pose(time_in_frames) must update every animated dependency from the same
    fractional SDK time, including camera, curves, attachments and visibility.
    The caller owns the fresh EXR path. Return the view-layer name.
    """
    import bpy

    path = Path(path).absolute()
    if path.exists() or path.is_symlink() or path.suffix.lower() != ".exr":
        raise ValueError("Supply a fresh .exr path")
    (layer,) = (v for v in scene.view_layers if v.use)
    settings, cycles = scene.render.image_settings, scene.cycles
    if scene.render.engine != "CYCLES" or scene.render.film_transparent or scene.render.use_border:
        raise ValueError("Expected a full-frame opaque Cycles scene")
    plan = schedule(index, frames, cycles.samples, taps, span)
    base = cycles.sample_offset
    if base + cycles.samples > 2**24:
        raise ValueError("Cycles sample offset and count exceed the supported range")
    before = (
        settings.file_format,
        settings.color_mode,
        settings.color_depth,
        settings.exr_codec,
        cycles.samples,
        cycles.sample_offset,
        cycles.use_adaptive_sampling,
        cycles.use_animated_seed,
        cycles.use_denoising,
        cycles.time_limit,
        layer.samples,
        layer.cycles.denoising_store_passes,
        scene.render.use_motion_blur,
        cycles.sampling_pattern,
    )
    try:
        # In Cycles 4.3 the automatic blue-noise sequence depends on the
        # requested sample count. Classic offsets index one stable sequence,
        # so equal-size tap ranges reassemble a full static exposure.
        cycles.sampling_pattern = "TABULATED_SOBOL"
        cycles.use_denoising = cycles.use_animated_seed = cycles.use_adaptive_sampling = False
        cycles.time_limit = layer.samples = 0
        scene.render.use_motion_blur = False
        layer.cycles.denoising_store_passes = True
        settings.file_format = "OPEN_EXR_MULTILAYER"
        settings.color_depth, settings.exr_codec = "32", "NONE"
        total = None
        for i, (at, spp, offset) in enumerate(plan):
            cycles.samples, cycles.sample_offset = spp, base + offset
            # Changing a Python property alone can leave persistent Cycles on
            # the first sample range. Tag it before the pose updates the graph.
            scene.update_tag()
            pose(at)
            if bpy.ops.render.render(scene=scene.name) != {"FINISHED"}:
                raise RuntimeError("Cycles shutter render did not finish")
            bpy.data.images["Render Result"].save_render(str(path), scene=scene)
            total = _accumulate(path, layer.name, total, taps, i == taps - 1)
    finally:
        (
            settings.file_format,
            settings.color_mode,
            settings.color_depth,
            settings.exr_codec,
            cycles.samples,
            cycles.sample_offset,
            cycles.use_adaptive_sampling,
            cycles.use_animated_seed,
            cycles.use_denoising,
            cycles.time_limit,
            layer.samples,
            layer.cycles.denoising_store_passes,
            scene.render.use_motion_blur,
            cycles.sampling_pattern,
        ) = before
        scene.update_tag()
        pose(index)
    return layer.name


def render_exposed(
    scene,
    path,
    repo,
    index,
    frames,
    pose,
    *,
    taps=3,
    span=0.5,
    strength=1.0,
    oidn=None,
    threads=1,
    comparison=False,
    response=None,
    guide_detail=False,
):
    """Use the existing filterlight handoff once, after integrating the shutter."""
    from filterlight import _filter, _develop

    if guide_detail and not strength:
        raise ValueError("Guide detail requires a nonzero filter strength")
    if not 0 <= strength <= 1 or scene.render.image_settings.file_format != "PNG":
        raise ValueError("Use PNG output and a filter strength from zero to one")
    with tempfile.TemporaryDirectory() as temp:
        source = Path(temp) / "exposure.exr"
        layer = expose(scene, source, index, frames, pose, taps=taps, span=span)
        pixels = _filter(
            repo, source, layer, strength, oidn if strength else None, threads, guide_detail=guide_detail
        )
        if comparison:
            reference = _filter(repo, source, layer, 0.82, guide_detail=guide_detail)
    _develop(scene, path, pixels, reference if comparison else None, response, span=span)
