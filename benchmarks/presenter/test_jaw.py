"""The jaw can anticipate a vowel but cannot cross a closed lip interval."""

import math
import unittest

from cues import DURATION, FPS, _jaw_path, cues, metrics, sample
from test_cues import OTHER, alignment


class JawTests(unittest.TestCase):
    def test_filter_treats_ms_contacts_as_stops_not_extra_mass(self):
        times = sorted(set(range(0, DURATION + 1, 5)) | {1261, 1273, 1289, 1301})
        contacts = [(1261, 1273), (1289, 1301)]
        for onset in (False, True):
            values = {t: float(t < 1261 if onset else t > 1301) for t in times}
            smooth = _jaw_path(values, contacts)
            self.assertEqual(list(smooth), times)
            self.assertEqual(smooth[0], values[0])
            self.assertEqual(smooth[5000], values[5000])
            for t in times:
                self.assertGreaterEqual(smooth[t], 0.0)
                self.assertLessEqual(smooth[t], 1.0)
                if values[t] == 0:
                    self.assertEqual(smooth[t], 0.0)

    def test_balanced_response_and_long_vowel(self):
        values = {t: float(2350 <= t <= 2650) for t in range(0, DURATION + 1, 5)}
        smooth = _jaw_path(values, [])
        self.assertAlmostEqual(smooth[2500], 1)
        self.assertGreater(smooth[2330], 0.1)
        for t, v in smooth.items():
            self.assertAlmostEqual(v, smooth[DURATION - t])

    def test_short_vowel_retains_its_accent_and_full_closure(self):
        clip = alignment(
            [
                ("w", 1055, 1100, 0),
                ("aa", 1100, 1142, 0),
                ("z", 1142, 1206, 0),
                ("m", 1206, 1246, 1),
                ("ey", 1246, 1498, 1),
            ]
        )
        base = cues(clip, independent_cheeks=True)
        slow = cues(clip, independent_cheeks=True, jaw_inertia=True)
        self.assertEqual(metrics(clip, base)["closedLipFrames"], metrics(clip, slow)["closedLipFrames"])
        self.assertEqual({k for k in slow if slow[k] != base[k]}, {"open"})
        self.assertGreater(sample(slow["open"], 1.12), sample(slow["open"], 1.07))
        self.assertGreater(sample(slow["open"], 1.12), sample(slow["open"], 1.18))

        def acceleration(keys):
            seq = [sample(keys, i / FPS) for i in range(5 * FPS)]
            return math.sqrt(sum((a - 2 * b + c) ** 2 for a, b, c in zip(seq, seq[1:], seq[2:])))

        self.assertLess(acceleration(slow["open"]), acceleration(base["open"]))

    def test_dense_line_and_legacy_delivery(self):
        self.assertEqual(cues(OTHER), cues(OTHER, jaw_inertia=False))
        names = ("m", "aa", "ow", "p", "iy", "sh") * 12
        clip = alignment([(name, 400 + 52 * i, 452 + 52 * i, 0) for i, name in enumerate(names)])
        tracks = cues(clip, jaw_inertia=True)
        report = metrics(clip, tracks)
        self.assertEqual(report["bilabialPhones"], 24)
        self.assertEqual(report["closedLipFrames"], metrics(clip, cues(clip))["closedLipFrames"])
        self.assertLessEqual(max(report["keys"].values()), 128)
        self.assertEqual(tracks, cues(clip, jaw_inertia=True))


if __name__ == "__main__":
    unittest.main()
