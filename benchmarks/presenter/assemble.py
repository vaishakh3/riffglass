"""Assemble a resolved 15 second presenter edit from numbered RGB sequences."""

import argparse
import json
from pathlib import Path
import re
import struct
import subprocess
import tempfile
import wave

import sequence as seq


def _write(path, obj):
    path.write_text(json.dumps(obj, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")


def pictures(folder, limit=None, *, subject="product"):
    """No sorting by spelling or implicit hold when a numbered file is absent."""
    if limit is not None and (not seq._int(limit) or limit <= 0):
        raise ValueError(f"Expected a positive {subject} frame count")
    files = {}
    for path in Path(folder).iterdir():
        match = re.fullmatch(r"([0-9]{1,8})\.png", path.name, re.I)
        if match:
            i = int(match[1])
            if limit is not None and i >= limit:
                continue
            if i in files or path.is_symlink() or not path.is_file():
                raise ValueError(f"Duplicate or invalid PNG {path}")
            files[i] = path
    if not files or sorted(files) != list(range(len(files))):
        raise ValueError(f"Expected consecutive zero-based PNGs in {folder}")
    if limit is not None and len(files) != limit:
        raise ValueError(f"Requested {limit} {subject} frames but found {len(files)}")
    return [files[i] for i in range(len(files))]


def _inspect(files, dimensions):
    checksums = []
    for path in files:
        if not 57 <= path.stat().st_size <= 64 << 20:
            raise ValueError(f"Unexpected PNG length at {path}")
        with path.open("rb") as f:
            header = f.read(26)
        if header[:16] != b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR":
            raise ValueError(f"Expected PNG at {path}")
        size = struct.unpack_from(">II", header, 16)
        if dimensions is None:
            dimensions = size
        if size != dimensions or header[24] != 8 or header[25] not in (2, 6):
            raise ValueError(f"Expected uniform 8-bit RGB or RGBA pictures at {path}")
        checksums.append(seq._file(path))
    return dimensions, checksums


def _distinct_frames(files, rows, dims):
    """Check the selected RGB pictures, independent of compression or metadata."""
    from PIL import Image

    seen = set()
    for row in rows:
        path = files[row["shot"]][row["localFrame"]]
        with Image.open(path, formats=["PNG"]) as image:
            if (image.size != dims or image.mode not in ("RGB", "RGBA")
                    or "transparency" in image.info or getattr(image, "n_frames", 1) != 1):
                raise ValueError(f"Expected one opaque PNG at {path}")
            if image.mode == "RGBA" and image.getchannel("A").getextrema() != (255, 255):
                raise ValueError(f"Transparent picture at {path}")
            pixels = seq._digest(image.convert("RGB").tobytes())
        if pixels in seen:
            raise ValueError(f"Repeated source pixels at {path}")
        seen.add(pixels)


def _cycles(files, hashes, take, dims):
    """If a Cycles recipe is present, bind every frame to its source project."""
    from sequence_check import cycles_recipe

    root = files[0].parent
    manifest, records = root / "render.json", root / ".frames"
    if not any(p.exists() or p.is_symlink() for p in (manifest, records)):
        return None
    if manifest.is_symlink() or records.is_symlink() or not manifest.is_file() or not records.is_dir():
        raise ValueError("Missing Cycles render recipe or ledger")
    recipe, digest = seq._json(manifest)
    cycles_recipe(recipe, dims, take)
    for i, (file, frame) in enumerate(zip(files, hashes, strict=True)):
        receipt = records / f"{i:04}.json"
        if file.name != f"{i:04}.png" or receipt.is_symlink() or not receipt.is_file():
            raise ValueError(f"Missing Cycles receipt: {file.name}")
        stamp = seq._json(receipt)[0]
        checked = stamp.get("files")
        if stamp.get("render") != digest or not isinstance(checked, dict) or checked.get(file.name) != frame:
            raise ValueError(f"Stale Cycles picture: {file.name}")
    return digest


def _archive(manifest, destination, expected):
    data = seq._bytes(manifest, 1 << 20)
    if seq._digest(data) != expected:
        raise ValueError("Changed render recipe during assembly")
    destination.write_bytes(data)


def _native(folder, name, files, hashes, dims, project, take):
    """Verify selected native PNGs before encoding and preserve their recipe."""
    from sequence_check import native_recipe

    root = files[0].parent
    manifest, records = root / "native.json", root / ".native"
    if not any(p.exists() or p.is_symlink() for p in (manifest, records)):
        return None
    if manifest.is_symlink() or records.is_symlink() or not manifest.is_file() or not records.is_dir():
        raise ValueError("Missing native render recipe or ledger")
    recipe, digest = seq._json(manifest)
    native_recipe(recipe, dims, len(files), project, take)
    for i, (file, frame) in enumerate(zip(files, hashes, strict=True)):
        stamp = records / f"{i:04}.json"
        if file.name != f"{i:04}.png" or stamp.is_symlink() or not stamp.is_file():
            raise ValueError(f"Missing native receipt: {file.name}")
        if seq._json(stamp)[0] != dict(render=digest, files={file.name: frame}):
            raise ValueError(f"Stale native picture: {file.name}")
    output = f"native-{name}.json"
    _archive(manifest, folder / output, digest)
    return output


def _encode(folder, files, plan, burn, *, movie_timescale=None):
    # Match the presenter sRGB to limited-range BT.709 conversion. No
    # frame-rate resampling and no soundtrack from the product footage.
    vf = (
        "scale=out_color_matrix=bt709:out_range=tv,format=yuv444p10le,"
        "colorspace=iall=bt709:itrc=iec61966-2-1:irange=tv:all=bt709:range=tv:format=yuv420p"
    )
    if burn:
        vf += ",ass=captions.ass"
    cmd = [
        "ffmpeg", "-v", "error", "-nostdin", "-xerror", "-n", "-filter_threads", "1",
        "-threads", "1", "-noautorotate", "-framerate", str(seq.FPS),
        "-c:v", "png", "-f", "image2pipe", "-i", "pipe:0",
        "-threads", "1", "-f", "wav", "-i", "narration.wav",
        "-map", "0:v:0", "-map", "1:a:0", "-vf", vf, "-fps_mode", "passthrough",
        "-c:v", "libx264", "-threads:v", "1", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p",
        "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv",
        "-c:a", "aac", "-threads:a", "1", "-profile:a", "aac_low", "-b:a", "192k",
        "-movflags", "+faststart", "sequence.mp4",
        "-map", "0:v:0", "-c:v", "copy", "-f", "framehash", "-hash", "sha256", "input.sha256",
    ]
    if movie_timescale is not None:
        # Avoid rounding a fractional-millisecond audio edit to the default MP4 clock.
        at = cmd.index("sequence.mp4")
        cmd[at:at] = ["-movie_timescale", str(movie_timescale)]
    with subprocess.Popen(cmd, cwd=folder, stdin=subprocess.PIPE) as process:
        with process.stdin as sink:
            for row in plan["frames"]:
                path = files[row["shot"]][row["localFrame"]]
                with path.open("rb") as src:
                    while data := src.read(1 << 18):
                        sink.write(data)
        if process.wait():
            raise ValueError("FFmpeg could not encode the sequence")


def _stage(folder, plan, files, hashes, dims, hook, close, review, burn, trim_hook):
    from sequence_check import check, sidecar, subtitles

    recipes = {
        name: _cycles(files[name], hashes[name], plan["sources"][name]["take"], dims)
        for name in ("hook", "close")
    }
    archived = []
    for name, digest in recipes.items():
        if digest:
            output = f"cycles-{name}.json"
            _archive(files[name][0].parent / "render.json", folder / output, digest)
            archived.append(output)
    native = {}
    for name in files:
        project = {"hook": hook, "close": close}.get(name)
        take = plan["sources"][name]["take"] if project is not None else None
        receipt = _native(folder, name, files[name], hashes[name], dims, project, take)
        if receipt:
            if recipes.get(name):
                raise ValueError("Ambiguous native and Cycles frame receipts")
            native[name] = receipt
    pcm = seq.soundtrack(hook, close)
    with wave.open(str(folder / "narration.wav"), "wb") as audio:
        audio.setparams((2, 2, seq.RATE, seq.SAMPLES, "NONE", "not compressed"))
        audio.writeframes(pcm)
    _write(folder / "sequence.json", plan)
    (folder / "captions.vtt").write_text(sidecar(plan), encoding="utf-8")
    if burn:
        (folder / "captions.ass").write_text(subtitles(plan), encoding="utf-8")
    _encode(folder, files, plan, burn)
    names = ["sequence.json", "sequence.mp4", "narration.wav", "captions.vtt", "input.sha256",
             *native.values(), *archived]
    if burn:
        names.append("captions.ass")
    ffmpeg = subprocess.check_output(["ffmpeg", "-version"], text=True).splitlines()[0]
    delivery = dict(
        schema="presenter.delivery/3" if "card" in files else "presenter.delivery/2",
        trimHook=trim_hook, review=review, width=dims[0], height=dims[1], burn=burn,
        encoder=ffmpeg, renderer=plan["renderer"], png=hashes, cycles=recipes, pcmSha256=seq._digest(pcm),
        native=native, files={name: seq._file(folder / name) for name in names},
    )
    _write(folder / "delivery.json", delivery)
    report = check(folder, hook, close)
    _write(folder / "check.json", report)
    return report


def assemble(
    hook, close, hook_png, detail_png, close_png, destination, *,
    review=False, edit=None, captions=None, burn=False, renderer="unbound", detail_frames=None, trim_hook=False,
    end_edit=None, end_png=None,
):
    from sequence_check import close_coverage, dimensions, hook_coverage

    dest = Path(destination).absolute()
    if dest.exists() or dest.is_symlink():
        raise FileExistsError(f"Use a new directory: {dest}")
    if type(trim_hook) is not bool or (trim_hook and edit is None):
        raise ValueError("Trimming the hook requires a word-relative cut")
    if (end_edit is None) != (end_png is None):
        raise ValueError("An end card requires both a closing edit and its own product frames")
    files = {"detail": pictures(detail_png, detail_frames)}
    if end_edit is None:
        files["close"] = pictures(close_png)
    if not trim_hook:
        files["hook"] = pictures(hook_png)
    if any(len(files[k]) != seq.TAKE for k in files if k != "detail"):
        raise ValueError("Expected exactly 120 frames in each presenter take")
    dims, hashes = None, {}
    dims, hashes["detail"] = _inspect(files["detail"], dims)
    dimensions(*dims, review)
    if end_edit is not None:
        files["card"] = pictures(end_png)
        _, hashes["card"] = _inspect(files["card"], dims)
    plan = seq.resolve(
        hook, close, detail_frames=len(files["detail"]), edit=edit, captions=captions,
        renderer=renderer, detail_hash=seq._hash(hashes["detail"]),
        end_edit=end_edit, end_frames=len(files["card"]) if end_edit is not None else None,
        end_hash=seq._hash(hashes["card"]) if end_edit is not None else None,
    )
    if trim_hook:
        files["hook"] = pictures(hook_png, hook_coverage(plan, True), subject="hook")
    if end_edit is not None:
        files["close"] = pictures(close_png, close_coverage(plan), subject="closing")
    for name in ("hook", "close"):
        _, hashes[name] = _inspect(files[name], dims)
    selected = [hashes[r["shot"]][r["localFrame"]] for r in plan["frames"]]
    if len(set(selected)) != seq.FRAMES:
        raise ValueError("Repeated source PNG in the selected edit")
    _distinct_frames(files, plan["frames"], dims)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".sequence-", dir=dest.parent) as tmp:
        stage = Path(tmp) / "export"
        stage.mkdir()
        report = _stage(stage, plan, files, hashes, dims, hook, close, review, burn, trim_hook)
        if dest.exists() or dest.is_symlink():
            raise FileExistsError(f"Output appeared during encoding: {dest}")
        stage.rename(dest)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("hook", "close", "hook_png", "detail_png", "close_png", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--detail-frames", type=int, help="use only the first N product frames")
    parser.add_argument("--trim-hook", action="store_true", help="require only hook pictures before the edit")
    parser.add_argument("--review", action="store_true", help="allow smaller exact 9:16 frames")
    parser.add_argument("--burn", action="store_true", help="also burn captions at displayed frame starts")
    parser.add_argument("--renderer", default="unbound", help="renderer version and settings label")
    parser.add_argument("--captions", type=Path, help="caption edits as a JSON object keyed by cue ID")
    seq.add_cut_options(parser)
    parser.add_argument("--end-png", type=Path, help="closing product sequence, aligned at the last frame")
    args = parser.parse_args()
    edit, end = seq.read_cuts(args)
    report = assemble(
        args.hook, args.close, args.hook_png, args.detail_png, args.close_png, args.output,
        review=args.review, burn=args.burn, renderer=args.renderer, edit=edit,
        trim_hook=args.trim_hook, detail_frames=args.detail_frames, end_edit=end, end_png=args.end_png,
        captions=seq._json(args.captions)[0] if args.captions else None,
    )
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
