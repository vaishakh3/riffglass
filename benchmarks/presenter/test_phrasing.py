"""Deterministic synthetic pulses and noise. No voice, synthesis or assets needed."""

from array import array
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
import wave

import numpy as np

from delivery import _emphasize, _pause
from phrasing import MS, _edit, _wav, phrase
from speech import LEAD, RATE, SAMPLES, timeline


def pitch(pcm, sample):
    """Estimate frequency by interpolating positive zero crossings on a known tone."""
    x = pcm[sample-10*MS:sample+10*MS].astype(float)
    k = np.flatnonzero((x[:-1] <= 0) & (x[1:] > 0))
    t = k - x[k] / (x[k+1] - x[k])
    return 12*np.log2((RATE / np.mean(np.diff(t))) / 200)


def fixture():
    # Repeated words, ambiguous vowels, noisy consonants, two quiet pauses.
    segments, elapsed = [], 0
    for name, word, ms in [
        ("pau", None, 150), ("b", 0, 65), ("iy", 0, 240), ("pau", None, 140),
        ("b", 1, 55), ("iy", 1, 240), ("m", 2, 50), ("iy", 2, 190),
        ("r", 2, 55), ("ax", 2, 190), ("pau", None, 130),
    ]:
        elapsed += ms
        segments.append((name, word, elapsed / 1000))
    line = "Be. Be Mira."
    offset, phones, words = timeline(segments, elapsed*16, line)
    rng = np.random.default_rng(832)
    x = np.zeros(SAMPLES, dtype="<i2")
    for p in phones:
        a, b = p["startSample"], p["endSample"]
        if p["phone"] != "pau":
            x[a:b] = rng.integers(-1300, 1301, b-a)
        if p["phone"] in ("iy", "ax"):
            a += 28*MS
            b -= 22*MS
            t = np.arange(b-a) * (2*np.pi*200 / RATE)
            x[a:b] = np.rint(6500*np.sin(t) + 1300*np.sin(2*t))
    proc = dict(engine="CMU Flite", library="libflite_cmu_us_slt.so.1", nativeRate=16000,
                nativeSamples=elapsed*16, nativePcmSha256=sha256(x[offset:offset+elapsed*MS:3].tobytes()).hexdigest(),
                leadSamples=LEAD, offsetSamples=offset, tailSamples=SAMPLES-offset-elapsed*MS)
    data = dict(line=line, voice="slt", sampleRate=RATE, samples=SAMPLES, procedure=proc,
                words=words, phones=phones, sha256=sha256(_wav(x)).hexdigest())
    return data, x


