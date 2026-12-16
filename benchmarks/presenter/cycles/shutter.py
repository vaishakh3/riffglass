"""A centred shutter over a single SDK shot. Only the renderer needs Blender."""

import math
from mmap import ACCESS_READ, mmap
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


def validate_subject(box, outer, samples, taps):
    """Validate a per-tap path allocation for a fixed, normalised shot rectangle."""
    if box is None:
        if outer is not None:
            raise ValueError("--outer-samples needs --subject-box")
        return
    if (
        not isinstance(box, (list, tuple))
        or len(box) != 4
        or any(type(v) not in (int, float) for v in box)
        or not 0 <= box[0] < box[2] <= 1
        or not 0 <= box[1] < box[3] <= 1
    ):
        raise ValueError("Use --subject-box LEFT TOP RIGHT BOTTOM in [0, 1] from the upper left")
    if taps == 1 or type(outer) is not int or not 1 <= outer < samples // taps:
        raise ValueError("Use 3–5 taps and a positive --outer-samples smaller than every tap's path count")


def _region(width, height, box):
    """Round out, then add a soft transition entirely outside the requested box."""
    guard = max(4, round(min(width, height) / 32))
    x0, y0 = math.floor(width * box[0]), math.floor(height * box[1])
    x1, y1 = math.ceil(width * box[2]), math.ceil(height * box[3])

    def mask(start, end, lo, hi):
        u = np.arange(start, end, dtype=np.float32) + 0.5
        t = np.clip(1 - np.maximum(lo - u, u - hi) / guard, 0, 1)
        return t * t * (3 - 2 * t)

    left, top = max(0, x0 - guard), max(0, y0 - guard)
    right, bottom = min(width, x1 + guard), min(height, y1 + guard)
    return (left, top, right, bottom), mask(left, right, x0, x1), mask(top, bottom, y0, y1)


def _merge_subject(path, extra, layer, region, weight):
    """Update every raw plane before temporal integration and denoising."""
    (x0, y0, x1, y1), wx, wy = region
    with (
        path.open("r+b") as out,
        extra.open("rb") as src,
        mmap(out.fileno(), 0) as data,
        mmap(src.fileno(), 0, access=ACCESS_READ) as detail,
    ):
        keys, width, rows = _planes(data, layer)
        names, w, offsets = _planes(detail, layer)
        if keys != names or len(rows) < y1 or width < x1 or w != x1 - x0 or len(offsets) != y1 - y0:
            raise ValueError("Mismatched subject and background passes")
        for i, off in enumerate(offsets):
            j = i + y0
            p, q = int(rows[j]), int(off)
            if struct.unpack_from("<iI", data, p) != (j, width * len(keys) * 4) or struct.unpack_from(
                "<iI", detail, q
            ) != (i, w * len(keys) * 4):
                raise ValueError("Unexpected subject scanline")
            base = np.ndarray((len(keys), width), "<f4", data, p + 8)[:, x0:x1]
            more = np.ndarray((len(keys), w), "<f4", detail, q + 8)
            # The two passes have outer and (spp - outer) paths. Only their
            # weighted mean reconstructs the original sample range.
            base += (more - base) * (wx * (wy[i] * weight))
            del base, more


def _subject_pass(scene, path, layer, region, spp):
    """Trace the remaining paths for this pose on exactly the same pixel grid."""
    import bpy

    r, c = scene.render, scene.cycles
    before = (r.use_crop_to_border, r.border_min_x, r.border_min_y, r.border_max_x, r.border_max_y)
    width = r.resolution_x * r.resolution_percentage // 100
    height = r.resolution_y * r.resolution_percentage // 100
    (x0, y0, x1, y1), _, _ = region
    try:
        # Blender truncates border fractions to integer pixels. The quarter
        # pixel keeps float32 roundoff away from the truncation boundary.
        r.use_crop_to_border = r.use_border = True
        r.border_min_x, r.border_max_x = (x0 + 0.25) / width, min(1, (x1 + 0.25) / width)
        r.border_min_y = (height - y1 + 0.25) / height
        r.border_max_y = min(1, (height - y0 + 0.25) / height)
        c.sample_offset += c.samples
        c.samples = spp - c.samples
        scene.update_tag()
        if bpy.ops.render.render(scene=scene.name) != {"FINISHED"}:
            raise RuntimeError("Cycles subject render did not finish")
        with tempfile.TemporaryDirectory(dir=path.parent) as folder:
            extra = Path(folder) / "subject.exr"
            bpy.data.images["Render Result"].save_render(str(extra), scene=scene)
            _merge_subject(path, extra, layer, region, c.samples / spp)
    finally:
        r.use_border = False
        (r.use_crop_to_border, r.border_min_x, r.border_min_y, r.border_max_x, r.border_max_y) = before
        scene.update_tag()


def expose(scene, path, index, frames, pose, *, taps=3, span=0.5, subject_box=None, outer_samples=None):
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
    validate_subject(subject_box, outer_samples, cycles.samples, taps)
    region = None
    if subject_box:
        r = scene.render
        region = _region(
            r.resolution_x * r.resolution_percentage // 100,
            r.resolution_y * r.resolution_percentage // 100,
            subject_box,
        )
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
            cycles.samples, cycles.sample_offset = outer_samples or spp, base + offset
            # Changing a Python property alone can leave persistent Cycles on
            # the first sample range. Tag it before the pose updates the graph.
            scene.update_tag()
            pose(at)
            if bpy.ops.render.render(scene=scene.name) != {"FINISHED"}:
                raise RuntimeError("Cycles shutter render did not finish")
            bpy.data.images["Render Result"].save_render(str(path), scene=scene)
            if region:
                _subject_pass(scene, path, layer.name, region, spp)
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
    subject_box=None,
    outer_samples=None,
):
    """Use the existing filterlight handoff once, after integrating the shutter."""
    from filterlight import _filter, _develop

    if guide_detail and not strength:
        raise ValueError("Guide detail requires a nonzero filter strength")
    if not 0 <= strength <= 1 or scene.render.image_settings.file_format != "PNG":
        raise ValueError("Use PNG output and a filter strength from zero to one")
    with tempfile.TemporaryDirectory() as temp:
        source = Path(temp) / "exposure.exr"
        layer = expose(
            scene,
            source,
            index,
            frames,
            pose,
            taps=taps,
            span=span,
            subject_box=subject_box,
            outer_samples=outer_samples,
        )
        pixels = _filter(
            repo, source, layer, strength, oidn if strength else None, threads, guide_detail=guide_detail
        )
        if comparison:
            reference = _filter(repo, source, layer, 0.82, guide_detail=guide_detail)
    _develop(scene, path, pixels, reference if comparison else None, response, span=span)
