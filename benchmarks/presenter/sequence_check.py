"""Independently check the assembled 360-frame film, including the decoded media."""

import argparse
from fractions import Fraction
import json
from pathlib import Path
import re
import wave

import sequence as seq
from filmcheck import _pipe, audio_lag, require


def dimensions(width, height, review):
    require(
        type(review) is bool and type(width) is int and type(height) is int and 72 <= width <= 1080
        and width % 2 == 0 and width * 16 == height * 9,
        "Use even 9:16 dimensions from 72x128 through 1080x1920",
    )
    require(review or width == 1080, "Delivery requires 1080x1920. Use --review for smaller pictures.")


def sidecar(plan):
    def time(sample):
        # Clamp nearest-ms rounding to the same half-open set of frame
        # starts. 2000 samples -> 41 ms, but 2001 samples -> 42 ms.
        frame = (sample + seq.STEP - 1) // seq.STEP
        lower = (frame - 1) * 1000 // seq.FPS + 1
        upper = frame * 1000 // seq.FPS
        ms = min(upper, max(lower, (sample + 24) // 48))
        return f"00:00:{ms // 1000:02}.{ms % 1000:03}"

    from html import escape

    lines = ["WEBVTT", ""]
    for cue in plan["captions"]:
        a, b = time(cue["startSample"]), time(cue["endSample"])
        require(a != b, "Caption too short for WebVTT")
        lines.extend([cue["id"], f"{a} --> {b}", escape(cue["text"], quote=False), ""])
    return "\n".join(lines) + "\n"


def subtitles(plan):
    """ASS cues at displayed frame starts. Derive them from resolved captions."""
    header = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Voice,DejaVu Sans,65,&H00FFFFFF,&H00FFFFFF,&H70000000,&H99000000,-1,0,0,0,100,100,0,0,1,3,2,2,95,95,298,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""

    def time(n):
        # Centiseconds rounded DOWN after selecting the first displayed
        # frame. Earlier rounding can move a caption by a full frame.
        frame = (n + seq.STEP - 1) // seq.STEP
        cs = frame * 100 // seq.FPS
        return f"0:00:{cs // 100:02}.{cs % 100:02}"

    lines = [header]
    for cue in plan["captions"]:
        text = cue["text"]
        require(not re.search(r"[\\{}]", text), "Burned captions require plain text without ASS controls")
        a, b = time(cue["startSample"]), time(cue["endSample"])
        if a != b:
            lines.append(f"Dialogue: 0,{a},{b},Voice,,0,0,0,,{text}\n")
    return "".join(lines)


def _streams(source, width, height, *, frames=seq.FRAMES):
    fields = (
        "stream=index,codec_type,codec_name,profile,width,height,pix_fmt,color_range,color_space,"
        "color_primaries,color_transfer,channels,sample_rate,time_base,start_pts,duration_ts:"
        "packet=stream_index,pts,duration:packet_side_data=side_data_type,skip_samples,discard_padding"
    )
    data = _pipe(["ffprobe", "-v", "error", *source, "-show_entries", fields, "-of", "json"], 600000)
    probe = json.loads(data)
    require(len(probe["streams"]) == 2, "Expected one picture and one audio stream")
    video, audio = probe["streams"]
    require(
        video["codec_name"] == "h264" and video["pix_fmt"] == "yuv420p"
        and video.get("color_range") == "tv" and video.get("color_space") == "bt709"
        and video.get("color_primaries") == video.get("color_transfer") == "bt709"
        and (video["width"], video["height"]) == (width, height),
        "Expected the declared H.264 9:16 BT.709 picture",
    )
    require(
        audio["codec_name"] == "aac" and audio.get("profile") == "LC" and audio["channels"] == 2
        and int(audio["sample_rate"]) == seq.RATE,
        "Expected 48 kHz stereo AAC-LC",
    )
    for stream in (video, audio):
        duration = stream["duration_ts"] * Fraction(stream["time_base"])
        require(stream["start_pts"] == 0 and duration * seq.FPS == frames, "Unexpected stream timing")
    packets = probe["packets"]
    tick = Fraction(video["time_base"]) * seq.FPS
    starts = sorted(p["pts"] * tick for p in packets if p["stream_index"] == video["index"])
    require(starts == list(range(frames)), "Non-contiguous video presentation timestamps")
    require(
        all(p["duration"] * tick == 1 for p in packets if p["stream_index"] == video["index"]),
        "Unexpected video packet duration",
    )
    snd = [p for p in packets if p["stream_index"] == audio["index"]]
    require(snd and Fraction(audio["time_base"]) == Fraction(1, seq.RATE), "Unexpected audio time base")
    skip = sum(item.get("skip_samples", 0) for item in snd[0].get("side_data_list", []))
    require(snd[0]["pts"] == -skip and 0 <= skip <= 1024, "Incorrect AAC priming")
    t = -skip
    for p in snd:
        require(p["pts"] == t and 0 < p["duration"] <= 1024, "Audio gap or overlap")
        t += p["duration"]
    require(t == frames * seq.STEP, "Wrong AAC presentation length")
    return dict(packets=len(snd), skipSamples=skip, presentedSamples=t)


def _decoded(args, *, frames=seq.FRAMES):
    # Frame hashes stream the full-resolution *decoded* pictures without
    # retaining a frame stack. Also flag low-motion runs longer than 250 ms.
    vf = "freezedetect=n=0.0001:d=0.25,metadata=mode=print:key=lavfi.freezedetect.freeze_start:file=-"
    raw = _pipe([
        *args, "-map", "0:v:0", "-vf", vf, "-fps_mode", "passthrough", "-threads", "1",
        "-f", "framehash", "-hash", "sha256", "pipe:1",
    ], 131072).decode()
    require("freeze_start" not in raw, "Decoded picture freeze for at least 250 ms")
    hashes = re.findall(r",\s*([0-9a-f]{64})$", raw, re.M)
    require(len(hashes) == frames, "Missing decoded pictures")
    require(len(set(hashes)) == frames, "Duplicate decoded picture")
    return seq._hash(hashes)


def _audio(master, decoded):
    import numpy as np

    samples, odd = divmod(len(decoded), 4)
    padding = samples - seq.SAMPLES
    require(not odd and 0 <= padding < 1024, "Missing audio samples or excessive end padding")
    decoded = decoded[: 4 * seq.SAMPLES]
    # AAC may bleed across a hard cut with active narration. The stock
    # takes have silent tails and heads, so verify the entire product gap.
    first, last = 4 * seq.BLOCK, 8 * seq.BLOCK
    a = first + (4096 if any(master[first - 8192 : first]) else 0)
    b = last - (4096 if any(master[last : last + 8192]) else 0)
    mid = decoded[a:b]
    peak = int(np.abs(np.frombuffer(mid, "<i2").astype(np.int32)).max())
    require(peak <= 8, "Unexpected audio in the silent product interval")
    clips = _clips(master, decoded, (("hook", 0), ("close", 2 * seq.BLOCK)))
    return dict(decodedSamples=samples, endPadding=padding, quietPeak=peak, clips=clips)


def _clips(master, decoded, offsets, *, length=seq.BLOCK):
    import numpy as np

    clips = {}
    for name, start in offsets:
        span = slice(4 * start, 4 * (start + length))
        # The lag probe averages groups of six samples. Zero-pad its inputs only.
        pad = bytes(4 * (-length % 6))
        lag = audio_lag(master[span] + pad, decoded[span] + pad, 0)
        require(
            lag["lagSamples"] is not None and abs(lag["lagSamples"]) <= 1,
            f"{name} AAC waveform differs from source or is late",
        )
        # The delay probe uses the stronger channel. Compare the waveform
        # on both channels to detect missing or replaced stereo content.
        a = np.frombuffer(master[span], "<i2").reshape(-1, 2).astype(float)
        b = np.frombuffer(decoded[span], "<i2").reshape(-1, 2).astype(float)
        error = np.sum((a - b) ** 2, axis=0) / np.maximum(1, np.sum(a * a, axis=0))
        require(np.all(error < 0.08), f"{name} decoded channel mismatch")
        clips[name] = dict(lag=lag, relativeError=error.tolist())
    return clips


def _native_project(directory):
    """Match native-frames.mjs, including lock files, media, alignment and strand guides."""
    import hashlib

    seal = hashlib.sha256()

    def visit(folder, prefix):
        for path in sorted(folder.iterdir(), key=lambda x: x.name.encode("utf-16-be")):
            require(not path.is_symlink(), f"Unexpected native project link: {path}")
            if path.is_dir():
                visit(path, prefix + path.name + "/")
            else:
                require(path.is_file() and path.stat().st_size <= 64 << 20, "Invalid native project file")
                item = [prefix + path.name, seq._file(path)]
                seal.update((json.dumps(item, ensure_ascii=False, separators=(",", ":")) + "\n").encode())

    visit(Path(directory).resolve(), "")
    return seal.hexdigest()


def cycles_recipe(recipe, dims, take):
    """Bind a Cycles render to a five-second capture, even for trimmed pictures."""
    shot = recipe.get("shot")
    require(
        seq._sha(take) and seq._int(recipe.get("version")) and recipe["version"] == 1
        and seq._sha(recipe.get("capture")) and isinstance(shot, dict)
        and shot.get("name") == "Mira" and shot.get("take") == take
        and shot.get("frames") == seq.TAKE and shot.get("fps") == seq.FPS
        and shot.get("seconds") == 5 and (shot.get("width"), shot.get("height")) == dims,
        "Stale Cycles project or render recipe",
    )


def hook_coverage(plan, trim_hook):
    """The acting clip keeps its native duration even when its picture ends early."""
    require(type(trim_hook) is bool, "Invalid hook trim")
    if not trim_hook:
        return seq.TAKE
    require(plan["edit"] is not None, "Trimming the hook requires a word-relative cut")
    end = plan["picture"][0]["endFrame"]
    require(0 < end < seq.TAKE, "Expected a cut before the end of the hook")
    return end


def close_coverage(plan):
    """Closing presenter pictures stop at the cut, even when the voice continues."""
    return plan["picture"][2]["endFrame"] - 2 * seq.TAKE


def native_recipe(recipe, dims, count, project=None, take=None):
    shot, settings, runtime = recipe.get("shot"), recipe.get("settings"), recipe.get("runtime")
    require(
        recipe.get("schema") == "presenter.native/1"
        and all(seq._sha(recipe.get(key)) for key in ("sdk", "project", "fingerprint"))
        and isinstance(recipe.get("version"), str) and recipe["version"]
        and isinstance(runtime, dict)
        and all(isinstance(runtime.get(k), str) and runtime[k] for k in ("node", "zlib", "platform", "arch"))
        and isinstance(settings, dict) and settings.get("backend") == "software"
        and seq._int(settings.get("spatial")) and settings["spatial"] in (1, 2)
        and seq._int(settings.get("temporal")) and settings["temporal"] == 1
        and isinstance(shot, dict) and (shot.get("width"), shot.get("height")) == dims
        and shot.get("fps") == seq.FPS and seq._int(shot.get("frames")) and shot["frames"] >= count
        and isinstance(shot.get("name"), str) and shot["name"] and "take" in shot and shot["take"] == take,
        "Stale native project or render recipe",
    )
    if project is not None:
        require(
            take is not None and shot["name"] == "Mira" and shot["frames"] == seq.TAKE
            and shot.get("seconds") == 5 and recipe["project"] == _native_project(project),
            "Native render differs from presenter project",
        )


def _picture_inputs(info, selected):
    """Selected RGB bytes and compositing inputs, distinct from the edit plan."""
    return seq._hash([
        "presenter.picture-inputs/1", info["renderer"], info["encoder"],
        info["width"], info["height"], seq.FPS, selected,
        info["burn"], info["files"]["captions.ass"] if info["burn"] else None,
    ])


def check(directory, hook, close):
    root = Path(directory).resolve()
    info = seq._json(root / "delivery.json")[0]
    require(
        info.get("schema") in ("presenter.delivery/1", "presenter.delivery/2", "presenter.delivery/3"),
        "Unexpected delivery schema",
    )
    archived = info["schema"] != "presenter.delivery/1"
    card = info["schema"] == "presenter.delivery/3"
    shots = {"hook", "detail", "close"} | ({"card"} if card else set())
    require(("trimHook" in info) == archived, "Invalid hook trim declaration")
    w, h = info["width"], info["height"]
    dimensions(w, h, info["review"])
    names = {"sequence.mp4", "sequence.json", "narration.wav", "captions.vtt", "input.sha256"}
    cycles = info.get("cycles")
    require(isinstance(cycles, dict) and set(cycles) == {"hook", "close"}, "Invalid Cycles shots")
    if archived:
        names.update(f"cycles-{name}.json" for name, digest in cycles.items() if digest is not None)
    native = info.get("native", {})
    require(isinstance(native, dict) and native.keys() <= shots, "Invalid native shots")
    for name, receipt in native.items():
        require(receipt == f"native-{name}.json", "Invalid native receipt name")
        names.add(receipt)
    if info["burn"]:
        names.add("captions.ass")
    require(set(info["files"]) == names, "Unexpected set of delivery files")
    for name in names:
        path = root / name
        require(not path.is_symlink() and path.is_file() and seq._file(path) == info["files"][name],
                f"Changed {name}")
    plan = seq._json(root / "sequence.json")[0]
    hashes = info["png"]
    require(isinstance(hashes, dict) and set(hashes) == shots, "Unexpected RGB sources")
    require(plan.get("schema") == (seq.CARD_VERSION if card else seq.VERSION), "Mismatched sequence version")
    for name, frames in hashes.items():
        require(
            isinstance(frames, list) and all(seq._sha(digest) for digest in frames),
            "Invalid RGB source hashes",
        )
    seq.verify(
        plan, hook, close, renderer=info["renderer"],
        detail_hash=seq._hash(hashes["detail"]), detail_frames=len(hashes["detail"]),
        end_hash=seq._hash(hashes["card"]) if card else None,
        end_frames=len(hashes["card"]) if card else None,
    )
    require(len(hashes["close"]) == close_coverage(plan), "Invalid closing frame coverage")
    required = hook_coverage(plan, info.get("trimHook", False))
    require(len(hashes["hook"]) == required, "Invalid hook frame coverage")
    for name, digest in cycles.items():
        if digest is not None:
            take = plan["sources"][name]["take"]
            require(seq._sha(digest) and take is not None, "Missing Cycles source")
            if archived:
                recipe, actual = seq._json(root / f"cycles-{name}.json")
                require(actual == digest, "Changed Cycles recipe")
                cycles_recipe(recipe, (w, h), take)
    for name, receipt in native.items():
        require(not info["cycles"].get(name), "Ambiguous native and Cycles frame receipts")
        take = plan["sources"][name]["take"] if name in plan["sources"] else None
        project = {"hook": hook, "close": close}.get(name)
        native_recipe(seq._json(root / receipt)[0], (w, h), len(hashes[name]), project, take)
    inputs = (root / "input.sha256").read_text("ascii")
    fed = re.findall(r",\s*([0-9a-f]{64})$", inputs, re.M)
    expected = [hashes[r["shot"]][r["localFrame"]] for r in plan["frames"]]
    require(fed == expected, "Encoder input differs from the sequence")
    require(len(set(expected)) == seq.FRAMES, "Duplicate source picture")
    require((root / "captions.vtt").read_text("utf-8") == sidecar(plan), "Stale captions")
    if info["burn"]:
        require((root / "captions.ass").read_text("utf-8") == subtitles(plan), "Stale burned captions")
    with wave.open(str(root / "narration.wav"), "rb") as f:
        require(
            (f.getnchannels(), f.getsampwidth(), f.getframerate(), f.getnframes())
            == (2, 2, seq.RATE, seq.SAMPLES), "Unexpected WAV format or length",
        )
        master = f.readframes(seq.SAMPLES)
    require(
        seq._digest(master) == info["pcmSha256"] and master == seq.soundtrack(hook, close),
        "Narration must equal the original hook, silence and close sample for sample",
    )
    source = ["-threads", "1", "-protocol_whitelist", "file", "-f", "mov", "-i", str(root / "sequence.mp4")]
    clock = _streams(source, w, h)
    args = ["ffmpeg", "-v", "error", "-nostdin", "-xerror", "-filter_threads", "1", *source]
    decoded = _pipe(
        [*args, "-map", "0:a:0", "-threads", "1", "-f", "s16le", "pipe:1"],
        4 * (seq.SAMPLES + 1024),
    )
    audio = _audio(master, decoded)
    video = _decoded(args)
    return dict(
        schema="presenter.sequence-check/1", review=info["review"], width=w, height=h, fps=seq.FPS,
        frames=seq.FRAMES, seconds=15, sampleRate=seq.RATE, stereoPcm16=seq._digest(master),
        aac={**clock, **audio}, decodedPicturesSha256=video, captions=len(plan["captions"]),
        burn=info["burn"], cuts=plan["cuts"], picture=plan["picture"],
        pictureInputsSha256=_picture_inputs(info, expected),
        movieSha256=info["files"]["sequence.mp4"],
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("directory", "hook", "close"):
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    print(json.dumps(check(args.directory, args.hook, args.close), indent=2))
