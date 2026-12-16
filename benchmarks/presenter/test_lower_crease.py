"""Coverage of optional portrait lower crease calibration, guarded by source landmarks."""

from copy import deepcopy
from pathlib import Path
import unittest

import numpy as np

from cast import lower_crease
from portrait.lower_crease import fit_creases
from portrait.source import load


def _chart(scale=5):
    top = 10 * scale
    h, w = 31 * scale, 100 * scale
    rgb = np.full((h, w, 3), [166, 137, 112], dtype=np.uint8)
    eyes, points = [], {}
    for start, mm, name in ((8, 6, "right"), (65, 7, "left")):
        a, b, low = start * scale, (start + 27) * scale, top + 8 * scale
        mid = (a + b) // 2
        eyes.append([
            [a, top], [mid, top], [b, top], [b, low - scale],
            [b, low], [mid, low], [a, low], [a, low - scale],
        ])
        points[name + "LidBase"] = dict(xy=[mid, low], visible=True, confidence=1, set="fit")
        y = low + mm * scale
        rgb[low - 1 : low + 2, a:b] = 20
        rgb[y - 1 : y + 2, a:b] = 66
    return rgb, dict(contours=dict(eyes=eyes), points=points), dict(t=[0, 0, -800], f=800 * scale)


class LowerCrease(unittest.TestCase):
    def test_physical_units_and_independence_from_the_eye_opening(self):
        for scale in (4, 6):
            rgb, ann, camera = _chart(scale)
            trace = fit_creases(rgb, ann, camera)
            np.testing.assert_allclose(trace["belowMm"], [[6] * 5, [7] * 5], atol=0.13)
            self.assertEqual(lower_crease(dict(lowerLidCrease=trace)), trace)
            rgb[: 20 * scale] = 252
            for ring in ann["contours"]["eyes"]:
                ring.reverse()
            self.assertEqual(fit_creases(rgb, ann, camera), trace)

    def test_no_inference_from_held_mark_one_eye_or_a_smooth_shadow(self):
        rgb, ann, camera = _chart()
        self.assertIsNone(fit_creases(*_chart(2)))
        for change in (dict(set="hold"), dict(visible=False), dict(confidence=0.2), dict(xy=[8, 8])):
            invalid = deepcopy(ann)
            invalid["points"]["leftLidBase"].update(change)
            self.assertIsNone(fit_creases(rgb, invalid, camera))
        self.assertIsNone(fit_creases(rgb[:110], ann, camera))
        rgb[100:, :240] = 155
        self.assertIsNone(fit_creases(rgb, ann, camera))
        rgb[:] = np.arange(len(rgb))[:, None, None] + 35
        self.assertIsNone(fit_creases(rgb, ann, camera))

    def test_three_portraits(self):
        # Approximate eye-plane scales from the fitted perspective cameras.
        root = Path(__file__).resolve().parent / "portrait" / "fixtures"
        for name, scale in (("mara", 4.738), ("simone", 5.422), ("nari", 4.686)):
            src = root / name
            rgb, _, ann = load(src / (name + ".png"), src / "landmarks.json")
            del ann["contours"]["iris"]
            trace = fit_creases(rgb, ann, dict(t=[0, 0, -800], f=800 * scale))
            self.assertIsNotNone(trace)
            self.assertEqual(lower_crease(dict(lowerLidCrease=trace)), trace)
            for row in trace["belowMm"]:
                self.assertLess(row[0], row[2])
                self.assertTrue(5.5 < row[2] < 7.25)

    def test_strict_cache_validation(self):
        self.assertIsNone(lower_crease({}))
        trace = fit_creases(*_chart())
        for bad in (
            False, None, dict(trace, extra=1), dict(trace, method="unknown"),
            dict(trace, contrast=[0.1]), dict(trace, contrast=[0.16, False]),
            dict(trace, contrast=[0.15, float("nan")]), dict(trace, contrast=[0.40, 0.1]),
            dict(trace, belowMm=[[6] * 4] * 2), dict(trace, belowMm=[[5] * 5, [7] * 5]),
            dict(trace, belowMm=[[6, 4, 7, 7, 7], [6] * 5]),
            dict(trace, belowMm=[[6] * 5, [5, 6, 7, 8, 9]]),
        ):
            with self.assertRaisesRegex(ValueError, "lower lid"):
                lower_crease(dict(lowerLidCrease=bad))
