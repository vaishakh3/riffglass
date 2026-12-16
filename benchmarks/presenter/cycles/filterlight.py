"""Optional Cycles handoff to Riffglass's existing linear-light filter."""

from contextlib import contextmanager
import os
from pathlib import Path
import subprocess
import tempfile
import time

import numpy as np


@contextmanager
def filter_directory(directory):
    """Open one private local directory independently in each render worker."""
    if directory is None:
        yield None
        return
    names = ("O_DIRECTORY", "O_NOFOLLOW", "O_CLOEXEC")
    if os.open not in os.supports_dir_fd or not all(hasattr(os, name) for name in names):
        raise ValueError("--filter-lock requires Unix directory locking")

    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
    # Walk the physical path one component at a time. A trailing slash must
    # not turn a symlink into a valid lock target. Never create or unlink it.
    path = Path(directory)
    components = path.parts[1:] if path.anchor else path.parts
    fd = os.open(path.anchor or ".", flags)
    try:
        for part in components:
            previous, fd = fd, os.open(part, flags, dir_fd=fd)
            os.close(previous)
        info = os.fstat(fd)
        if info.st_uid != os.geteuid() or info.st_mode & 0o077:
            raise ValueError("--filter-lock needs a private directory owned by the current user")
        yield fd
    finally:
        os.close(fd)


@contextmanager
def _filter_slot(fd, timeout=300):
    if fd is None:
        yield
        return
    import fcntl

    deadline = time.monotonic() + timeout
    while True:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            break
        except BlockingIOError:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError(f"Waited {timeout}s for --filter-lock") from None
            time.sleep(min(0.1, remaining))
    try:
        if not os.fstat(fd).st_nlink:
            raise ValueError("--filter-lock directory was removed")
        yield
    finally:
        fcntl.flock(fd, fcntl.LOCK_UN)


def filter_exposure(repo, source, layer, strength, oidn, threads, *, comparison, guide_detail, filter_lock):
    # Both backends decode the entire EXR. Leave Cycles, the phone sensor
    # and PNG output outside this critical section.
    with _filter_slot(filter_lock):
        pixels = _filter(
            repo, source, layer, strength, oidn if strength else None, threads, guide_detail=guide_detail
        )
        reference = _filter(repo, source, layer, 0.82, guide_detail=guide_detail) if comparison else None
    return pixels, reference


def _filter(repo, source, layer, strength, oidn=None, threads=1, *, guide_detail=False):
    options = ["--guide-detail"] if guide_detail else []
    if oidn:
        data = subprocess.check_output(
            [
                "node",
                str(Path(__file__).with_name("pfm.mjs")),
                str(source),
                layer,
                str(oidn),
                str(strength),
                str(Path(repo).resolve()),
                str(threads),
                *options,
            ]
        )
    else:
        data = subprocess.check_output(
            [
                "node",
                str(Path(__file__).with_name("guided.mjs")),
                str(Path(repo).resolve()),
                str(source),
                layer,
                str(strength),
                *options,
            ]
        )
    width, height = np.frombuffer(data, np.uint32, count=2)
    rgba = np.frombuffer(data, np.float32, offset=8)
    if len(rgba) != int(width) * int(height) * 4 or not np.isfinite(rgba).all():
        raise ValueError("Invalid Riffglass filter output")
    return int(width), int(height), rgba


def _save(scene, path, pixels):
    import bpy

    width, height, rgba = pixels
    image = bpy.data.images.new("Riffglass filtered frame", width, height, alpha=True, float_buffer=True)
    try:
        image.alpha_mode = "PREMUL"
        image.pixels.foreach_set(rgba)
        image.update()
        # save_render applies the scene's view transform, look and exposure once.
        image.save_render(str(Path(path).resolve()), scene=scene)
    finally:
        bpy.data.images.remove(image)


def _develop(scene, path, pixels, reference, response, *, span=0.5):
    """Sample the same detector once per filtered exposure before display."""

    def save(filename, values):
        if response is not None:
            values = response(values, span=span)
        _save(scene, filename, values)

    save(path, pixels)
    if reference is not None:
        save(str(path) + ".rg.png", reference)


def render_filtered(
    scene,
    path,
    repo,
    *,
    strength=1.0,
    oidn=None,
    threads=1,
    comparison=False,
    response=None,
    guide_detail=False,
    filter_lock=None,
):
    """Render a single-layer Cycles still, guide it in linear RGB and save a PNG.

    Use a fixed Cycles seed for reproducible frames. The SDK checkout at repo
    supplies the filter. The caller owns the camera, lighting and sample budget.
    """
    import bpy

    if guide_detail and not strength:
        raise ValueError("Guide detail requires a nonzero filter strength")
    if not 0 <= strength <= 1:
        raise ValueError("Expected a strength between zero and one")
    if scene.render.engine != "CYCLES":
        raise ValueError("Expected a Cycles scene")
    (layer,) = [layer for layer in scene.view_layers if layer.use]
    settings = scene.render.image_settings
    if settings.file_format != "PNG":
        raise ValueError("Set the scene output format to PNG")
    old = (
        scene.cycles.use_denoising,
        layer.cycles.denoising_store_passes,
        settings.color_depth,
        settings.color_mode,
        settings.exr_codec,
    )
    try:
        scene.cycles.use_denoising = False
        layer.cycles.denoising_store_passes = True
        bpy.ops.render.render(scene=scene.name)
        settings.file_format = "OPEN_EXR_MULTILAYER"
        settings.color_depth = "32"
        settings.exr_codec = "NONE"
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / "passes.exr"
            bpy.data.images["Render Result"].save_render(str(source), scene=scene)
            pixels, reference = filter_exposure(
                repo, source, layer.name, strength, oidn, threads,
                comparison=comparison, guide_detail=guide_detail, filter_lock=filter_lock,
            )
    finally:
        settings.file_format = "PNG"
        (
            scene.cycles.use_denoising,
            layer.cycles.denoising_store_passes,
            settings.color_depth,
            settings.color_mode,
            settings.exr_codec,
        ) = old
    _develop(scene, path, pixels, reference, response)
