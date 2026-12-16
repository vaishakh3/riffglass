"""Trusted local inputs only. Strip filenames, tags, original audio and other streams."""
import hashlib
import json
from pathlib import Path
import subprocess
import wave

STAGES = ("still", "silent", "speech")


def check(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def local(path):
    path = Path(path).resolve()
    for parent in (path, *path.parents):
        check(not (parent / ".git").exists() and not (parent / "src/core.mjs").is_file(),
              "Keep private study files outside source checkouts")
    return path


def tool(name, args):
    result = subprocess.run([name, "-v", "error", *args], stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    check(result.returncode == 0, name + " rejected local media. Check stream formats and permissions.")
    return result.stdout


def picture(path, stage, width, frames):
    fmt = {".jpg": "jpeg_pipe", ".jpeg": "jpeg_pipe", ".png": "png_pipe"} if stage == "still" else {
        ".mp4": "mov", ".mov": "mov"}
    check(path.suffix.lower() in fmt, "Use JPEG or PNG stills and MP4 or MOV clips")
    source = ["-protocol_whitelist", "file", "-threads", "1", "-f", fmt[path.suffix.lower()], "-i", str(path)]
    probe = json.loads(tool("ffprobe", ["-select_streams", "v:0", "-of", "json", "-show_streams",
        "-show_frames", "-show_entries", "frame=best_effort_timestamp_time", *source]))
    streams, rows = probe.get("streams", []), probe.get("frames", [])
    check(len(streams) == 1, "Expected a picture stream")
    stream = streams[0]
    check((stream["width"], stream["height"]) == (width, width * 16 // 9),
          "Frame size differs from the registered 9:16 portrait")
    check(stream.get("sample_aspect_ratio", "1:1") in ("1:1", "N/A") and
          not any(d.get("rotation", 0) for d in stream.get("side_data_list", [])),
          "Use upright square pixels")
    if stage == "still":
        check(len(rows) == 1, "Use one still")
    else:
        check(len(rows) == frames and all(abs(float(f["best_effort_timestamp_time"]) - i / 24) < .001
                                          for i, f in enumerate(rows)), "Expected 24 fps beginning at zero")
    return source


def normalize(source, voice, stage, destination):
    args = ["-nostdin", "-filter_threads", "1", *source]
    if voice:
        args += ["-protocol_whitelist", "file", "-f", "wav", "-i", str(voice)]
    args += ["-map", "0:v:0", "-map_metadata", "-1", "-map_chapters", "-1", "-sn", "-dn"]
    if voice:
        args += ["-map", "1:a:0", "-c:a", "aac", "-threads:a", "1", "-b:a", "160k"]
    else:
        args += ["-an"]
    if stage == "still":
        args += ["-frames:v", "1", "-c:v", "png", "-pix_fmt", "rgb24"]
    else:
        args += ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", "-preset", "medium",
                 "-fps_mode", "passthrough", "-movflags", "+faststart"]
    tool("ffmpeg", [*args, "-threads:v", "1", "-n", str(destination)])
    data = destination.read_bytes()
    check(0 < len(data) <= 24 * 1024 * 1024, "An encoded member exceeds 24 MiB")
    return digest(data)


def prepare_pair(root, names, stage, width, frames, store):
    check(type(names) is list and len(names) == (3 if stage == "speech" else 2),
          "Give rendered and filmed sources, plus one shared WAV for speech")
    files = []
    for name in names:
        check(isinstance(name, str) and not Path(name).is_absolute(), "Expected a local relative filename")
        path = local(root / name)
        check(path.is_relative_to(root) and path.is_file() and path.stat().st_size <= 512 * 1024 * 1024,
              "Inputs must be local files within the manifest directory, at most 512 MiB")
        files.append(path)
    original = []
    for path in files:
        with path.open("rb") as handle:
            original.append(hashlib.file_digest(handle, "sha256").hexdigest())
    voice = files[2] if stage == "speech" else None
    if voice:
        with wave.open(str(voice), "rb") as track:
            check((track.getnchannels(), track.getsampwidth(), track.getframerate(), track.getnframes())
                  == (2, 2, 48000, frames * 2000), "Use one synchronized 48 kHz stereo PCM16 WAV")
    output, audio = [], []
    for path in files[:2]:
        temp = store / ("work.png" if stage == "still" else "work.mp4")
        key = normalize(picture(path, stage, width, frames), voice, stage, temp)
        if voice:
            audio.append(tool("ffmpeg", ["-nostdin", "-threads", "1", "-i", str(temp), "-map", "0:a:0",
                                         "-c:a", "copy", "-f", "hash", "-hash", "sha256", "-"]))
        # Identical camera controls may be paired with a second render path.
        # The allocator checks the source role and block before freezing.
        if (store / key).exists():
            check(digest((store / key).read_bytes()) == key, "Stored media changed")
            temp.unlink()
        else:
            temp.rename(store / key)
        output.append(key)
    check(not audio or audio[0] == audio[1], "Paired speech audio differs")
    return {"media": output, "source": original}
