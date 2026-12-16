"""A controlled timing change must leave unrelated native animation intact."""

import unittest

from cues import LipTiming, _articulate, _contacts, _phones, cues, metrics, sample
from direct import direct
from test_cues import OTHER, alignment


class LipTimingTests(unittest.TestCase):
    def test_only_the_requested_axis_changes(self):
        speech = alignment(
            [
                ("aa", 510, 740, 0),
                ("uw", 740, 955, 0),
                ("iy", 955, 1170, 0),
                ("aa", 1170, 1370, 0),
            ]
        )
        options = dict(independent_cheeks=True, jaw_inertia=True, attitude="warm")
        ref = cues(speech, **options)
        self.assertEqual(ref, cues(speech, **options, lip_timing=LipTiming(0, 0)))
        for name, at, timing in [("round", 0.710, LipTiming(20, 0)), ("wide", 0.925, LipTiming(0, 20))]:
            trial = cues(speech, **options, lip_timing=timing)
            self.assertEqual({k for k in ref if trial[k] != ref[k]}, {name})
            self.assertGreater(sample(trial[name], at), sample(ref[name], at) + 0.01)
            self.assertEqual(
                metrics(speech, trial)["fullBlinkFrames"], metrics(speech, ref)["fullBlinkFrames"]
            )
            direct(trial)

    def test_utterance_start_without_preroll_keeps_its_existing_timing(self):
        speech = alignment([("uw", 12, 350, 0), ("aa", 350, 720, 0)])
        phones = _phones(speech)
        for t in range(0, 35):
            args = phones, [], t, 0.35, 0.1, {}
            self.assertEqual(_articulate(*args), _articulate(*args, LipTiming(30, 30)))

    def test_pauses_and_stops_bound_the_anticipation(self):
        speech = alignment(
            [
                ("aa", 410, 790, 0),
                ("m", 790, 800, 0),
                ("uw", 800, 1010, 0),
                ("iy", 1245, 1500, 0),
            ]
        )
        phones = _phones(speech)
        spans = _contacts(phones)
        for t in (750, 765, 785, 790, 800, 1010, 1190, 1220, 1500, 1700):
            args = phones, spans, t, 0.65, 0.1, {}
            self.assertEqual(_articulate(*args), _articulate(*args, LipTiming(30, 30)))
        trial = cues(speech, lip_timing=LipTiming(30, 30))
        self.assertEqual(metrics(speech, trial)["bilabialPhones"], 1)
        for t in (0.790, 0.794, 0.8):
            for key in ("wide", "round", "open", "smile"):
                self.assertEqual(sample(trial[key], t), 0)

    def test_dense_line_preserves_the_full_contacts_and_key_budget(self):
        phones = [
            (k, 400 + i * 52, 452 + i * 52, 0)
            for i, k in enumerate(("m", "aa", "ow", "p", "iy", "sh") * 12)
        ]
        speech = alignment(phones)
        baseline = cues(speech)
        old = metrics(speech, baseline)
        for controls in (LipTiming(), LipTiming(30, 30), LipTiming(-30, -30)):
            trial = cues(speech, lip_timing=controls)
            result = metrics(speech, trial)
            self.assertLessEqual(max(result["keys"].values()), 128)
            self.assertEqual(result["closedLipFrames"], old["closedLipFrames"])
            for key in baseline.keys() - {"wide", "round"}:
                self.assertEqual(trial[key], baseline[key])

    def test_invalid_timing_does_not_silently_clamp(self):
        for value in (31, -31, float("nan"), "10", True, None):
            with self.assertRaises(ValueError):
                LipTiming(round_ms=value)
            with self.assertRaises(ValueError):
                LipTiming(wide_ms=value)
        with self.assertRaises(ValueError):
            cues(OTHER, lip_timing=True)


if __name__ == "__main__":
    unittest.main()
