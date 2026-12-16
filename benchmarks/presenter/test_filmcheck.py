"""Tiny regressions for filmcheck.py. Set RIFFGLASS_MEDIA_TEST=1 for the MP4 check."""

import hashlib
import json
import math
import os
from pathlib import Path
import struct
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import wave
import zlib

import numpy as np

import filmcheck as qa


def _frame(i):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    # A moving swatch, an exact hold, a single disappearing feature, a
    # returning bright patch and a white flash. Most of the picture is static.
    width, height = 72, 128
    top = (i - 1 if i == 15 else i) % 118
    pixels = bytearray()
    for y in range(height):
        row = bytearray([46 + y, 54 + y, 65 + y] * width)
        if top <= y < top + 5:
            row[:12] = bytes([210, 128, 74] * 4)
        if i == 40 and 44 < y < 50:
            row[36:78] = bytes([10, 26, 47] * 14)
        if i == 82 and 92 <= y < 99:
            row[120:144] = bytes([242, 220, 229] * 8)
        if i == 103:
            row[:] = bytes([255] * len(row))
        pixels.extend(b"\0" + row)
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(pixels))
        + chunk(b"IEND", b"")
    )


def _hash(data):
    return hashlib.sha256(data).hexdigest()


def fixture(root, native=False):
    base = root / "build"
    base.mkdir()
    stem = "native" if native else "cycles"
    master, movie = base / f"{stem}.wav", base / f"{stem}.mp4"
    pcm = bytearray()
    for i in range(240000):
        t = i / 48000
        sample = round(3600 * math.sin(2 * math.pi * (180 * t + 130 * t**2 + 7 * t**3)))
        pcm.extend(struct.pack("<hh", sample, sample))
    with wave.open(str(master), "wb") as out:
        out.setparams((2, 2, 48000, 240000, "NONE", "not compressed"))
        out.writeframes(pcm)
    args = [
        "ffmpeg",
        "-n",
        "-v",
        "error",
        "-threads",
        "1",
        "-filter_threads",
        "1",
        "-framerate",
        "24",
        "-f",
        "image2pipe",
        "-c:v",
        "png",
        "-i",
        "pipe:0",
        "-i",
        str(master),
        "-af",
        "adelay=40:all=1,atrim=end=5",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "12",
        "-threads:v",
        "1",
        "-threads:a",
        "1",
        "-vf",
        "scale=out_color_matrix=bt709:out_range=tv,format=yuv444p10le,"
        "colorspace=iall=bt709:itrc=iec61966-2-1:irange=tv:all=bt709:range=tv:format=yuv420p",
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-color_range",
        "tv",
        str(movie),
    ]
    packets = []
    with subprocess.Popen(args, stdin=subprocess.PIPE) as encoder:
        for i in range(120):
            frame = _frame(i)
            packets.append(dict(frame=i, bytes=len(frame), sha256=_hash(frame)))
            encoder.stdin.write(frame)
    if encoder.returncode:
        raise RuntimeError("Fixture encoding failed")
    if native:
        renderer, tracks = local_project(root / "local project", pcm)
    else:
        renderer = dict(
            backend="cycles", mainSha256="b" * 64, performanceSha256="a" * 64, stereoPcm16=_hash(pcm)
        )
        tracks = timing_data(**renderer)
    profile = dict(
        kind="presenter-stream",
        target="Mira",
        width=72,
        height=128,
        frames=120,
        rate="24",
        renderer=renderer,
        range=[0, 120],
        packets=packets,
        frameDigest=_hash("".join(p["sha256"] for p in packets).encode()),
    )
    outputs = {p.name: dict(size=p.stat().st_size, sha256=_hash(p.read_bytes())) for p in (movie, master)}
    data = dict(format="riffglass.artifacts/1", target="Mira", profile=profile, outputs=outputs)
    (base / f"{stem}.video.manifest.json").write_text(json.dumps(data))
    (root / "timing.json").write_text(json.dumps(tracks))


