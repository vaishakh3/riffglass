"""Portrait fold calibration uses visible upper margins and independent crease evidence."""

from copy import deepcopy
from pathlib import Path
import unittest

import numpy as np

from cast import lid_folds
from portrait.eyelid import fit_folds
from portrait.source import load


def _chart(scale=5):
    # Dark lashes on both margins. Only the separate line above them
    # should be identified as a fold. Heights differ on the two eyes.
    top = 10 * scale
    h, w = 21 * scale, 100 * scale
    rgb = np.full((h, w, 3), [182, 150, 129], dtype=np.uint8)
    rgb[top - scale : top] = 36
    eyes, points = [], {}
    for x, mm, name in ((8, 3, "right"), (65, 4, "left")):
        a, b, low = x * scale, (x + 27) * scale, top + 8 * scale
        eyes.append([[a, top], [b, top], [b, low], [a, low]])
        points[name + "LidTop"] = dict(visible=True, confidence=1, set="fit")
        y = top - mm * scale
        rgb[y - 1 : y + 2, a:b] = 61
    return rgb, dict(contours=dict(eyes=eyes), points=points), dict(t=[0, 0, -800], f=800 * scale)


class UpperFold(unittest.TestCase):
    def test_known_ridges_and_fallback(self):
        for scale in (4, 6):
            rgb, ann, cam = _chart(scale)
            before = rgb.copy()
            folds = fit_folds(rgb, ann, cam)
            np.testing.assert_allclose(folds["heightMm"], [[3] * 3, [4] * 3], atol=0.125)
            self.assertEqual(lid_folds(dict(upperLidFold=folds)), folds)
            self.assertIsNone(lid_folds({}))
            for eye in ann["contours"]["eyes"]:
                eye.reverse()
            self.assertEqual(fit_folds(rgb, ann, cam), folds)
            np.testing.assert_array_equal(rgb, before)
            for change in (dict(visible=False), dict(set="hold"), dict(confidence=0.1)):
                missing = deepcopy(ann)
                missing["points"]["leftLidTop"].update(change)
                self.assertIsNone(fit_folds(rgb, missing, cam))
            # Preserve both lash lines but erase the second trough on just one side.
            rgb[: 8 * scale, : 50 * scale] = 120
            self.assertIsNone(fit_folds(rgb, ann, cam))
        self.assertIsNone(fit_folds(*_chart(2)))

    def test_three_portraits(self):
        # Approximate eye-plane scales in px/mm. The solver supplies these
        # during reconstruction. Do not use the reserved pupil landmarks.
        root = Path(__file__).resolve().parent / "portrait" / "fixtures"
        for name, scale in (("mara", 4.72), ("simone", 5.39), ("nari", 4.67)):
            rgb, _, ann = load(root / name / (name + ".png"), root / name / "landmarks.json")
            del ann["contours"]["iris"]
            folds = fit_folds(rgb, ann, dict(t=[0, 0, -800], f=800 * scale))
            if name == "nari":
                self.assertIsNone(folds)
                continue
            right, left = folds["heightMm"]
            self.assertGreater(min(folds["confidence"]), 0.7)
            if name == "mara":
                self.assertAlmostEqual(right[1], 2, delta=0.25)
                self.assertAlmostEqual(left[1], 2.6, delta=0.25)
            else:
                self.assertAlmostEqual(right[1], 4.45, delta=0.25)
                self.assertAlmostEqual(left[1], 3, delta=0.25)


if __name__ == "__main__":
    unittest.main()
