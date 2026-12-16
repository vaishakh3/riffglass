"""Small deterministic timeline tests. Run from the folder containing cues.py."""

import copy
import unittest

from cues import cues, metrics, sample


def alignment(phones):
    # Integer sample positions are authoritative. Deliberately lie in
    # start/end seconds so a future timebase switch cannot pass silently.
    words = [{"word": w} for w in ("Bye", "Amy", "Pop")]
    return dict(sampleRate=48000, samples=240000, words=words,
                phones=[dict(phone=name, word=word, start=-1, end=-1,
                             startSample=a * 48, endSample=b * 48)
                        for name, a, b, word in phones])


OTHER = alignment([
    ("pau", 0, 400, None), ("b", 400, 450, 0), ("ay", 450, 780, 0),
    ("pau", 780, 1030, None), ("ey", 1030, 1160, 1), ("m", 1160, 1240, 1),
    ("iy", 1240, 1330, 1), ("pau", 1330, 1680, None), ("p", 1680, 1770, 2),
    ("aa", 1770, 2050, 2), ("p", 2050, 2065, 2), ("pau", 2065, 5000, None),
])


class CueTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tracks = cues(OTHER)

    def test_alternate_line_and_brief_contacts(self):
        report = metrics(OTHER, self.tracks)
        self.assertEqual(report["bilabialPhones"], 4)
        # The last /p/ occurs entirely between frames 49 and 50.
        self.assertIn(49, report["closedLipFrames"])
        self.assertEqual(report["blinkFramesInSpeech"], [])
        self.assertLess(report["maxOpenEyeOffsetDegrees"], 2)
        self.assertGreater(report["finalPose"]["smile"], .6)
        self.assertGreater(report["finalPose"]["open"], .1)
        self.assertGreater(sample(self.tracks["open"], .54), .65)
        self.assertGreater(sample(self.tracks["wide"], .73), .58)

    def test_integer_sample_clock_and_determinism(self):
        shifted = copy.deepcopy(OTHER)
        for p in shifted["phones"]:
            p["start"] = p["startSample"] / 48000
            p["end"] = p["endSample"] / 48000
        self.assertEqual(cues(shifted), self.tracks)
        self.assertEqual(cues(OTHER), self.tracks)

    def test_no_break_and_labiodentals(self):
        line = alignment([("f", 400, 500, 0), ("ow1", 500, 850, 0), ("v", 850, 950, 0)])
        tracks = cues(line)
        report = metrics(line, tracks)
        self.assertEqual(report["closedLipFrames"], [])
        self.assertEqual(report["blinkFramesInSpeech"], [])
        self.assertGreater(sample(tracks["round"], .78), .77)
        self.assertLess(sample(tracks["open"], .78), sample(tracks["open"], .57))
        self.assertTrue(.2 < sample(tracks["seal"], .45) < .5)

    def test_dense_line_respects_the_budget_and_keeps_all_contacts(self):
        names = ("m", "aa", "ow", "p", "iy", "sh") * 12
        line = alignment([(name, 400 + 52*i, 452 + 52*i, 0) for i, name in enumerate(names)])
        tracks = cues(line)
        report = metrics(line, tracks)
        self.assertEqual(report["bilabialPhones"], 24)
        self.assertEqual(max(report["keys"].values()), 128)

    def test_between_frame_reopening_is_detected(self):
        broken = copy.deepcopy(self.tracks)
        broken["open"].append([1.178, .03])
        broken["open"].sort()
        with self.assertRaisesRegex(ValueError, "Open m contact"):
            metrics(OTHER, broken)

    def test_reject_unusable_intervals_and_unknown_phones(self):
        for phones in ([], [("s", 400, 400, 0)], [("aa", 400, 500, 0), ("d", 499, 550, 0)],
                       [("pau", 0, 5001, None)], [("oops", 400, 500, 0)]):
            with self.subTest(phones=phones), self.assertRaises(ValueError):
                cues(alignment(phones))


if __name__ == "__main__":
    unittest.main()