def timing_data(**hashes):
    regions = dict(
        leftEye=[0.15, 0.32, 0.42, 0.42], rightEye=[0.55, 0.32, 0.83, 0.42], mouth=[0.24, 0.49, 0.77, 0.62]
    )
    frames = [
        dict(
            frame=i,
            seconds=i / 24,
            regions=regions,
            lidGapMm=[0, 0] if i == 40 else [8, 8],
            mouthGapMm=0 if i == 62 else 5,
        )
        for i in range(120)
    ]
    return dict(**hashes, frames=frames, fullBlinkFrames=[40], fullSealFrames=[62])


def local_project(project, pcm):
    # The card uses the real SDK and a pinned voice. Six tiny stand-ins
    # exercise the take seal without loading any presenter geometry.
    (project / "media/objects").mkdir(parents=True)
    (project / "riffglass.json").write_text(json.dumps(dict(format=1, entry="main.rg")))
    repo = Path(__file__).resolve().parents[2]
    version = json.loads((repo / "package.json").read_bytes())["version"]
    lock = dict(format=1, toolchain=version, dependencies=[])
    (project / "riffglass.lock.json").write_text(json.dumps(lock))
    models = {}
    for name in ("face", "eyes", "oral", "hair", "brows", "outfit"):
        data = name.encode()
        (project / f"{name}.glb").write_bytes(data)
        models[name] = dict(bytes=len(data), sha256=_hash(data))
    header = dict(
        format="riffglass.media/1", kind="audio", source=_hash(pcm),
        width=0, height=0, frames=0, samples=240000,
    )
    voice = json.dumps(header).encode() + b"\n" + pcm
    media = f"media/objects/{_hash(voice)}.rgmedia"
    (project / media).write_bytes(voice)
    main = (
        f'input voice: Media = mediaFile("{media}")\n'
        'video Mira { sequence [card("One", "Test", 5s).narrate(voice, at = 0s)] }\n'
        'export Mira to "test.mp4" at 24fps\n'
    ).encode()
    performance = json.dumps(dict(models=models, audio=_hash(pcm), frames=120, fps=24)).encode()
    (project / "main.rg").write_bytes(main)
    (project / "performance.json").write_bytes(performance)
    (project / "guides.npz").write_bytes(b"guides")
    # Compute the expected fingerprint independently, just as render-proxy.mjs does.
    script = """
        import { openProject } from './src/api.mjs';
        const film = openProject(process.argv[1]).film('Mira');
        console.log(film.estimate({ size: '432x768', spatial: 2 }).fingerprint);
    """
    fingerprint = subprocess.check_output(
        ["node", "--input-type=module", "-e", script, str(project)],
        cwd=repo, text=True,
    ).strip()
    tracks = timing_data(
        schema="presenter.timing/1", fps=24, take=_hash(performance + main + b"guides"),
        mainSha256=_hash(main), performanceSha256=_hash(performance), stereoPcm16=_hash(pcm),
    )
    return dict(backend="software", fingerprint=fingerprint), tracks


