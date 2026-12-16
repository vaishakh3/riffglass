"""Conserve lip motion and protection across rapidly alternating closures."""

import unittest

from cues import LIMIT, MOUTH, LipTiming, _contacts, _phones, _short_vowels, cues, metrics, sample
from direct import direct
from test_cues import alignment


def close_pair(*, a=637, b=725, name="iy", pause=0):
    return alignment([
        ("ey", 430, 586, 0),
        ("b", 586, a - pause, 0),
        (name, a, b, 0),
        ("b", b, b + 41, 1),
        ("aa", b + 41, 989, 1),
    ])


def integral(keys):
    return sum((q - p) * (x + y) / 2 for (p, x), (q, y) in zip(keys, keys[1:]))


class ShortVowelTests(unittest.TestCase):
    def test_two_frames_conserve_motion_and_all_contacts(self):
        line = close_pair()
        for style in ("presenting", "curious", "warm", "reflective"):
            options = dict(
                conversational=True, independent_cheeks=True, jaw_inertia=True,
                attitude=style, lip_timing=LipTiming(),
            )
            old = cues(line, **options)
            self.assertEqual(old, cues(line, short_vowels=False, **options))
            new = cues(line, short_vowels=True, **options)
            self.assertEqual(metrics(line, new)["closedLipFrames"], metrics(line, old)["closedLipFrames"])
            self.assertGreater(sample(new["open"], 17 / 24), sample(old["open"], 17 / 24))
            for k in old.keys() - set(MOUTH):
                self.assertEqual(old[k], new[k])
            for k in MOUTH:
                self.assertLess(abs(integral(new[k]) - integral(old[k])), 0.000005)
                for i in set(range(120)) - {16, 17}:
                    self.assertAlmostEqual(sample(new[k], i / 24), sample(old[k], i / 24))
            self.assertAlmostEqual(sample(new["wide"], 16 / 24), sample(new["wide"], 17 / 24), delta=0.01)
            self.assertGreater(sample(new["wide"], 0.688), sample(new["wide"], 17 / 24))
            direct(new)

    def test_unaffected_sounds_and_pinned_short_contacts(self):
        # A short vowel without a second exposed sample must never borrow a
        # frame from a contact, even if that contact spans only a few ms.
        for line in (
            close_pair(a=643, b=711), close_pair(a=632, b=763),
            close_pair(name="z"), close_pair(name="ow"), close_pair(name="en"), close_pair(pause=2),
            alignment([("m", 597, 687, 0), ("iy", 687, 711, 0), ("p", 711, 713, 1)]),
        ):
            before = cues(line)
            after = cues(line, short_vowels=True)
            self.assertEqual(before, after)
            metrics(line, after)

    def test_two_vowels_using_the_same_contact(self):
        line = alignment([
            ("m", 586, 637, 0), ("iy1", 637, 725, 0), ("b", 725, 762, 1),
            ("uh", 762, 850, 1), ("p", 850, 902, 1),
        ])
        before = cues(line)
        after = cues(line, short_vowels=True)
        self.assertEqual(metrics(line, after)["closedLipFrames"], metrics(line, before)["closedLipFrames"])
        for i in (17, 20):
            self.assertGreater(sample(after["open"], i / 24), sample(before["open"], i / 24))
        for name in MOUTH:
            for i in set(range(120)) - {16, 17, 19, 20}:
                self.assertAlmostEqual(sample(before[name], i / 24), sample(after[name], i / 24))

    def test_over_budget_cancels_change_for_all_channels(self):
        line = close_pair()
        controls = cues(line, jaw_inertia=True)
        # Fill an affected track with legal keys outside this short vowel.
        keys = controls["open"]
        count = LIMIT - len(keys)
        keys.extend([[1.5 + j * 0.02, 0.1] for j in range(count)])
        keys.sort()
        self.assertEqual(len(keys), LIMIT)
        old = {name: curve.copy() for name, curve in controls.items()}
        phones = _phones(line)
        _short_vowels(controls, phones, _contacts(phones))
        self.assertEqual(controls, old)


if __name__ == "__main__":
    unittest.main()
