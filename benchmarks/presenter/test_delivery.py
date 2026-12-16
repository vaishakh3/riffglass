"""Offline tests for the two presenter lines. Run from benchmarks/presenter."""

from array import array
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import wave

from cues import cues, metrics, sample
import delivery
import speech

INES_LINE = "Be honest. Would you keep this take, or try one more?"


def read(path):
    with wave.open(str(path / "speech.wav"), "rb") as source:
        assert source.getparams()[:4] == (1, 2, speech.RATE, speech.SAMPLES)
        pcm = source.readframes(speech.SAMPLES)
    data = json.loads((path / "speech.json").read_text("utf-8"))
    return data, pcm


def grid(data):
    """Equivalent seconds on a complete 0–5 s Praat grid."""
    lines = [
        'File type = "ooTextFile"',
        'Object class = "TextGrid"',
        "xmin = 0",
        "xmax = 5",
        "tiers? <exists>",
        "size = 2",
        "item []:",
    ]
    for n, key in enumerate(("word", "phone"), 1):
        rows, last = [], 0
        for p in data[key + "s"]:
            if p["start"] > last:
                rows.append((last, p["start"], ""))
            rows.append((p["start"], p["end"], p[key]))
            last = p["end"]
        if last < 5:
            rows.append((last, 5, ""))
        lines.extend(
            [
                f"item [{n}]:",
                'class = "IntervalTier"',
                f'name = "{key}s"',
                "xmin = 0",
                "xmax = 5",
                f"intervals: size = {len(rows)}",
            ]
        )
        for i, (a, b, name) in enumerate(rows, 1):
            lines.extend([f"intervals [{i}]:", f"xmin = {a}", f"xmax = {b}", f'text = "{name}"'])
    return "\n".join(lines)


class DeliveryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = tempfile.TemporaryDirectory()
        cls.addClassCleanup(root.cleanup)
        cls.base = Path(root.name)
        delivery.generate(cls.base / "raw", INES_LINE)
        for focus in ("you", "keep"):
            delivery.generate(cls.base / focus, INES_LINE, emphasis=focus, pause_after="take=120")

    def check(self, name):
        path = self.base / name
        data, pcm = read(path)
        self.assertEqual(sha256((path / "speech.wav").read_bytes()).hexdigest(), data["sha256"])
        self.assertEqual(len(pcm), 480000)
        self.assertEqual(data["words"][0]["startSample"], speech.LEAD)
        self.assertFalse(any(pcm[: 2 * speech.LEAD]))
        tail = data["procedure"]["tailSamples"]
        self.assertGreaterEqual(tail, 31200)
        self.assertFalse(any(pcm[-2 * tail :]))
        last = 0
        for p in data["phones"]:
            self.assertEqual(last, p["startSample"])
            self.assertGreater(p["endSample"], last)
            last = p["endSample"]
            self.assertEqual(p["start"], p["startSample"] / 48000)
            self.assertEqual(p["end"], last / 48000)
            self.assertEqual(p["phone"] == "pau", p["word"] is None)
        self.assertEqual(last, 240000)
        for i, word in enumerate(data["words"]):
            phones = [p for p in data["phones"] if p["word"] == i]
            self.assertEqual(word["startSample"], phones[0]["startSample"])
            self.assertEqual(word["endSample"], phones[-1]["endSample"])
        tracks = cues(data, pcm=pcm)
        report = metrics(data, tracks)
        self.assertEqual(report["frames"], 120)
        return data, pcm, tracks, report

    def test_duration_is_predicted_before_alignment_and_emphasis(self):
        line = "Maybe Bob prefers blue."

        def make(name, **kw):
            path = self.base / ("duration-" + name)
            delivery.generate(path, line, **kw)
            return read(path)

        stock, pcm = make("base")
        self.assertEqual(make("default", duration_percent=100), (stock, pcm))
        slow, slow_pcm = make("long", duration_percent=135)
        self.assertEqual(make("repeat", duration_percent=135), (slow, slow_pcm))
        fast, _ = make("short", duration_percent=85)
        self.assertLess(fast["words"][-1]["endSample"], stock["words"][-1]["endSample"])
        self.assertGreater(slow["words"][-1]["endSample"], stock["words"][-1]["endSample"])
        self.assertNotEqual(slow["procedure"]["nativePcmSha256"], stock["procedure"]["nativePcmSha256"])
        self.assertEqual(slow["procedure"]["durationPercent"], 135)
        self.assertEqual(make("longest", duration_percent=145)[0]["procedure"]["durationPercent"], 145)
        self.assertEqual(slow["words"][0]["startSample"], speech.LEAD)
        self.assertEqual(slow["phones"][-1]["endSample"], speech.SAMPLES)
        edited, sound = make("accent", duration_percent=135, emphasis="blue")
        self.assertEqual(edited["phones"], slow["phones"])
        self.assertEqual(edited["words"], slow["words"])
        self.assertNotEqual(sound, slow_pcm)
        self.assertEqual(edited["procedure"]["delivery"]["sourceSha256"], slow["sha256"])
        self.assertEqual(metrics(edited, cues(edited, pcm=sound))["bilabialPhones"], 6)
        for bad in (0, 84, 146, 100.0, False, "110"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                make("bad", duration_percent=bad)
        with self.assertRaisesRegex(ValueError, "Shorten"):
            delivery.generate(self.base / "long-take", INES_LINE, duration_percent=145)
        self.assertFalse((self.base / "long-take").exists())

    def test_stock_bytes_and_mira_after_pause(self):
        raw = self.base / "original"
        subprocess.run([sys.executable, speech.__file__, raw], check=True)
        out = self.base / "stock"
        delivery.generate(out)
        for name in ("speech.wav", "speech.json"):
            self.assertEqual((raw / name).read_bytes(), (out / name).read_bytes())
        delivery.generate(self.base / "smile", emphasis="smile", pause_after="Mira=100")
        data, pcm, _, report = self.check("smile")
        self.assertEqual(data["line"], speech.LINE)
        self.assertEqual(report["bilabialPhones"], 4)
        focus = data["procedure"]["delivery"]["emphasis"]
        self.assertTrue(
            data["words"][5]["startSample"]
            <= focus["startSample"]
            < focus["endSample"]
            <= data["words"][5]["endSample"]
        )
        self.assertEqual(data["words"][5]["startSample"], read(raw)[0]["words"][5]["startSample"] + 4800)

    def test_change_accent_without_slipping_phonemes(self):
        raw, pcm = read(self.base / "raw")
        you, keep = self.check("you"), self.check("keep")
        for data, sound, tracks, report in (you, keep):
            spec = data["procedure"]["delivery"]
            self.assertEqual(spec["sourceSha256"], raw["sha256"])
            gap, accent = spec["pause"], spec["emphasis"]
            self.assertEqual(gap["addedSamples"], 5760)
            self.assertEqual(gap["originalGapSamples"] + 5760, gap["finalGapSamples"])
            self.assertEqual(
                data["words"][7]["startSample"] - data["words"][6]["endSample"], gap["finalGapSamples"]
            )
            self.assertEqual(data["procedure"]["tailSamples"], raw["procedure"]["tailSamples"] - 5760)
            a, b = 2 * accent["startSample"], 2 * accent["endSample"]
            c, d, f = 2 * gap["startSample"], 11520, 2 * gap["fadeSamples"]
            self.assertEqual(sound[: a + 2], pcm[: a + 2])
            self.assertEqual(sound[b - 2 : c - f], pcm[b - 2 : c - f])
            self.assertEqual(sound[c - 2 : c + d + 2], bytes(d + 4))
            self.assertEqual(sound[c + d + f :], pcm[c + f : -d])
            self.assertNotEqual(sound[a:b], pcm[a:b])
            self.assertEqual(report["bilabialPhones"], 3)
            for p, q in zip(data["phones"], raw["phones"], strict=True):
                self.assertEqual((p["phone"], p["word"]), (q["phone"], q["word"]))
                for key in ("startSample", "endSample"):
                    self.assertEqual(p[key], q[key] + (5760 if c // 2 < q[key] < 240000 else 0))
        self.assertEqual(you[0]["phones"], keep[0]["phones"])
        self.assertEqual(you[3]["closedLipFrames"], keep[3]["closedLipFrames"])
        self.assertEqual(you[3]["fullBlinkFrames"], keep[3]["fullBlinkFrames"])
        self.assertGreater(sample(you[2]["brow"], 1.35), sample(keep[2]["brow"], 1.35))
        self.assertGreater(sample(keep[2]["brow"], 1.52), sample(you[2]["brow"], 1.52))

    def test_repeat_positions_and_cli(self):
        self.assertEqual(delivery._plan("You, you, you.", "2", "1=400"), (1, (0, 19200)))
        self.assertEqual(delivery._plan("I’m here.", "I'm", None), (0, None))
        path = self.base / "repeat"
        cmd = [
            sys.executable,
            delivery.__file__,
            path,
            "--line",
            INES_LINE,
            "--emphasis",
            "4",
            "--pause-after",
            "7=120",
        ]
        subprocess.run(cmd, check=True)
        self.assertEqual(read(path), read(self.base / "you"))
        with self.assertRaises(FileExistsError):
            delivery.generate(path)
        for args in (["--emphasis", "you"], ["--line", INES_LINE], ["--pause-after", "2=100"]):
            bad = self.base / "duplicate"
            result = subprocess.run(cmd[:2] + [bad] + cmd[3:] + args, capture_output=True)
            self.assertEqual(result.returncode, 2)
            self.assertFalse(bad.exists())

    def test_reject_ambiguous_unsafe_and_overlong_inputs(self):
        for word, gap in [
            ("you", None),
            ("0", None),
            ("4", None),
            (False, None),
            ("", None),
            (None, "you=30"),
            (None, "1=0"),
            (None, "1=401"),
            (None, "1=NaN"),
            (None, "1=0.5"),
            (None, "2=100"),
            (None, "3=50"),
            (None, True),
        ]:
            with self.subTest(word=word, gap=gap), self.assertRaises(ValueError):
                delivery.generate(self.base / "bad", "You, you too.", emphasis=word, pause_after=gap)
        with self.assertRaisesRegex(ValueError, "Shorten the line"):
            delivery.generate(
                self.base / "bad", INES_LINE + " Be honest. Would you keep this take?", emphasis="2"
            )
        self.assertFalse((self.base / "bad").exists())

    def test_refuse_clipping_cutting_voice_and_consuming_tail(self):
        data, _ = read(self.base / "raw")
        loud = array("h", [32000]) * 240000
        with self.assertRaisesRegex(ValueError, "headroom"):
            delivery._emphasize(loud, data, 3)
        loud[-5760:] = array("h", [0]) * 5760
        with self.assertRaisesRegex(ValueError, "quiet"):
            delivery._pause(loud, data, 6, 5760)
        tight = deepcopy(data)
        tight["procedure"]["tailSamples"] = 31200 + 5759
        quiet = array("h", [0]) * 240000
        with self.assertRaisesRegex(ValueError, "tail"):
            delivery._pause(quiet, tight, 6, 5760)
        with self.assertRaisesRegex(ValueError, "usable pause"):
            delivery._pause(quiet, data, 3, 5760)

    def test_accepted_limits_and_headroom(self):
        data, _ = read(self.base / "raw")
        for ms in (1, 400):
            take = deepcopy(data)
            _, plan = delivery._plan(INES_LINE, None, f"take={ms}")
            gap = delivery._pause(array("h", [0]) * 240000, take, *plan)
            self.assertEqual(gap["finalGapSamples"] - gap["originalGapSamples"], ms * 48)
            self.assertEqual(take["words"][7]["startSample"], data["words"][7]["startSample"] + ms * 48)
        sound = array("h", [-23000]) * 240000
        accent = delivery._emphasize(sound, data, 3)
        self.assertLess(accent["peakGain"], 10 ** (4.5 / 20))
        self.assertEqual(min(sound), -30000)

    def test_reimport_exact_json_and_textgrid(self):
        from narration import prepare

        src = self.base / "keep"
        data, samples = read(src)
        text = self.base / "take.TextGrid"
        text.write_text(grid(data), encoding="utf-8")
        for source in (src / "speech.json", text):
            target = self.base / source.suffix
            prepared = prepare(src / "speech.wav", source, target, line=INES_LINE)
            self.assertEqual(read(target)[1], samples)
            for key in ("phones", "words", "sha256", "line"):
                self.assertEqual(prepared[key], data[key])


if __name__ == "__main__":
    unittest.main()
