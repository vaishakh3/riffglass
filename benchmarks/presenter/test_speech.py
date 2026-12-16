"""Exercise token alignment, PCM timing and lip cues with Debian libflite1."""
import hashlib
import json
import tempfile
import unittest
import wave
from pathlib import Path

from cues import cues, metrics
from speech import LEAD, LINE, RATE, SAMPLES, generate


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
        self.assertEqual(metrics(speech, cues(speech))["frames"], 120)
        with self.assertRaises(FileExistsError):
            generate(self.out, "Try again.")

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
