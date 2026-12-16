"""Exercise local recording import using synthetic pulses and an optional existing Flite fixture."""

import copy
import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest
import wave

import numpy as np
from scipy.io import wavfile

from build import validate_speech
from cues import cues, metrics
from narration import prepare


LINE = "Hi. No!"
ALIGNMENT = {
    "line": LINE,
    "words": [[0.05, 0.30, "hi"], [0.46, 0.8, "no"]],
    "phones": [
        [0.05, 0.1, "HH"],
        [0.1, 0.30, "AY1"],
        [0.30, 0.46, "sil"],
        [0.46, 0.55, "N"],
        [0.55, 0.8, "OW0"],
    ],
}


def grid():
    s = [
        'File type = "ooTextFile"',
        'Object class = "TextGrid"',
        "",
        "xmin = 0",
        "xmax = 1",
        "tiers? <exists>",
        "size = 2",
        "item []:",
    ]
    for i, key in enumerate(("phones", "words"), 1):
        rows = [[0, 0.05, ""], *ALIGNMENT[key], [0.8, 1, ""]]
        if key == "words":
            rows.insert(2, [0.30, 0.46, ""])
        s.extend(
            [
                f"item [{i}]:",
                'class = "IntervalTier"',
                f'name = "{key}"',
                "xmin = 0",
                "xmax = 1",
                f"intervals: size = {len(rows)}",
            ]
        )
        for j, (a, b, label) in enumerate(rows, 1):
            s.extend([f"intervals [{j}]:", f"xmin = {a}", f"xmax = {b}", f'text = "{label}"'])
    return "\n    ".join(s)


class NarrationTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.wav = self.root / "take.wav"
        self.alignment = self.root / "take.json"
        self.out = self.root / "speech"
        self.alignment.write_text(json.dumps(ALIGNMENT), encoding="utf-8")
        self.record()

    def record(self, rate=48000):
        values = np.zeros(rate, dtype=np.int16)
        for a, b, _ in ALIGNMENT["words"]:
            values[round(a * rate) : round(b * rate)] = 12000
        wavfile.write(self.wav, rate, np.column_stack((values, values // 2)))
        return values

    def check(self, out):
        data = json.loads((out / "speech.json").read_text("utf-8"))
        path = out / "speech.wav"
        validate_speech(path, data)
        self.assertEqual(data["sha256"], hashlib.sha256(path.read_bytes()).hexdigest())
        self.assertEqual(metrics(data, cues(data))["frames"], 120)
        pos = 0
        for p in data["phones"]:
            self.assertEqual(p["startSample"], pos)
            self.assertGreater(p["endSample"], pos)
            self.assertEqual(p["word"] is None, p["phone"] == "pau")
            pos = p["endSample"]
        self.assertEqual(pos, 240000)
        with wave.open(str(path)) as sound:
            samples = np.frombuffer(sound.readframes(240000), dtype="<i2")
        return data, samples

    def test_stereo_downmix_offsets_and_integrity(self):
        prepare(self.wav, self.alignment, self.out, offset=0.125)
        data, pcm = self.check(self.out)
        self.assertEqual(data["line"], LINE)
        self.assertEqual([w["word"] for w in data["words"]], ["Hi", "No"])
        self.assertEqual([p["phone"] for p in data["phones"]], ["pau", "hh", "ay", "pau", "n", "ow", "pau"])
        self.assertEqual(data["words"][0]["startSample"], 8400)
        self.assertTrue(np.all(pcm[8400:20400] == 9000))
        self.assertFalse(pcm[:8400].any())
        self.assertFalse(pcm[44400:].any())
        path = self.out / "speech.wav"
        path.write_bytes(path.read_bytes()[:-2] + b"\x01\x00")
        with self.assertRaisesRegex(ValueError, "checksums"):
            validate_speech(path, data)

    def test_rates_sample_clock_and_padding(self):
        for rate in (8000, 16000, 22050, 24000, 32000, 44100, 48000, 96000):
            with self.subTest(rate=rate):
                self.record(rate)
                out = self.root / str(rate)
                prepare(self.wav, self.alignment, out)
                data, pcm = self.check(out)
                self.assertEqual(data["words"][0]["startSample"], 19200)
                self.assertLessEqual(abs(data["words"][-1]["endSample"] - 55200), 2)
                # A centered interpolator crosses half scale between the last
                # zero and first active input. At 8 kHz these are six samples apart.
                crossing = np.flatnonzero(pcm > 4500)[0]
                self.assertAlmostEqual(float(crossing), 19200 - 24000 / rate, delta=1.5)
                self.assertGreater(int(pcm[19200]), 4500)
                self.assertFalse(pcm[66000:].any())

    def test_float_overload_attenuates_without_flattening(self):
        mono = self.record().astype("f4") / 9000
        mono[3000] *= 0.5
        wavfile.write(self.wav, 48000, mono)
        prepare(self.wav, self.alignment, self.out, offset=0.0)
        data, pcm = self.check(self.out)
        self.assertLess(data["procedure"]["gain"], 1.0)
        self.assertEqual(pcm.max(), 32767)
        self.assertAlmostEqual(int(pcm[3000]), 16384, delta=1)

    def test_long_textgrid_matches_json(self):
        expected = prepare(self.wav, self.alignment, self.out)
        for encoding in ("utf-8", "utf-16"):
            tg = self.root / "take.TextGrid"
            tg.write_text(grid(), encoding)
            actual = prepare(self.wav, tg, self.root / encoding, line=LINE)
            for k in ("line", "words", "phones", "sha256"):
                self.assertEqual(actual[k], expected[k])
        for before, after in (
            ("item [2]", "item [5]"),
            ("IntervalTier", "TextTier"),
            ("xmax = 1", "xmax = 2"),
            ('"words"', '"phones"'),
            ("xmin = 0.05", "xmin = 0.06"),
            ("size = 2", "size = 1"),
        ):
            tg.write_text(grid().replace(before, after, 1), "utf-8")
            with self.assertRaises(ValueError):
                prepare(self.wav, tg, self.root / "invalid")
            self.assertFalse((self.root / "invalid").exists())

    def test_reject_invalid_timelines_before_writing(self):
        for edit in (
            {"line": "Wrong text"},
            {"words": []},
            {"phones": []},
            {"phones": [[0.05, 0.8, "M"]]},
            {"phones": [[0.05, 0.3, "XXX"]]},
            {"phones": [[0.05, 0.3, "AA"], [0.2, 0.8, "M"]]},
            {"words": [[0.05, 0.31, "hi"], [0.46, 0.8, "no"]]},
            {"phones": [[True, 0.3, "M"]]},
            {"phones": [[float("nan"), 0.3, "M"]]},
            {"sampleRate": 44100},
            {"sha256": "bad"},
            {"samples": 1},
            {"phones": [{"start": 0.05, "end": 0.3, "phone": "M", "word": 1}, [0.46, 0.8, "OW"]]},
            {"words": [[0.05, 0.3, "hi"], [0.46, 1.2, "no"]]},
        ):
            self.alignment.write_text(json.dumps({**ALIGNMENT, **edit}), "utf-8")
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                prepare(self.wav, self.alignment, self.out)
            self.assertFalse(self.out.exists())

    def test_stale_samples_or_cancelled_audio(self):
        mono = self.record()
        for data in (
            np.column_stack((mono, -mono)),
            np.roll(mono, 9600),
            np.zeros((240001,), dtype=np.int16),
            np.full(48000, np.nan, dtype="f4"),
            np.stack((mono, mono, mono), axis=1),
        ):
            wavfile.write(self.wav, 48000, data)
            with self.assertRaises(ValueError):
                prepare(self.wav, self.alignment, self.out)
        self.wav.write_bytes(self.wav.read_bytes()[:-2])
        with self.assertRaises(ValueError):
            prepare(self.wav, self.alignment, self.out)
        self.assertFalse(self.out.exists())

    def test_exact_fit_keeps_last_sample(self):
        mono = self.record()
        mono[38400:] = -12000
        wavfile.write(self.wav, 48000, mono)
        alignment = copy.deepcopy(ALIGNMENT)
        alignment["words"][-1][1] = alignment["phones"][-1][1] = 1.0
        self.alignment.write_text(json.dumps(alignment), encoding="utf-8")
        prepare(self.wav, self.alignment, self.out, offset=4.0)
        data, pcm = self.check(self.out)
        self.assertTrue(np.array_equal(pcm[-48000:], mono))
        self.assertEqual(data["phones"][-1]["endSample"], 240000)
        self.assertEqual(data["phones"][-1]["phone"], "ow")

    def test_incomplete_frame_and_malformed_header(self):
        raw = self.wav.read_bytes()
        self.assertEqual(raw[12:16], b"fmt ")
        self.assertEqual(raw[36:40], b"data")
        partial = bytearray(raw[:-2])
        partial[4:8] = (len(partial) - 8).to_bytes(4, "little")
        partial[40:44] = (len(partial) - 44).to_bytes(4, "little")
        for case in (partial, raw[:32] + bytes(2) + raw[34:], raw[:22] + bytes(2) + raw[24:]):
            self.wav.write_bytes(case)
            with self.assertRaises(ValueError):
                prepare(self.wav, self.alignment, self.out)
            self.assertFalse(self.out.exists())

    def test_no_truncation_or_overwrite(self):
        for offset in (-0.01, 4.001, float("inf"), float("nan")):
            with self.assertRaises(ValueError):
                prepare(self.wav, self.alignment, self.out, offset=offset)
        self.out.mkdir()
        with self.assertRaises(FileExistsError):
            prepare(self.wav, self.alignment, self.out)
        link = self.root / "dangling"
        link.symlink_to(self.root / "missing")
        with self.assertRaises(FileExistsError):
            prepare(self.wav, self.alignment, link)
        self.assertFalse((self.root / "missing").exists())

    @unittest.skipUnless(
        os.environ.get("PRESENTER_SPEECH"), "set PRESENTER_SPEECH to a generated Flite pair"
    )
    def test_existing_flite_pair(self):
        folder = Path(os.environ["PRESENTER_SPEECH"])
        original = json.loads((folder / "speech.json").read_text("utf-8"))
        prepare(folder / "speech.wav", folder / "speech.json", self.out)
        actual, _ = self.check(self.out)
        for key in ("line", "sha256", "phones", "words"):
            self.assertEqual(actual[key], original[key])
        self.assertEqual(cues(actual), cues(original))
        stale = copy.deepcopy(original)
        stale["phones"][0]["endSample"] += 1
        self.alignment.write_text(json.dumps(stale), "utf-8")
        with self.assertRaisesRegex(ValueError, "Conflicting"):
            prepare(folder / "speech.wav", self.alignment, self.root / "bad")


if __name__ == "__main__":
    unittest.main()