class TestPhrasing(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.src, self.out = Path(temp.name)/"in", Path(temp.name)/"out"
        self.src.mkdir()
        self.data, self.x = fixture()
        self.write(self.data)

    def write(self, data):
        (self.src/"speech.wav").write_bytes(_wav(self.x))
        (self.src/"speech.json").write_text(json.dumps(data, indent=1), encoding="utf-8")

    def pair(self, folder):
        return tuple((folder/f).read_bytes() for f in ("speech.wav", "speech.json"))

    def test_no_controls_is_byte_identical_and_never_overwrites(self):
        before = self.pair(self.src)
        phrase(self.src, self.out)
        self.assertEqual(self.pair(self.out), before)
        for bad in (self.src, self.out, self.src/"nested"):
            with self.assertRaises(FileExistsError):
                phrase(self.src, bad)
        self.assertEqual(self.pair(self.src), before)

    def test_signed_targets_are_local_and_reproducible(self):
        before = self.pair(self.src)
        controls = ["1=+1.30", "2=-1.50"]
        data = phrase(self.src, self.out, pitches=controls, turns=["Mira.2=+0.8"])
        repeat = self.out.with_name("repeat")
        phrase(self.src, repeat, pitches=controls[::-1], turns=["3.2=+0.8"])
        self.assertEqual(self.pair(repeat), self.pair(self.out))
        self.assertEqual(before, self.pair(self.src))
        audio, raw = self.pair(self.out)
        self.assertEqual(data, json.loads(raw))
        self.assertEqual(data["sha256"], sha256(audio).hexdigest())
        with wave.open(str(self.out/"speech.wav"), "rb") as f:
            self.assertEqual(f.getparams()[:4], (1, 2, RATE, SAMPLES))
            y = np.frombuffer(f.readframes(SAMPLES), "<i2")
        info = data["procedure"].pop("phrasing")
        self.assertEqual(info["alignmentSha256"], sha256(before[1]).hexdigest())
        data["sha256"] = info["sourceSha256"]
        self.assertEqual(data, self.data)
        allowed = np.zeros(SAMPLES, bool)
        self.assertEqual(len(info["targets"]), 3)
        for t, i, extra in zip(info["targets"], (2, 5, 9), (1, -1, 0)):
            p = data["phones"][i]
            a, b, centre = t["startSample"], t["endSample"], t["targetSample"]
            self.assertGreaterEqual(a, p["startSample"]+28*MS)
            self.assertLessEqual(b, p["endSample"]-22*MS)
            allowed[a:b] = True
            self.assertEqual(t["outputPeriods"] - t["inputPeriods"], extra)
            self.assertAlmostEqual(pitch(y, centre), t["semitones"], delta=0.12)
            if not extra:
                self.assertLess(pitch(y, a+b-centre), -0.55)
            self.assertEqual((self.x[a], self.x[b-1]), (y[a], y[b-1]))
            w, z = self.x[a:b].astype(float)**2, y[a:b].astype(float)**2
            self.assertLess(abs(10*np.log10(z.sum()/w.sum())), 0.001)
            self.assertLess(abs((z/z.sum()-w/w.sum()) @ np.arange(len(z))), 0.05)
        self.assertFalse(np.any(self.x[~allowed] != y[~allowed]))
        with self.assertRaises(ValueError):
            phrase(self.out, self.out.with_name("chained"), turns=["1=+0.2"])

    def test_bad_targets_publish_nothing(self):
        for accent in ("Be=+1.3", "Mira=+1.1", "X=+1.1", "1.2=+1.0", "1=2.3",
                       "1=-0", "1=nan", "2=0.10", "Mira.0=+1", 2):
            with self.subTest(accent=accent), self.assertRaises(ValueError):
                phrase(self.src, self.out, pitches=[accent])
        with self.assertRaises(ValueError):
            phrase(self.src, self.out, pitches=["2=1.4"], turns=["2.1=0.4"])
        self.assertFalse(self.out.exists())

    def test_prior_delivery_survives_and_stale_pause_is_rejected(self):
        sound = array("h", self.x.tolist())
        gap = _pause(sound, self.data, 0, 55*MS)
        emphasis = _emphasize(sound, self.data, 1)
        prior = dict(method="smoothstep-v1", sourceSha256=self.data["sha256"],
                     pause=gap, emphasis=emphasis)
        self.x = np.asarray(sound, dtype="<i2")
        self.data["sha256"] = sha256(_wav(self.x)).hexdigest()
        self.data["procedure"]["delivery"] = prior
        self.write(self.data)
        result = phrase(self.src, self.out, turns=["2=+0.6"])
        self.assertEqual(result["procedure"]["delivery"], prior)
        self.assertEqual(result["procedure"]["phrasing"]["sourceSha256"], self.data["sha256"])
        gap["startSample"] += 1
        self.write(self.data)
        with self.assertRaises(ValueError):
            phrase(self.src, self.out.with_name("stale"))

    def test_unvoiced_break_cannot_be_crossed(self):
        x = 6000*np.sin(np.arange(240*MS) * (2*np.pi*200/RATE))
        x[104*MS:136*MS] = 0
        with self.assertRaises(ValueError):
            _edit(x, 0.5, True)

    def test_source_validation(self):
        for edit in (
            lambda d: d.update(voice="recording"),
            lambda d: d.update(sha256="0"*64),
            lambda d: d["procedure"].update(tailSamples=85000),
            lambda d: d["procedure"].update(delivery=dict(method="smoothstep-v1", sourceSha256="a"*64)),
            lambda d: d["phones"][2].update(startSample=LEAD),
            lambda d: d["phones"][2].update(end=0),
            lambda d: d["phones"][2].update(word=True),
            lambda d: d["words"][0].update(word="Me"),
            lambda d: d.update(extra=float("nan")),
        ):
            data = deepcopy(self.data)
            edit(data)
            self.write(data)
            with self.assertRaises(ValueError):
                phrase(self.src, self.out)
        self.assertFalse(self.out.exists())

    def test_ineligible_or_unsafe_signals(self):
        rng = np.random.default_rng(99)
        for bad in (np.zeros(200*MS), rng.normal(0, 1700, 200*MS), np.ones(20*MS),
                    32300*np.sin(np.arange(200*MS) * (2*np.pi*200/RATE))):
            with self.assertRaises(ValueError):
                _edit(bad, 0.5, True)


if __name__ == "__main__":
    unittest.main()
