"""Run with python3 -m unittest test_expression_track, without models or downloads."""

import copy
import json
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from cues import cues, metrics, sample
from direct import direct
from expression_track import parse_track, read_track
import expression_adapter as facial
from expression_adapter import adapt_track


def payload(values, *, names=("jawOpen",), times=None, fps=30):
    frames = [{"weights": row} for row in values]
    if times is not None:
        for row, t in zip(frames, times):
            row["time"] = t
    obj = {"names": list(names), "frames": frames}
    if fps is not None:
        obj["metadata"] = {"fps": fps}
    return json.dumps(obj).encode()


class SourceTests(unittest.TestCase):
    def test_seconds_precede_nominal_rate_and_preserve_unknown_channels(self):
        names = ("mouthSmileLeft", "mouthSmileRight", "unmapped")
        raw = payload([[0, 1, -1], [1, 0, 1.2], [0, 0, 2]], times=(1, 1.25, 3), names=names)
        track = parse_track(raw)
        self.assertEqual(track.times, (1, 1.25, 3))
        self.assertEqual(track.names, names)
        self.assertEqual(track.fps, 30)
        self.assertEqual(track.at(1.0625, offset=-0.125)["mouthSmileLeft"], 0.75)
        self.assertEqual(track.at(1.0625)["mouthSmileRight"], 0.75)
        self.assertEqual(track.at(99)["unmapped"], 2)
        order = [3, 0, 1.1, 1.75, 1.25, 0, 3]
        baseline = {t: track.at(t) for t in sorted(set(order))}
        self.assertEqual([track.at(t) for t in order], [baseline[t] for t in order])
        retimed = parse_track(payload([[0, 1, -1], [1, 0, 1.2], [0, 0, 2]], times=(1, 1.5, 3), names=names))
        self.assertNotEqual(track.provenance["timesSha256"], retimed.provenance["timesSha256"])
        self.assertEqual(track.at(1.25, offset=0.25)["unmapped"], -1)
        self.assertEqual(track.raw, raw)
        self.assertEqual(track.provenance["sourceSha256"], sha256(raw).hexdigest())

    def test_local_file_and_provenance_conflicts(self):
        obj = json.loads(payload([[0.1], [0.9]]))
        obj["metadata"].update(
            frame_count=2, blendshape_names=["jawOpen"], sourceModel="test@7", audioSha256="1" * 64
        )
        with TemporaryDirectory() as temp:
            path = Path(temp) / "motion.json"
            path.write_bytes(json.dumps(obj).encode())
            track = read_track(path)
            self.assertEqual(track.source_model, "test@7")
            self.assertEqual(track.audio_sha256, "1" * 64)
            self.assertEqual(track.raw, path.read_bytes())
            for claim in ({"source_model": "other"}, {"audio_sha256": "2" * 64}):
                with self.assertRaises(ValueError):
                    read_track(path, **claim)
            path.write_bytes(b" " * (2 * 1024 * 1024 + 1))
            with self.assertRaisesRegex(ValueError, "2 MiB"):
                read_track(path)
        for field in ({"frame_count": 3}, {"blendshape_names": ["other"]}):
            clone = copy.deepcopy(obj)
            clone["metadata"].update(field)
            with self.assertRaises(ValueError):
                parse_track(json.dumps(clone).encode())

    def test_invalid_clocks_and_fragile_metadata_are_rejected(self):
        template = json.loads(payload([[0.2], [0.5]]))
        for place, key, value in (
            ("root", "times", [0, 0.1]),
            ("row", "timestamp", 0),
            ("row", "timeMs", 0),
            ("root", "timestamps", [0, 1]),
            ("metadata", "timestampsMs", [0, 1]),
            ("metadata", "fps", False),
            ("metadata", "sourceModel", "x" * 129),
        ):
            obj = copy.deepcopy(template)
            destination = {"root": obj, "row": obj["frames"][0], "metadata": obj["metadata"]}[place]
            destination[key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                parse_track(json.dumps(obj).encode())
        values = [0] * 257
        with self.assertRaisesRegex(ValueError, "Excessive"):
            parse_track(payload([values], names=[str(i) for i in range(257)]))
        with self.assertRaisesRegex(ValueError, "finite"):
            parse_track(payload([[10**400]]))

    def test_nonuniform_times_need_no_fps(self):
        track = parse_track(payload([[0], [1], [0]], times=[0, 0.5, 0.75], fps=None))
        self.assertIsNone(track.fps)
        self.assertAlmostEqual(track.at(0.6875)["jawOpen"], 0.25)

    def test_frame_starts_holds_and_repeatability(self):
        track = parse_track(payload([[i / 30] for i in range(31)], fps=None), fps=30)
        frames = list(track.frames(60))
        self.assertEqual(frames, list(track.frames(60)))
        self.assertAlmostEqual(frames[1]["jawOpen"], 1.25 / 30)
        self.assertEqual(frames[12]["jawOpen"], 0.5)
        self.assertEqual(frames[59]["jawOpen"], 1)
        frames[0]["jawOpen"] = -4
        self.assertEqual(track.at(0)["jawOpen"], 0)
        self.assertEqual(track.at(1)["jawOpen"], 1)

    def test_contact_pins_only_named_values_and_shifts_with_audio(self):
        track = parse_track(
            payload([[0.8, 0, 0.1], [0, 1, 0.4], [0.8, 0, 0.8]], names=("jawOpen", "mouthClose", "left"))
        )
        pin = (1 / 30, ["mouthClose", "jawOpen"])
        raw = list(track.frames(3))
        held = list(track.frames(3, contacts=[pin]))
        self.assertLess(raw[1]["mouthClose"], 1)
        self.assertEqual(held[1]["mouthClose"], 1)
        self.assertEqual(held[1]["jawOpen"], 0)
        self.assertEqual(held[1]["left"], raw[1]["left"])
        shifted = list(track.frames(3, offset=1 / 24, contacts=[pin]))
        self.assertEqual(shifted[2]["mouthClose"], 1)
        self.assertEqual(list(track.frames(1, contacts=[pin]))[0]["jawOpen"], 0)
        self.assertEqual(
            list(track.frames(3, contacts=[pin], offset=-1 / 20)), list(track.frames(3, offset=-1 / 20))
        )
        for bad in [[pin, (0.04, ["mouthClose"])], [(5, ["jawOpen"])], [(0, ["other"])]]:
            with self.assertRaises(ValueError):
                list(track.frames(3, contacts=bad))

    def test_invalid_input_never_silently_resamples(self):
        invalid = [
            b'{"names":["v"],"names":["v"],"frames":[{"time":0,"weights":[0]}]}',
            payload([[0, 1]], names=("a", "a")),
            payload([[]]),
            payload([[None]]),
            payload([[True]]),
            payload([[float("nan")]]),
            payload([[0]], fps=0),
            payload([[1]], fps=None),
            payload([[1]], names=("",)),
            payload([[1]], fps="30"),
            payload([[1], [2]], times=[1]),
            payload([[1], [2]], times=[1, 0]),
            payload([[1], [2]], times=[1, 1]),
            payload([[1]], times=[False]),
            payload([[1]], names=(None,)),
            payload([]),
            b"{}",
            b"[]",
        ]
        for raw in invalid:
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                parse_track(raw)
        for claim in ({"fps": 24}, {"audio_sha256": "wrong"}, {"source_model": ""}):
            with self.assertRaises(ValueError):
                parse_track(payload([[0]]), **claim)
        track = parse_track(payload([[0.5]]))
        self.assertEqual(track.at(-1), track.at(999))
        for bad in (None, float("nan"), float("inf"), "1", True):
            with self.assertRaises(ValueError):
                track.at(bad)


def alignment(phones):
    return dict(
        sampleRate=48000,
        samples=240000,
        sha256="a" * 64,
        words=[dict(word="map")],
        phones=[
            dict(phone=name, word=0, startSample=start * 48, endSample=end * 48)
            for name, start, end in phones
        ],
    )


class NativeTests(unittest.TestCase):
    def setUp(self):
        self.speech = alignment([("m", 475, 478), ("aa", 480, 880), ("p", 892, 898)])
        self.base = cues(self.speech, independent_cheeks=True)
        self.calibration = {
            "open": (["jawOpen"], 0.10, 0.5, 0.72),
            "smile": (["mouthSmileLeft", "mouthSmileRight"], 0.1, 0.9, 0.45),
        }
        self.source = parse_track(
            payload(
                [[1, 0.6, 0.4, 1]], names=("jawOpen", "mouthSmileLeft", "mouthSmileRight", "eyeBlinkLeft")
            ),
            source_model="fixture@1",
            audio_sha256=self.speech["sha256"],
        )

    def test_adapter_is_opt_in_and_preserves_native_phone_and_blink_timing(self):
        before = copy.deepcopy(self.base)
        curves, receipt = adapt_track(
            self.source, self.speech, self.base, rig="mira@1", calibration=self.calibration, mix=1
        )
        self.assertEqual(self.base, before)
        self.assertEqual(set(curves), set(before))
        for key in set(before) - set(self.calibration):
            self.assertEqual(curves[key], before[key])
        self.assertEqual(metrics(self.speech, curves)["bilabialPhones"], 2)
        self.assertIn("miraOpenKeys", direct(curves))
        for t in (0.475, 0.4765, 0.478, 0.892, 0.895, 0.898):
            self.assertEqual(sample(curves["open"], t), 0)
            self.assertEqual(sample(curves["smile"], t), 0)
        self.assertAlmostEqual(sample(curves["open"], 0), 0.72)
        self.assertAlmostEqual(sample(curves["smile"], 0), 0.225)
        self.assertEqual(receipt["audioSha256"], self.speech["sha256"])
        self.assertEqual(receipt["sourceModel"], "fixture@1")
        self.assertEqual(receipt["rig"], "mira@1")
        self.assertEqual(receipt["mapping"]["smile"]["meanOf"], list(self.source.names[1:3]))
        self.assertEqual(json.loads(json.dumps(receipt)), receipt)

    def test_offset_and_signed_coefficients_saturate_only_in_mapped_control(self):
        source = parse_track(
            payload([[-1], [1.5], [-2]], times=[0, 1, 2]),
            source_model="signed@1",
            audio_sha256=self.speech["sha256"],
        )
        out, _ = adapt_track(
            source,
            self.speech,
            self.base,
            rig="mira@1",
            mix=1,
            calibration={"brow": (["jawOpen"], -1, 1, 0.8)},
            offset=1,
        )
        self.assertEqual(sample(out["brow"], 0), 0)
        self.assertAlmostEqual(sample(out["brow"], 2), 0.8)
        self.assertEqual(sample(out["brow"], 5), 0)
        self.assertEqual(source.at(1)["jawOpen"], 1.5)

    def test_dense_articulation_stays_bounded_and_continuously_closed(self):
        phones = [
            (name, 400 + i * 52, 452 + i * 52)
            for i, name in enumerate(("m", "aa", "ow", "p", "iy", "sh") * 12)
        ]
        speech = alignment(phones)
        track = parse_track(
            payload([[i % 2] for i in range(152)]), source_model="fixture@1", audio_sha256=speech["sha256"]
        )
        curves, receipt = adapt_track(
            track, speech, cues(speech), rig="mira@1", calibration={"open": self.calibration["open"]}
        )
        report = metrics(speech, curves)
        self.assertEqual(report["bilabialPhones"], 24)
        self.assertLessEqual(max(report["keys"].values()), 128)
        self.assertGreaterEqual(receipt["mapping"]["open"]["maxFitError"], 0)
        direct(curves)

    def test_reject_unknown_rig_inputs_and_audio_mismatch(self):
        for bad in (
            {"blink": (["eyeBlinkLeft"], 0, 1, 1)},
            {"wide": (["absent"], 0, 1, 1)},
            {"open": (["jawOpen"], 1, 1, 1)},
            {"open": (["jawOpen"], 0, 1, 2)},
        ):
            with self.assertRaises(ValueError):
                adapt_track(self.source, self.speech, self.base, rig="mira@1", calibration=bad)
        with self.assertRaisesRegex(ValueError, "WAV digest"):
            adapt_track(
                self.source,
                dict(self.speech, sha256="b" * 64),
                self.base,
                rig="mira@1",
                calibration=self.calibration,
            )

    def test_fractional_frame_peak_is_visible_with_whole_millisecond_keys(self):
        source = parse_track(
            payload([[0], [1], [0]], times=[0.0415, 1 / 24, 0.0418]),
            source_model="synthetic@1",
            audio_sha256=self.speech["sha256"],
        )
        curves, receipt = adapt_track(
            source,
            self.speech,
            self.base,
            rig="stock:mira",
            mix=1,
            calibration={"brow": [["jawOpen"], 0, 1, 0.8]},
        )
        self.assertEqual(sample(curves["brow"], 1 / 24), 0.8)
        # The receipt also reports the unavoidable distortion between frame starts.
        self.assertAlmostEqual(receipt["mapping"]["brow"]["maxFitError"], 0.8)
        self.assertEqual(sample(curves["brow"], 2 / 24), 0)
        for t, _ in curves["brow"]:
            self.assertAlmostEqual(t * 1000, round(t * 1000))

    def test_short_vowel_and_contact_shoulders_survive_resampling(self):
        from test_short_vowels import close_pair

        speech = dict(close_pair(), sha256=self.speech["sha256"])
        tracks = cues(speech, short_vowels=True, independent_cheeks=True)
        source = parse_track(
            payload([[1], [0.3], [1]], times=[0, 0.514, 0.899]),
            source_model="synthetic@1",
            audio_sha256=speech["sha256"],
        )
        curves, receipt = adapt_track(
            source,
            speech,
            tracks,
            rig="stock:mira",
            mix=0.35,
            calibration={k: [["jawOpen"], 0, 1, 0.65] for k in ("open", "round", "wide", "smile", "brow")},
        )
        for k in ("seal", "blink", "cheek", "look", "up"):
            self.assertEqual(curves[k], tracks[k])
        for name in receipt["mapping"]:
            for t, _ in curves[name]:
                self.assertAlmostEqual(t * 1000, round(t * 1000))
        off = metrics(speech, tracks)
        on = metrics(speech, curves)
        self.assertEqual(off["closedLipFrames"], on["closedLipFrames"])
        for i in (16, 17):
            self.assertGreater(sample(curves["open"], i / 24), 0)
        for i in range(586, 767):
            if sample(tracks["seal"], i / 1000) == 1:
                for k in ("open", "round", "wide", "smile"):
                    self.assertEqual(sample(curves[k], i / 1000), 0)


class BindingTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.track = self.root / "private-coefficients.json"
        self.mapping = self.root / "private-rig.json"
        self.wav = self.root / "speech.wav"
        self.wav.write_bytes(b"Synthetic input")
        self.audio = sha256(self.wav.read_bytes()).hexdigest()
        raw = json.loads(payload([[0.2], [1], [-1]], times=[0, 0.54, 1.29]))
        raw["metadata"]["private"] = "never-copy"
        self.track.write_text(json.dumps(raw))
        self.spec = dict(
            format=facial.FORMAT,
            rig="stock:ines",
            calibration={"brow": [["jawOpen"], 0, 1, 0.8]},
            sourceModel="synthetic@3",
            audioSha256=self.audio,
            sourceSha256=sha256(self.track.read_bytes()).hexdigest(),
        )
        self.mapping.write_text(json.dumps(self.spec))

    def test_preflight_checks_wav_and_rig_without_synthesis(self):
        import read

        take = dict(performer="ines")
        plan = read.expression_inputs(take, None, self.root, self.track, self.mapping)
        self.assertTrue(plan["audioChecked"])
        self.assertEqual(plan["controls"], ["brow"])
        self.assertNotIn("private", json.dumps(plan))
        self.assertFalse(read.expression_inputs(take, None, None, self.track, self.mapping)["audioChecked"])
        self.assertIsNone(read.expression_inputs(take, None, self.root, None, None))
        with self.assertRaisesRegex(ValueError, "Wrong expression rig"):
            read.expression_inputs(take, "a" * 64, self.root, self.track, self.mapping)
        with self.assertRaisesRegex(ValueError, "together"):
            read.expression_inputs(take, None, self.root, self.track, None)
        self.wav.write_bytes(b"Changed audio")
        with self.assertRaisesRegex(ValueError, "WAV digest"):
            read.expression_inputs(take, None, self.root, self.track, self.mapping)

    def test_cli_check_and_build_use_the_same_private_files(self):
        from contextlib import redirect_stdout
        from io import StringIO
        from unittest import mock
        import read

        args = ["--expressions", str(self.track), "--expression-map", str(self.mapping)]
        script = self.root / "line.rg"
        take = dict(performer="ines", camera="phone", delivery="candid", attitude="warm", handheld=True)
        with mock.patch.object(read, "resolve", return_value=(b"", take)):
            argv = ["read.py", str(script), "--speech", str(self.root), "--check", *args]
            with mock.patch.object(read.sys, "argv", argv), redirect_stdout(StringIO()) as output:
                read.main()
            self.assertTrue(json.loads(output.getvalue())["expressions"]["audioChecked"])
            self.assertNotIn(self.track.name, output.getvalue())
            with mock.patch.object(read.subprocess, "run", side_effect=RuntimeError("built")) as command:
                with self.assertRaisesRegex(RuntimeError, "built"):
                    read.render(
                        script,
                        self.root / "out",
                        supplied=self.root,
                        expressions=self.track,
                        expression_map=self.mapping,
                    )
            self.assertEqual(command.call_args.args[0][-4:], args)
            self.assertFalse((self.root / "out").exists())

    def test_track_digest_guards_map_metadata_and_private_inputs(self):
        for bad in (
            {"mix": True},
            {"mix": 0},
            {"mix": 2},
            {"offsetSeconds": 5},
            {"offsetSeconds": -2},
            {"sourceModel": "/tmp/secret/model"},
            {"sourceModel": "C:\\secret\\model"},
            {"rig": "stock:mira"},
            {"format": "unknown"},
            {"unsupported": 1},
            {"calibration": {"brow": [["jawOpen", "jawOpen"], 0, 1, 0.7]}},
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.mapping.write_text(json.dumps(dict(self.spec, **bad)))
                facial.prepare(self.track, self.mapping, "stock:ines")
        unsigned = self.spec.copy()
        del unsigned["sourceSha256"]
        self.mapping.write_text(json.dumps(unsigned))
        with self.assertRaisesRegex(ValueError, "Pin source"):
            facial.prepare(self.track, self.mapping, "stock:ines")
        self.mapping.write_text(json.dumps(self.spec))
        self.track.write_bytes(self.track.read_bytes() + b" ")
        with self.assertRaisesRegex(ValueError, "Stale expression source"):
            facial.prepare(self.track, self.mapping, "stock:ines")
        self.mapping.write_bytes(b" " * 65537)
        with self.assertRaisesRegex(ValueError, "regular file"):
            facial.prepare(self.track, self.mapping, "stock:ines")

    def test_stale_expression_receipt_does_not_enter_a_sequence(self):
        from test_sequence import fixture, save
        from sequence import narration

        project = self.root / "take"
        fixture(project, "Hi.", 3)
        src = project / "main.rg"
        meta = json.loads((project / "performance.json").read_bytes())
        speech = json.loads((project / "speech.json").read_bytes())
        alignment = meta["alignmentSha256"] = sha256((project / "speech.json").read_bytes()).hexdigest()
        self.spec["audioSha256"] = meta["audio"]
        self.mapping.write_text(json.dumps(self.spec))
        source, options, map_hash = facial.prepare(
            self.track, self.mapping, "stock:ines", audio=meta["audio"]
        )
        curves, receipt = adapt_track(source, speech, cues(speech, independent_cheeks=True), **options)
        receipt["mapSha256"] = map_hash
        program = direct(curves) + "input voice" + src.read_text().split("input voice")[1]
        program = facial.bind(program, receipt, meta, meta["models"])
        save(project / "performance.json", meta)
        src.write_text(program)
        self.assertTrue(narration(project))
        self.assertNotIn("private", json.dumps(receipt))
        self.assertNotIn("never-copy", json.dumps(receipt))
        self.assertNotIn("weights", json.dumps(receipt))
        self.assertNotIn("synthetic@", program)
        unbound = dict(meta)
        del unbound["expressions"]
        with self.assertRaisesRegex(ValueError, "Missing expression"):
            facial.verify(program, unbound, alignment)
        with self.assertRaisesRegex(ValueError, "Stale expression"):
            facial.verify(program, meta, "1" * 64)
        for field in ("camera", "performer", "audio"):
            with self.assertRaisesRegex(ValueError, "Stale expression"):
                facial.verify(program, dict(meta, **{field: "changed"}), alignment)
        changed = copy.deepcopy(meta)
        changed["models"]["face"]["sha256"] = "f" * 64
        with self.assertRaisesRegex(ValueError, "Stale expression"):
            facial.verify(program, changed, alignment)
        for name in ("Brow", "Seal", "Blink", "Look", "Up"):
            start = "const mira" + name + "Keys = ["
            src.write_text(program.replace(start, start + " "))
            with self.assertRaisesRegex(ValueError, "Stale expression"):
                narration(project)
        src.write_text(program)
        for key in ("mix", "sourceSha256", "mapSha256", "timesSha256", "sourceModel"):
            changed = copy.deepcopy(meta)
            changed["expressions"][key] = "changed"
            save(project / "performance.json", changed)
            with self.assertRaisesRegex(ValueError, "Stale expression"):
                narration(project)


if __name__ == "__main__":
    unittest.main()
