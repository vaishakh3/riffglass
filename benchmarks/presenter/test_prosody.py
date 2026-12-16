"""The aligned vowel envelope drives a gesture without retiming a closure."""

import re
import struct
import unittest

from cues import cues, metrics, sample
from direct import direct
from test_cues import OTHER


def voice(first, second):
    pcm = bytearray(480000)
    for start, end, level in ((450, 780, first), (1770, 2050, second)):
        pcm[start * 96 : end * 96] = struct.pack("<hh", level, -level) * (24 * (end - start))
    return bytes(pcm)


class ProsodyTests(unittest.TestCase):
    def test_accent_moves_with_voice_and_preserves_contacts(self):
        early = cues(OTHER, pcm=voice(2000, 300))
        late = cues(OTHER, pcm=voice(300, 2000))
        original = cues(OTHER)
        self.assertEqual(early, cues(OTHER, pcm=voice(4000, 600)))
        self.assertGreater(sample(early["open"], 0.54), sample(late["open"], 0.54))
        self.assertLess(sample(early["open"], 1.89), sample(late["open"], 1.89))
        self.assertGreater(sample(early["brow"], 0.54), sample(late["brow"], 0.54))
        self.assertLess(sample(early["pitch"], 1.96), sample(late["pitch"], 1.96))
        self.assertNotEqual(early["breath"], late["breath"])
        for tracks in (early, late):
            report = metrics(OTHER, tracks)
            self.assertEqual(tracks["seal"], original["seal"])
            self.assertEqual(tracks["blink"], original["blink"])
            self.assertEqual(report["bilabialPhones"], 4)
            self.assertLess(report["maxOpenEyeOffsetDegrees"], 2)
            self.assertLessEqual(max(report["keys"].values()), 128)

    def test_silence_and_incomplete_pcm(self):
        self.assertEqual(cues(OTHER), cues(OTHER, pcm=bytes(480000)))
        with self.assertRaisesRegex(ValueError, "PCM16"):
            cues(OTHER, pcm=bytes(479998))

    def test_chest_leads_lift_and_both_hold_the_endpoints(self):
        text = direct(cues(OTHER, pcm=voice(2000, 300)), inhale=True)
        lift = re.findall(r"miraLift\(([\d.]+)ms, ([-\d.]+)", text)
        chest = re.findall(r"shapeKey\(([\d.]+)ms, ([-\d.]+) \*", text)
        self.assertEqual(len(chest), len(lift))
        self.assertEqual((chest[0], chest[-1]), (lift[0], lift[-1]))
        self.assertEqual([v for _, v in chest], [v for _, v in lift])
        times = [float(t) for t, _ in chest]
        self.assertEqual(times, sorted(set(times)))
        leads = [float(body) - t for t, (body, _) in zip(times, lift)]
        self.assertGreaterEqual(min(leads), 0)
        self.assertEqual(max(leads), 65)


if __name__ == "__main__":
    unittest.main()