class TimingBinding(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.file = self.root / "timing.json"
        self.pcm = b"same narration"
        self.renderer = dict(backend="software", fingerprint="1" * 64)
        self.hashes = dict(mainSha256="2" * 64, performanceSha256="3" * 64, stereoPcm16=_hash(self.pcm))
        self.tracks = timing_data(**self.hashes, schema="presenter.timing/1", fps=24, take="4" * 64)
        self.source = dict(**self.hashes, take=self.tracks["take"], fingerprint=self.renderer["fingerprint"])

    def check(self, tracks, renderer):
        self.file.write_text(json.dumps(tracks))
        return qa.motion(self.file, renderer, self.pcm, self.root)

    def test_same_audio_different_picture(self):
        other = dict(self.tracks, mainSha256="5" * 64, take="6" * 64)
        with patch.object(qa, "project_source", return_value=self.source):
            with self.assertRaisesRegex(ValueError, "mainSha256"):
                self.check(other, self.renderer)
        project = dict(self.source, mainSha256=other["mainSha256"], take=other["take"], fingerprint="7" * 64)
        with patch.object(qa, "project_source", return_value=project):
            with self.assertRaisesRegex(ValueError, "fingerprint"):
                self.check(other, self.renderer)

    def test_require_project_and_timing_digests(self):
        with patch.object(qa, "project_source", return_value=self.source):
            self.assertEqual(self.check(self.tracks, self.renderer), self.tracks)
            cycles = dict(backend="cycles", **self.hashes)
            self.assertEqual(self.check(self.tracks, cycles), self.tracks)
            for key in (*self.hashes, "take", "schema", "fps"):
                missing = self.tracks.copy()
                del missing[key]
                for altered in (missing, {**self.tracks, key: "x" * 64}, {**self.tracks, key: "0" * 64}):
                    with self.subTest(key=key), self.assertRaises(ValueError):
                        self.check(altered, self.renderer)
            for value in (None, 1, "short", "x" * 64, "0" * 64):
                with self.subTest(fingerprint=value), self.assertRaisesRegex(ValueError, "fingerprint"):
                    self.check(self.tracks, dict(backend="software", fingerprint=value))
            with self.assertRaisesRegex(ValueError, "fingerprint"):
                self.check(self.tracks, dict(backend="software"))
        for key in self.source:
            partial = self.source.copy()
            del partial[key]
            with self.subTest(key=key), patch.object(qa, "project_source", return_value=partial):
                with self.assertRaisesRegex(ValueError, key):
                    self.check(self.tracks, self.renderer)
        with self.assertRaisesRegex(ValueError, "requires --tracks"):
            qa.audit(self.root, self.root / "review", project=self.root)

    def test_incomplete_tracks_stop_before_loading_the_project(self):
        with patch.object(qa, "project_source", side_effect=AssertionError):
            for key in ("frames", "fullBlinkFrames", "fullSealFrames"):
                tracks = self.tracks.copy()
                del tracks[key]
                with self.subTest(key=key), self.assertRaises(ValueError):
                    self.check(tracks, self.renderer)

    def test_legacy_native_tracks_and_cycles_requirements(self):
        tracks = timing_data(**self.hashes)
        self.file.write_text(json.dumps(tracks))
        # No SDK or hosted preview is needed for an archive-only review.
        with patch.object(qa, "project_source", side_effect=AssertionError):
            self.assertEqual(qa.motion(self.file, dict(backend="software"), self.pcm), tracks)
            cycles = dict(backend="cycles", **self.hashes)
            self.assertEqual(qa.motion(self.file, cycles, self.pcm), tracks)
            for key in self.hashes:
                altered = cycles.copy()
                del altered[key]
                with self.subTest(key=key), self.assertRaisesRegex(ValueError, key):
                    qa.motion(self.file, altered, self.pcm)


class Measurements(unittest.TestCase):
    def test_no_false_pulse_on_an_ordinary_moving_edge(self):
        y = np.zeros((24, 30), dtype=np.int16)
        y[:, 9:19] = 145
        result = qa._transient(np.roll(y, -1, axis=1), y, np.roll(y, 1, axis=1))
        self.assertEqual(result["pixels"], 0)
        self.assertEqual(qa._transient(y, y + 30, y + 60)["pixels"], 0)

    def test_returning_patch_across_tile_boundary(self):
        a = np.zeros((36, 36), dtype=np.int16)
        b = a.copy()
        b[9:15, 10:14] = 100
        found = qa._transient(a, b, a)
        self.assertEqual((found["pixels"], found["peak"], found["cluster"]), (24, 100, 24))
        x0, y0, x1, y1 = found["box"]
        self.assertTrue(x0 <= 10 and y0 <= 9 and x1 >= 14 and y1 >= 15)

    def test_hold_and_sample_duplicates_are_separate(self):
        pixels = np.full((120, 24 * 24 * 3 // 2), 95, np.uint8)
        packets = [{"sha256": str(i)} for i in range(120)]
        packets[7] = packets[5]
        rows = qa.analyze(pixels.tobytes(), 24, 24, packets)
        self.assertEqual(rows[7]["sameInputAs"], 5)
        self.assertNotIn("repeated-input", rows[6]["flags"])
        self.assertIn("identical-decoded-sample", rows[6]["flags"])
        self.assertIn("narrow-range", rows[6]["flags"])
        self.assertNotIn("reversal", rows[0])
        self.assertNotIn("reversal", rows[-1])
        self.assertNotIn("features", rows[60])

    def test_audio_lead_and_stream_offset(self):
        rng = np.random.default_rng(10)
        left = rng.integers(-2000, 2000, qa.SAMPLES, dtype="<i2")
        master = np.column_stack((left, left))
        early = np.roll(master, -1205, axis=0)
        result = qa.audio_lag(master.tobytes(), early.tobytes(), 5)
        self.assertEqual(result["lagSamples"], -1205)
        self.assertEqual(result["totalDelayMs"], -25)

    def test_silence_and_repeated_tone_are_ambiguous(self):
        for wave in (np.zeros(qa.SAMPLES), 4000 * np.sin(np.arange(qa.SAMPLES) * np.pi / 50)):
            pcm = np.column_stack((wave, wave)).astype("<i2").tobytes()
            self.assertIsNone(qa.audio_lag(pcm, pcm, 0)["lagSamples"])


@unittest.skipUnless(os.environ.get("RIFFGLASS_MEDIA_TEST") == "1", "Needs FFmpeg and ffprobe")
class GeneratedMovie(unittest.TestCase):
    def test_native_project_binding_without_hosted_files(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            fixture(root, native=True)
            project, timing = root / "local project", root / "timing.json"
            archive = qa.audit(root, root / "archive", timing)
            self.assertEqual(archive["timingMatch"], "audio only")
            bound = qa.audit(root, root / "bound", timing, project)
            self.assertEqual(bound["timingMatch"], "audio and project hashes")
            self.assertEqual(archive["movieSha256"], bound["movieSha256"])
            main = project / "main.rg"
            changed = main.read_bytes().replace(b'"One"', b'"Two"')
            main.write_bytes(changed)
            tracks = json.loads(timing.read_bytes())
            tracks["mainSha256"] = _hash(changed)
            tracks["take"] = _hash((project / "performance.json").read_bytes() + changed + b"guides")
            timing.write_text(json.dumps(tracks))
            with self.assertRaisesRegex(ValueError, "fingerprint"):
                qa.audit(root, root / "wrong-picture", timing, project)
            self.assertFalse((root / "wrong-picture").exists())

    def test_delivery(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            fixture(root)
            out = root / "review"
            timing = root / "timing.json"
            result = qa.audit(root, out, timing)
            self.assertEqual(result["timingMatch"], "audio and project hashes")
            verify_result(self, result)
            self.assertTrue((out / "review.jpg").read_bytes().startswith(b"\xff\xd8"))
            self.assertEqual(
                json.loads((out / "audit.json").read_bytes())["movieSha256"], result["movieSha256"]
            )
            with self.assertRaisesRegex(ValueError, "new output"):
                qa.audit(root, out)
            tracks = json.loads(timing.read_bytes())
            tracks["stereoPcm16"] = "0" * 64
            timing.write_text(json.dumps(tracks))
            with self.assertRaisesRegex(ValueError, "Different shot"):
                qa.audit(root, root / "mismatch", timing)
            with (root / "build/cycles.mp4").open("ab") as f:
                f.write(b"x")
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                qa.archive(root)


def verify_result(case, result):
    frames = result["frames"]
    case.assertLessEqual(abs(result["audio"]["lagSamples"] - 1920), 2)
    case.assertEqual(frames[15]["sameInputAs"], 14)
    case.assertNotIn("leftEye-little-response", frames[40]["flags"])
    case.assertIn("rightEye-little-response", frames[40]["flags"])
    case.assertIn("mouth-little-response", frames[62]["flags"])
    case.assertIn("local-reversal", frames[82]["flags"])
    case.assertIn("widespread-reversal", frames[103]["flags"])
    case.assertIn("bright-limit", frames[103]["flags"])
    case.assertEqual(result["review"][0][1], 82)


if __name__ == "__main__":
    unittest.main()
