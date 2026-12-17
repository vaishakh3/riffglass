"""Exercise token alignment, PCM timing and lip cues with Debian libflite1."""
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

from cues import cues, metrics, thought_glance
from speech import LEAD, LINE, RATE, SAMPLES, generate, synthesize


class SpeechTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.out = Path(work.name) / "speech"

    def read(self):
        speech = json.loads((self.out / "speech.json").read_text("utf-8"))
        path = self.out / "speech.wav"
        self.assertEqual(speech["sha256"], hashlib.sha256(path.read_bytes()).hexdigest())
        with wave.open(str(path), "rb") as wav:
            self.assertEqual((wav.getnchannels(), wav.getsampwidth(), wav.getframerate(),
                              wav.getnframes()), (1, 2, RATE, SAMPLES))
            pcm = wav.readframes(SAMPLES)
        tail = speech["procedure"]["tailSamples"]
        self.assertGreaterEqual(tail, 31200)
        self.assertEqual(pcm[:2*LEAD], bytes(2*LEAD))
        self.assertEqual(pcm[-2*tail:], bytes(2*tail))
        self.assertTrue(any(pcm))
        last = 0
        for phone in speech["phones"]:
            self.assertEqual(phone["startSample"], last)
            self.assertGreater(phone["endSample"], last)
            self.assertEqual(phone["phone"] == "pau", phone["word"] is None)
            last = phone["endSample"]
        self.assertEqual(last, SAMPLES)
        self.assertEqual(speech["words"][0]["startSample"], LEAD)
        for i, word in enumerate(speech["words"]):
            phones = [p for p in speech["phones"] if p["word"] == i]
            self.assertTrue(phones)
            self.assertEqual(word["startSample"], phones[0]["startSample"])
            self.assertEqual(word["endSample"], phones[-1]["endSample"])
        return speech

    def test_original(self):
        generate(self.out)
        speech = self.read()
        self.assertEqual(speech["line"], LINE)
        self.assertEqual(speech["voice"], "slt")
        self.assertEqual(speech["procedure"]["library"], "libflite_cmu_us_slt.so.1")
        self.assertEqual(metrics(speech, cues(speech))["frames"], 120)
        with self.assertRaises(FileExistsError):
            generate(self.out, "Try again.")

    def test_rms_readings(self):
        for label, text, contacts in (("a", "Maybe Bob prefers blue.", 6), ("b", "We were really early.", 0)):
            with self.subTest(text=text):
                self.out = self.out.parent / label
                generate(self.out, text, voice="rms")
                data = self.read()
                self.assertEqual((data["line"], data["voice"]), (text, "rms"))
                self.assertEqual(data["procedure"]["library"], "libflite_cmu_us_rms.so.1")
                with wave.open(str(self.out / "speech.wav"), "rb") as wav:
                    pcm = wav.readframes(SAMPLES)
                tracks = cues(data, pcm=pcm, conversational=True, glance=thought_glance(data),
                              independent_cheeks=True, jaw_inertia=True, short_vowels=True)
                report = metrics(data, tracks)
                self.assertEqual((report["fps"], report["frames"]), (24, 120))
                self.assertEqual(report["bilabialPhones"], contacts)
                self.assertEqual(bool(report["closedLipFrames"]), bool(contacts))

    def test_rms_cli_pace(self):
        script = Path(__file__).with_name("speech.py")
        subprocess.run([sys.executable, str(script), str(self.out), "--line", "I'm Mira.",
                        "--voice", "rms", "--duration-percent", "115"], check=True)
        slow = self.read()
        self.assertEqual(slow["voice"], "rms")
        self.assertEqual(slow["procedure"]["durationPercent"], 115)
        self.out = self.out.parent / "normal"
        generate(self.out, slow["line"], voice="rms")
        normal = self.read()
        self.assertGreater(slow["words"][-1]["endSample"], normal["words"][-1]["endSample"])
        self.assertEqual([p["phone"] for p in slow["phones"]], [p["phone"] for p in normal["phones"]])

    def test_voice_is_not_a_library_path(self):
        with patch("speech.c.CDLL") as load:
            for voice in ("", "RMS", None, "rms.so.1", "../slt", "/tmp/voice.so", "rms\0", ["rms"]):
                for operation in (generate, synthesize):
                    with self.subTest(voice=voice), self.assertRaisesRegex(ValueError, "stock Flite voice"):
                        operation(self.out, voice=voice)
            load.assert_not_called()
        self.assertFalse(self.out.exists())

    def test_missing_voice_does_not_fall_back(self):
        with patch("speech.c.CDLL", side_effect=[object(), OSError("missing")]):
            with self.assertRaisesRegex(RuntimeError, "RMS"):
                generate(self.out, voice="rms")
        self.assertFalse(self.out.exists())

    def test_another_take(self):
        text = "Be honest. Would you keep this take, or try one more?"
        generate(self.out, text)
        speech = self.read()
        self.assertEqual(speech["line"], text)
        report = metrics(speech, cues(speech))
        self.assertEqual(report["bilabialPhones"], 3)
        self.assertEqual(len(report["fullBlinkFrames"]), 2)
        self.assertTrue(report["closedLipFrames"])

    def test_repeats_and_split_contractions(self):
        text = "It’s really really good. I'm Mira."
        generate(self.out, text)
        speech = self.read()
        self.assertEqual(speech["line"], text)
        self.assertEqual([w["word"] for w in speech["words"]],
                         ["It’s", "really", "really", "good", "I'm", "Mira"])
        self.assertEqual([p["phone"] for p in speech["phones"] if p["word"] == 0],
                         ["ih", "t", "s"])
        metrics(speech, cues(speech))

    def test_invalid_and_overlong(self):
        for text in ("", "Oops\nHi", "Hi\x00Mira", "123", "x"*121, "aa " * 24 + "aa",
                     "Please read the entire long sentence and continue reading until the minute is over."):
            with self.subTest(text=text), self.assertRaises(ValueError):
                generate(self.out, text)
            self.assertFalse(self.out.exists())


if __name__ == "__main__":
    unittest.main()
