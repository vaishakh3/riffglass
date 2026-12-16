"""Timing contracts for spoken expression. Run in the presenter directory."""

from copy import deepcopy
import unittest

from cues import ATTITUDES, FPS, LIMIT, _carry_cheeks, cues, metrics, sample, thought_glance
from test_cues import OTHER, alignment


def direct(clip, attitude, *, glance=None):
    return cues(
        clip,
        conversational=True,
        independent_cheeks=True,
        jaw_inertia=True,
        attitude=attitude,
        glance=glance,
    )


class ExpressionTest(unittest.TestCase):
    def test_release_changes_without_a_new_contact_or_a_camera_change(self):
        for plan in (None, thought_glance(OTHER)):
            base = direct(OTHER, "presenting", glance=plan)
            original = cues(
                OTHER, conversational=True, independent_cheeks=True, jaw_inertia=True, glance=plan
            )
            self.assertEqual(base, original)
            control = metrics(OTHER, base)
            for name in ATTITUDES[1:]:
                with self.subTest(attitude=name, glance=plan):
                    take = direct(OTHER, name, glance=plan)
                    self.assertEqual(take, direct(OTHER, name, glance=plan))
                    report = metrics(OTHER, take)
                    for field in ("closedLipFrames", "fullBlinkFrames", "bilabialPhones"):
                        self.assertEqual(report[field], control[field])
                    for field in ("blink", "seal", "breath", "round"):
                        self.assertEqual(take[field], base[field])
                    for frame in report["closedLipFrames"]:
                        self.assertGreater(sample(take["cheek"], frame / FPS), 0)
                    self.assertLessEqual(max(report["keys"].values()), LIMIT)
                    self.assertLess(report["finalPose"]["open"], 0.016)
                    self.assertLess(report["finalPose"]["smile"], 0.05)
                    self.assertNotEqual(take["brow"], base["brow"])
                    if plan is None:
                        self.assertLess(report["maxOpenEyeOffsetDegrees"], 2)

    def test_curiosity_tracks_the_last_vowel_not_the_end_of_the_clip(self):
        for onset in (820, 1620, 2780, 3650):
            clip = alignment(
                [("ah", 400, 620, 0), ("p", onset - 70, onset, 1), ("aa1", onset, onset + 270, 1)]
            )
            inquiry = direct(clip, "curious")
            quiet = direct(clip, "reflective")
            last = (onset + 135) / 1000
            self.assertGreater(sample(inquiry["brow"], last), sample(quiet["brow"], last) + 0.30)
            self.assertLess(sample(inquiry["pitch"], last), sample(quiet["pitch"], last) - 0.60)
            self.assertGreater(sample(inquiry["roll"], last + 0.13), sample(quiet["roll"], last + 0.13))
            self.assertGreater(sample(inquiry["brow"], last), sample(inquiry["brow"], 4.96))

    def test_marked_accent_moves_the_warm_cheek_and_a_word_rename_does_not(self):
        clip = alignment([("aa", 400, 760, 0), ("aa", 1330, 1630, 1), ("aa", 2760, 3100, 2)])

        def marked(a):
            clip["procedure"] = {
                "delivery": {"emphasis": {"startSample": a * 48, "endSample": (a + 190) * 48}}
            }
            return direct(clip, "warm")

        early, late = marked(1400), marked(2760)
        self.assertGreater(sample(early["cheek"], 1.68), sample(late["cheek"], 1.68) + 0.36)
        self.assertGreater(sample(late["cheek"], 3.02), sample(early["cheek"], 3.02) + 0.36)
        renamed = deepcopy(clip)
        renamed["words"][-1]["word"] = "smile"
        self.assertEqual(direct(renamed, "warm"), late)

    def test_lag_is_causal_and_extra_pins_are_ignored(self):
        grid = {i: float(i >= 1230) for i in range(0, 5001, 5)}
        response = _carry_cheeks(grid)
        self.assertEqual(response[1225], 0)
        self.assertLess(response[1250], 0.5)
        self.assertGreater(response[1300], 0.5)
        self.assertEqual(response[1345], 1)
        grid[1229] = 1
        self.assertEqual(response, _carry_cheeks(grid))

    def test_consonants_dense_tracks_and_bad_directions(self):
        names = ("m", "aa", "ow", "p", "iy", "sh") * 12
        for clip in (
            alignment([("s", 420, 920, None)]),
            alignment([(name, 400 + 52 * i, 452 + 52 * i, 0) for i, name in enumerate(names)]),
        ):
            for name in ATTITUDES:
                take = direct(clip, name)
                self.assertLessEqual(max(metrics(clip, take)["keys"].values()), LIMIT)
        with self.assertRaisesRegex(ValueError, "attitude"):
            direct(OTHER, "candid")


if __name__ == "__main__":
    unittest.main()
