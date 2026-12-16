"""Local review of a five-second Riffglass presenter delivery. No rendering."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
import wave


FRAMES, FPS, RATE = 120, 24, 48000
SAMPLES = RATE * FRAMES // FPS
REGIONS = ("leftEye", "rightEye", "mouth")
SOURCE_HASHES = ("mainSha256", "performanceSha256", "stereoPcm16")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def valid_hash(value):
    return isinstance(value, str) and re.fullmatch("[a-f0-9]{64}", value) is not None


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as source:
        while block := source.read(256 * 1024):
            h.update(block)
    return h.hexdigest()


def read(path):
    require(path.stat().st_size <= 2_000_000, "Oversized metadata")
    return json.loads(path.read_bytes())


def archive(folder):
    base = folder / "build"
    names = [n for n in ("native", "cycles") if (base / f"{n}.video.manifest.json").is_file()]
    require(len(names) == 1, "Supply one native or Cycles delivery directory")
    stem = names[0]
    record = read(base / f"{stem}.video.manifest.json")
    profile = record["profile"]
    require(
        record["format"] == "riffglass.artifacts/1"
        and profile["kind"] == "presenter-stream"
        and profile["target"] == "Mira"
        and profile["range"] == [0, FRAMES]
        and profile["rate"] == str(FPS)
        and profile["frames"] == FRAMES
        and profile["renderer"]["backend"] == ("software" if stem == "native" else "cycles"),
        "Expected a five-second presenter delivery at 24 fps",
    )
    packets = profile["packets"]
    require(
        len(packets) == FRAMES
        and all(p["frame"] == i and valid_hash(p["sha256"]) for i, p in enumerate(packets))
        and sha("".join(p["sha256"] for p in packets).encode()) == profile["frameDigest"],
        "Invalid sequence of input PNG hashes",
    )
    movie, master = base / f"{stem}.mp4", base / f"{stem}.wav"
    for file in (movie, master):
        recorded = record["outputs"][file.name]
        require(
            recorded["size"] == file.stat().st_size and recorded["sha256"] == digest(file),
            "Size or SHA-256 mismatch on " + file.name,
        )
    with wave.open(str(master), "rb") as sound:
        require(sound.getparams()[:4] == (2, 2, RATE, SAMPLES), "Expected 48 kHz stereo PCM16")
        pcm = sound.readframes(SAMPLES)
        require(len(pcm) == 4 * SAMPLES, "Short WAV master")
    renderer = profile["renderer"]
    if stem == "cycles":
        require(renderer.get("stereoPcm16") == sha(pcm), "Cycles master differs from its source digest")
        require(
            all(valid_hash(renderer.get(key)) for key in ("performanceSha256", "mainSha256")),
            "Missing project hash in Cycles manifest",
        )
    return movie, record["outputs"][movie.name]["sha256"], profile, pcm


def project_source(project):
    script = Path(__file__).resolve().with_name("film-source.mjs")
    source = json.loads(_pipe(["node", str(script), str(project.resolve())], 1024))
    require(isinstance(source, dict), "Expected SDK project hashes")
    return source


def motion(path, renderer, pcm, project=None):
    tracks = read(path)
    require(isinstance(tracks, dict), "Expected a timing report")
    require(isinstance(renderer, dict), "Expected a presenter renderer")
    backend = renderer.get("backend")
    require(backend in ("cycles", "software"), "Unknown presenter renderer")
    # Earlier archive-only reviews also accepted unversioned timing rows.
    if project is not None or "schema" in tracks:
        require(
            tracks.get("schema") == "presenter.timing/1" and tracks.get("fps") == FPS,
            "Expected presenter.timing/1 at 24 fps",
        )
        require(valid_hash(tracks.get("take")), "Missing or invalid timing digest (take)")
    for key in SOURCE_HASHES:
        require(valid_hash(tracks.get(key)), f"Missing or invalid timing digest ({key})")
        if backend == "cycles" or key in renderer:
            require(tracks[key] == renderer.get(key), f"Different shot in timing file ({key})")
    require(tracks["stereoPcm16"] == sha(pcm), "Timing file and PCM master disagree")
    rows = tracks.get("frames")
    require(isinstance(rows, list) and len(rows) == FRAMES, "Missing timing rows")
    for i, row in enumerate(rows):
        require(row["frame"] == i and abs(row["seconds"] - i / FPS) < 0.0001, "Different timing grid")
        require(
            len(row["lidGapMm"]) == 2
            and all(math.isfinite(v) for v in (*row["lidGapMm"], row["mouthGapMm"])),
            "Invalid aperture measurement",
        )
        for region in REGIONS:
            x0, y0, x1, y1 = row["regions"][region]
            require(0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1, "Invalid normalized region")
    for key in ("fullBlinkFrames", "fullSealFrames"):
        indices = tracks.get(key)
        require(
            isinstance(indices, list)
            and all(type(i) is int and 0 <= i < FRAMES for i in indices)
            and indices == sorted(set(indices)),
            "Invalid closure frames",
        )
    if project is not None:
        # The SDK fingerprints what the renderer evaluates. The timing
        # hashes cover the raw script, metadata, guide data and stereo mix.
        expected = {key: tracks[key] for key in (*SOURCE_HASHES, "take")}
        if backend == "software":
            expected["fingerprint"] = renderer.get("fingerprint")
            require(valid_hash(expected["fingerprint"]), "Missing or invalid native project fingerprint")
        source = project_source(project)
        for key, value in expected.items():
            require(source.get(key) == value, f"Different shot in supplied project ({key})")
    return tracks


def _pipe(args, limit):
    # Bound the decoded payload even if the manifest or input is wrong.
    with subprocess.Popen(args, stdout=subprocess.PIPE) as process:
        try:
            data = process.stdout.read(limit + 1)
        finally:
            process.stdout.close()
    require(len(data) <= limit and process.returncode == 0, "Unexpected output from " + args[0])
    return data


def decode(movie, profile):
    source = ["-threads", "1", "-protocol_whitelist", "file", "-f", "mov", "-i", str(movie)]
    fields = (
        "stream=index,codec_type,codec_name,width,height,pix_fmt,color_range,color_space,"
        "color_primaries,color_transfer,start_time,channels,sample_rate:packet=stream_index,pts_time"
    )
    probe = json.loads(
        _pipe(
            [
                "ffprobe",
                "-v",
                "error",
                *source,
                "-show_entries",
                fields,
                "-of",
                "json",
            ],
            256_000,
        )
    )
    video, audio = probe["streams"]
    w, h = profile["width"], profile["height"]
    require(
        video["codec_name"] == "h264"
        and video["pix_fmt"] == "yuv420p"
        and video["color_range"] == "tv"
        and video.get("color_space")
        == video.get("color_primaries")
        == video.get("color_transfer")
        == "bt709"
        and (video["width"], video["height"]) == (w, h)
        and 72 <= w <= 2160
        and 16 * w == 9 * h
        and not w % 2
        and audio["codec_name"] == "aac"
        and audio["channels"] == 2
        and int(audio["sample_rate"]) == RATE,
        "Expected the declared portrait H.264 BT.709 picture and stereo AAC",
    )
    pts = sorted(float(p["pts_time"]) for p in probe["packets"] if p["stream_index"] == video["index"])
    require(
        len(pts) == FRAMES and all(abs(t - i / FPS) <= 1e-5 for i, t in enumerate(pts)),
        "Unexpected picture timestamps",
    )
    common = ["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-filter_threads", "1", *source]
    pcm = _pipe([*common, "-map", "0:a:0", "-threads", "1", "-f", "s16le", "-"], 4 * (SAMPLES + 1024))
    require(len(pcm) >= 4 * SAMPLES and len(pcm) % 4 == 0, "Incomplete AAC decode")
    # Preserve the actual limited-range luma plane. Use a fixed ceiling so
    # memory and review thresholds do not grow with the delivery resolution.
    width, height = min(w, 216), min(h, 384)
    size = width * height * 3 // 2
    yuv = _pipe(
        [
            *common,
            "-map",
            "0:v:0",
            "-vf",
            f"scale={width}:{height}:flags=area",
            "-fps_mode",
            "passthrough",
            "-pix_fmt",
            "yuv420p",
            "-threads",
            "1",
            "-f",
            "rawvideo",
            "-",
        ],
        FRAMES * size,
    )
    require(len(yuv) == FRAMES * size, "Missing decoded picture")
    return width, height, yuv, pcm[: 4 * SAMPLES], round(float(audio["start_time"]) * RATE)


def audio_lag(master, decoded, stream_start):
    """Estimate AAC delay relative to matching PCM, independent of lip motion."""
    import numpy as np

    left, right = np.frombuffer(master, "<i2").reshape(-1, 2).T.astype(float)
    channel = int(right @ right > left @ left)
    a = (left, right)[channel]
    b = np.frombuffer(decoded, "<i2").reshape(-1, 2)[:, channel].astype(float)
    result = {"streamStartSamples": stream_start, "channel": channel, "lagSamples": None}
    # Search +/-200 ms using an 8 kHz waveform. Use the same 4.6 seconds of
    # master at every lag. Remove the mean and normalise by overlap energy.
    stride = 6
    radius = RATE // 5
    k = radius // stride
    x, y = (v.reshape(-1, stride).mean(1) for v in (a, b))
    x = x[k:-k] - x[k:-k].mean()
    n = len(x)
    length = 1 << (len(y) + n - 2).bit_length()
    dots = np.fft.irfft(np.fft.rfft(y, length) * np.fft.rfft(x[::-1], length), length)[n - 1 : len(y)]

    def sums(z):
        total = np.r_[0.0, z.cumsum()]
        return total[n:] - total[:-n]

    energy = np.maximum(0, sums(y * y) - sums(y) ** 2 / n)
    corr = dots / np.maximum(1.0, np.sqrt((x @ x) * energy))
    peak = int(corr.argmax())
    runner = corr[np.abs(np.arange(len(corr)) - peak) > 80].max()
    result.update(correlation=round(float(corr[peak]), 5), otherPeak=round(float(runner), 5))
    if corr[peak] < 0.7 or corr[peak] - runner < 0.08 or peak in (0, 2 * k):
        result["note"] = "Weak, repeated or out-of-window waveform match"
        return result
    coarse = (peak - k) * stride
    ref = a[radius:-radius]
    ref = ref - ref.mean()

    def agreement(lag):
        sample = b[radius + lag : len(b) - radius + lag]
        sample = sample - sample.mean()
        return float((ref @ sample) / max(1.0, np.sqrt((ref @ ref) * (sample @ sample))))

    lag = max(range(coarse - stride, coarse + stride + 1), key=agreement)
    result.update(lagSamples=lag, totalDelayMs=round((lag + stream_start) * 1000 / RATE, 4))
    if abs(lag + stream_start) > RATE // 1000:
        result["note"] = "Check delay against WAV master and stream start"
    return result


def _range(pixels):
    import numpy as np

    p05, p95 = np.percentile(pixels, [5, 95])
    return round(float(p95 - p05), 2)


def _crop(y, rect):
    import numpy as np

    h, w = y.shape
    x0, y0, x1, y1 = rect
    # Compare like positions in each projected feature box, with a fixed
    # grid to accommodate small changes in perspective and head position.
    xs = ((x0 + (x1 - x0) * (np.arange(24) + 0.5) / 24) * w).astype(int)
    ys = ((y0 + (y1 - y0) * (np.arange(12) + 0.5) / 12) * h).astype(int)
    return y[ys[:, None], xs]


def _transient(before, now, after):
    import numpy as np

    # Keep changes that reverse in a single frame. Allow a one-pixel
    # displacement of an ordinary moving edge in either neighbouring image.
    low, high = np.minimum(before, after), np.maximum(before, after)
    for axis in (0, 1):
        for plane, op in ((low, np.minimum), (high, np.maximum)):
            view = plane if axis == 0 else plane.T
            pairs = op(view[1:], view[:-1])
            op(view[1:], pairs, out=view[1:])
            op(view[:-1], pairs, out=view[:-1])
    change = np.maximum(now - high, low - now)
    active = change >= 24
    # A sliding 12x12 count prevents tile-boundary misses.
    total = np.pad(active, ((1, 0), (1, 0))).cumsum(0).cumsum(1)
    count = total[12:, 12:] - total[12:, :-12] - total[:-12, 12:] + total[:-12, :-12]
    i, j = np.unravel_index(int(count.argmax()), count.shape)
    return dict(
        pixels=int(active.sum()),
        peak=max(0, int(change.max())),
        cluster=int(count[i, j]),
        box=[int(j), int(i), int(j + 12), int(i + 12)],
    )


def analyze(yuv, width, height, packets, tracks=None):
    import numpy as np

    frames = np.frombuffer(yuv, np.uint8).reshape(FRAMES, -1)
    luma = frames[:, : width * height].reshape(FRAMES, height, width)
    rows, inputs, crops = [], {}, []
    prev = None
    now = luma[0].astype(np.int16)
    for i in range(FRAMES):
        after = luma[i + 1].astype(np.int16) if i + 1 < FRAMES else None
        flags = []
        row = dict(
            frame=i,
            seconds=round(i / FPS, 5),
            flags=flags,
            contrast=_range(now),
            darkFraction=round(float((now <= 17).mean()), 6),
            whiteFraction=round(float((now >= 234).mean()), 6),
        )
        key = packets[i]["sha256"]
        if key in inputs:
            row["sameInputAs"] = inputs[key]
            flags.append("repeated-input")
        inputs[key] = i
        if row["whiteFraction"] >= 0.02:
            flags.append("bright-limit")
        if row["darkFraction"] >= 0.10:
            flags.append("dark-limit")
        if row["contrast"] <= 24:
            flags.append("narrow-range")
        if prev is not None:
            row["meanLumaStep"] = round(float(np.abs(now - prev).mean()), 4)
            if np.array_equal(frames[i], frames[i - 1]):
                flags.append("identical-decoded-sample")
        if prev is not None and after is not None:
            impulse = row["reversal"] = _transient(prev, now, after)
            if impulse["cluster"] >= 8:
                flags.append("local-reversal")
            if impulse["pixels"] >= width * height * 0.08:
                flags.append("widespread-reversal")
        if tracks:
            track = tracks["frames"][i]
            sampled = {k: _crop(now, track["regions"][k]) for k in REGIONS}
            row["features"] = {}
            for name, picture in sampled.items():
                feature = row["features"][name] = {"contrast": _range(picture)}
                if i:
                    feature["meanLumaStep"] = round(float(np.abs(picture - crops[-1][name]).mean()), 3)
            if "local-reversal" in flags:
                x, y, x1, y1 = row["reversal"]["box"]
                region_hits = row["reversal"]["overlap"] = []
                for k, name in enumerate(REGIONS):
                    a, b, c, d = track["regions"][name]
                    if x1 <= a * width or x >= c * width or y1 <= b * height or y >= d * height:
                        continue
                    adjacent = tracks["frames"][i - 1 : i + 2]
                    gaps = [t["mouthGapMm"] if k == 2 else t["lidGapMm"][k] for t in adjacent]
                    region_hits.append(dict(feature=name, apertureSpanMm=round(max(gaps) - min(gaps), 3)))
            crops.append(sampled)
        rows.append(row)
        prev, now = now, after

    # A static image over a large expected change warrants inspection. A
    # changed image cannot prove the correct pose or anatomical visibility.
    if tracks:
        for k, name in enumerate(REGIONS):
            mouth = name == "mouth"
            gaps = [r["mouthGapMm"] if mouth else r["lidGapMm"][k] for r in tracks["frames"]]
            for i in tracks["fullSealFrames" if mouth else "fullBlinkFrames"]:
                cue = rows[i]["features"][name]
                cue["closure"] = "seal" if mouth else "blink"
                refs = [
                    j
                    for j in range(max(0, i - 5), min(FRAMES, i + 6))
                    if gaps[j] - gaps[i] >= (2.0 if mouth else 3.0)
                ]
                if not refs:
                    cue["reference"] = None
                    continue
                j = min(refs, key=lambda index: abs(i - index))
                change = float(np.abs(crops[i][name] - crops[j][name]).mean())
                cue.update(
                    reference=j, gapChangeMm=round(gaps[j] - gaps[i], 3), meanLumaChange=round(change, 3)
                )
                if change <= 1.5:
                    rows[i]["flags"].append(name + "-little-response")
    return rows


def review_points(rows, tracks):
    """Choose specific moments to inspect without claiming an error verdict."""
    local = [
        r for r in rows[1:-1] if "local-reversal" in r["flags"] and "widespread-reversal" not in r["flags"]
    ]
    quiet = [
        r for r in local if not any(hit["apertureSpanMm"] >= 1 for hit in r["reversal"].get("overlap", []))
    ]
    if local:
        peak = max(quiet or local, key=lambda r: (r["reversal"]["cluster"], r["reversal"]["peak"]))
        result = [("Local reversal", peak["frame"], "reversal")]
    else:
        peak = min(rows, key=lambda r: r["contrast"])
        result = [("Narrowest luminance range", peak["frame"], "center")]
    if tracks:
        for key, label, regions in [
            ("fullBlinkFrames", "Blink cue", ("leftEye", "rightEye")),
            ("fullSealFrames", "Lip seal cue", ("mouth",)),
        ]:
            if tracks[key]:

                def response(i):
                    return min(rows[i]["features"][k].get("meanLumaChange", 256) for k in regions)

                result.append((label, min(tracks[key], key=response), key))
    if len(result) < 3:
        step = max(rows[1:], key=lambda r: r["meanLumaStep"])
        result.append(("Largest adjacent change", step["frame"], "center"))
    if len(result) < 3:
        hold = min(rows[1:], key=lambda r: r["meanLumaStep"])
        result.append(("Smallest adjacent change", hold["frame"], "center"))
    return result


def _rgb(buffer, w, h):
    """Convert limited-range YUV420P BT.709 to sRGB for the review JPEG."""
    import numpy as np
    from PIL import Image

    y = buffer[: w * h].reshape(h, w).astype("f")
    cb, cr = buffer[w * h :].reshape(2, h // 2, w // 2)

    def chroma(plane):
        up = Image.fromarray(plane).resize((w, h), Image.Resampling.BILINEAR)
        return (np.asarray(up, "f") - 128) / 224

    y, cb, cr = (y - 16) / 219, chroma(cb), chroma(cr)
    rgb = np.stack((y + 1.5748 * cr, y - 0.18732 * cb - 0.46812 * cr, y + 1.8556 * cb), axis=-1)
    v = np.clip(rgb, 0, 1)
    linear = np.where(v < 0.081, v / 4.5, ((v + 0.099) / 1.099) ** (1 / 0.45))
    srgb = np.where(linear < 0.0031308, 12.92 * linear, 1.055 * linear ** (1 / 2.4) - 0.055)
    return Image.fromarray(np.rint(255 * srgb).astype(np.uint8))


def _window(kind, i, tracks, rows, w, h):
    if kind == "reversal":
        x, y, x1, y1 = rows[i]["reversal"]["box"]
        cx, cy = (x + x1) / 2, (y + y1) / 2
        width = max(36, round(w * 0.31))
    elif kind == "center":
        cx, cy, width = w / 2, h * 0.49, w
    else:
        names = REGIONS[:2] if kind == "fullBlinkFrames" else ("mouth",)
        rects = [tracks["frames"][i]["regions"][name] for name in names]
        x0, y0 = min(a[0] for a in rects), min(a[1] for a in rects)
        x1, y1 = max(a[2] for a in rects), max(a[3] for a in rects)
        cx, cy = (x0 + x1) * w / 2, (y0 + y1) * h / 2
        width = min(w, round(max((x1 - x0) * w, 1.8 * (y1 - y0) * h) * 1.25))
    width = max(2, width)
    height = max(1, round(width * 0.56))
    x = max(0, min(w - width, round(cx - width / 2)))
    y = max(0, min(h - height, round(cy - height / 2)))
    return x, y, x + width, y + height


def sheet(file, report, yuv, tracks):
    import numpy as np
    from PIL import Image, ImageDraw, ImageFont

    w, h = report["analysisSize"]
    frames = np.frombuffer(yuv, np.uint8).reshape(FRAMES, -1)
    image = Image.new("RGB", (1080, 1038), "#12191f")
    draw = ImageDraw.Draw(image)
    white, muted, accent = "#f6f4ed", "#b3c3cb", "#f7c46a"

    def text(x, y, value, size=15, color=muted):
        try:
            font = ImageFont.truetype("DejaVuSans.ttf", size)
        except OSError:
            font = ImageFont.load_default()
        draw.text((x, y), value, font=font, fill=color)

    text(32, 20, "Presenter  /  Film review", 29, white)
    text(637, 32, f"24 fps     120 frames     SHA-256  {report['movieSha256'][:14]}", 15)
    for k, i in enumerate((0, 24, 48, 72, 96, 119)):
        x = 32 + 171 * k
        tile = _rgb(frames[i], w, h).resize((161, 286), Image.Resampling.LANCZOS)
        image.paste(tile, (x, 78))
        text(x, 371, f"{i:03d}     {i / FPS:0.3f} s")
    for j, (label, i, kind) in enumerate(report["review"]):
        y = 413 + 189 * j
        start = max(0, min(FRAMES - 5, i - 2))
        text(32, y, f"{label}    /    frame {i:03d}", 18, white)
        window = _window(kind, i, tracks, report["frames"], w, h)
        for column, frame in enumerate(range(start, start + 5)):
            x = 32 + column * 205
            tile = _rgb(frames[frame], w, h).crop(window)
            image.paste(tile.resize((196, 110), Image.Resampling.BICUBIC), (x, y + 34))
            if frame == i:
                draw.rectangle((x - 2, y + 32, x + 197, y + 145), outline=accent, width=2)
            text(x, y + 150, f"{frame:03d}     {frame / FPS:0.3f} s", 14, accent if frame == i else muted)
    text(
        32,
        998,
        f"Decoded at {w} x {h} for review. Detail crops enlarged. See audit.json for all frame measurements.",
    )
    image.save(file, quality=92, subsampling=0)


def audit(delivery, destination, timing=None, project=None):
    require(not destination.exists() and not destination.is_symlink(), "Choose a new output directory")
    require(project is None or timing is not None, "--project requires --tracks")
    movie, checksum, profile, master = archive(delivery)
    renderer = profile["renderer"]
    timing_hash = digest(timing) if timing is not None else None
    tracks = motion(timing, renderer, master, project) if timing is not None else None
    w, h, yuv, decoded, start = decode(movie, profile)
    require(digest(movie) == checksum, "Movie changed during decoding")
    if timing is not None:
        require(digest(timing) == timing_hash, "Timing file changed during decoding")
    audio = audio_lag(master, decoded, start)
    rows = analyze(yuv, w, h, profile["packets"], tracks)
    flags = {}
    for row in rows:
        for flag in row["flags"]:
            flags.setdefault(flag, []).append(row["frame"])
    binding = None
    if timing is not None:
        matched = movie.stem == "cycles" or project is not None
        binding = "audio and project hashes" if matched else "audio only"
    report = dict(
        format="presenter-audit/1",
        movieSha256=checksum,
        masterPcmSha256=sha(master),
        source=movie.stem,
        movieSize=[profile["width"], profile["height"]],
        analysisSize=[w, h],
        timingSha256=timing_hash,
        timingMatch=binding,
        audio=audio,
        flaggedFrames=flags,
        review=review_points(rows, tracks),
        frames=rows,
    )
    with TemporaryDirectory(dir=destination.parent) as folder:
        staging = Path(folder) / "review"
        staging.mkdir()
        sheet(staging / "review.jpg", report, yuv, tracks)
        (staging / "audit.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
        require(
            not destination.exists() and not destination.is_symlink(), "Destination appeared during review"
        )
        staging.rename(destination)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("delivery", type=Path)
    parser.add_argument("destination", type=Path, help="New folder for review.jpg and audit.json")
    parser.add_argument("--tracks", type=Path, help="Optional output of timing.py for this take")
    parser.add_argument(
        "--project", type=Path, help="Require --tracks to match this local project and its render"
    )
    args = parser.parse_args()
    results = audit(args.delivery, args.destination, args.tracks, args.project)
    print(json.dumps({k: v for k, v in results.items() if k != "frames"}, indent=2))
