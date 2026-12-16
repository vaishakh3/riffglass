"""Iris palette recovery and failure cases for the portrait baker."""

import json
from pathlib import Path
import unittest

import numpy as np

from portrait.iris import iris_swatches
from portrait.source import load

_PRIOR = dict(fallback_inner=(92.0, 59.0, 35.0), fallback_edge=(54.0, 41.0, 29.0))
_INNER = (61, 88, 115)
_EDGE = (38, 64, 81)


def _chart():
    centres = [[62, 50], [312, 50]]
    y, x = np.indices((100, 375))
    rgb = np.full((*x.shape, 3), 150, dtype=np.uint8)
    eyes = []
    for cx, cy in centres:
        radius = np.hypot(x - cx, y - cy) / 25
        rgb[radius < 1] = (22, 22, 22)
        rgb[radius < 0.90] = _EDGE
        rgb[radius < 0.65] = _INNER
        rgb[radius < 0.35] = (13, 14, 14)
        eyes.append([[cx - 49, cy - 17], [cx + 49, cy - 17], [cx + 49, cy + 21], [cx - 49, cy + 21]])
    return rgb, dict(iris=centres, eyes=eyes)


class IrisTests(unittest.TestCase):
    def test_bilateral_robustness(self):
        rgb, contours = _chart()
        rgb[:50] = (10, 8, 6)  # Lid shadow
        for x, y in contours["iris"]:
            rgb[y + 4 : y + 8, x + 10 : x + 17] = 255  # Off-centre catch
            rgb[y + 3 : y + 6, x - 20 : x - 13] = (120, 126, 132)  # Unsaturated reflection
            rgb[y + 11 : y + 13, x - 9 : x - 3] = 1  # Lash
            rgb[y + 20 : y + 22] = (208, 128, 105)  # Lid rim
        before = rgb.copy()
        inner, edge, report = iris_swatches(rgb, contours, **_PRIOR)
        self.assertEqual((inner, edge), (_INNER, _EDGE))
        self.assertFalse(report["fallback"])
        self.assertEqual((inner, edge, report), iris_swatches(rgb, contours, **_PRIOR))
        np.testing.assert_array_equal(rgb, before)
        for eye in report["eyes"]:
            self.assertAlmostEqual(eye["radiusPx"], 25, delta=2)
            for band in ("inner", "edge"):
                self.assertLess(eye[band]["retained"], eye[band]["candidates"])

    def test_real_fixture(self):
        root = Path(__file__).resolve().parent / "portrait" / "fixtures" / "mara"
        image, _, ann = load(root / "mara.png", root / "landmarks.json")
        inner, edge, report = iris_swatches(image, ann["contours"], **_PRIOR)
        json.dumps(report, allow_nan=False)
        self.assertFalse(report["fallback"])
        self.assertLess(report["maxDifferenceSrgb"], 10)
        self.assertGreater(inner[0], inner[1])
        self.assertGreater(edge[2], inner[2] + 5)
        self.assertGreater(edge[0], _PRIOR["fallback_edge"][0] + 25)
        for eye in report["eyes"]:
            self.assertAlmostEqual(eye["radiusPx"], 28, delta=1)
            self.assertGreater(eye["inner"]["retained"], 90)
            self.assertGreater(eye["edge"]["retained"], 90)

    def check_fallback(self, rgb, contours):
        inner, edge, report = iris_swatches(rgb, contours, **_PRIOR)
        self.assertEqual((inner, edge), (_PRIOR["fallback_inner"], _PRIOR["fallback_edge"]))
        self.assertTrue(report["fallback"])
        self.assertTrue(report["reason"])
        json.dumps(report, allow_nan=False)
        return report

    def test_no_trusted_pair(self):
        rgb, contours = _chart()
        self.check_fallback(np.full_like(rgb, 100), contours)
        self.check_fallback(rgb, dict(contours, iris=[[62, 50], [142, 50]]))
        self.check_fallback(rgb, dict(contours, eyes=contours["eyes"][::-1]))
        rgb[:, 225:] = 80
        report = self.check_fallback(rgb, contours)
        self.assertNotIn("reason", report["eyes"][0])
        self.assertIn("reason", report["eyes"][1])

    def test_disagreement_is_not_averaged(self):
        rgb, contours = _chart()
        rgb[:, 220:] = rgb[:, 220:, ::-1]
        report = self.check_fallback(rgb, contours)
        self.assertGreater(report["maxDifferenceSrgb"], 40)

    def test_dilated_pupils(self):
        rgb, contours = _chart()
        y, x = np.indices(rgb.shape[:2])
        for cx, cy in contours["iris"]:
            rgb[np.hypot(x - cx, y - cy) < 17] = (13, 14, 14)
        report = self.check_fallback(rgb, contours)
        self.assertIn("inner", report["eyes"][0]["reason"])

    def test_invalid_input(self):
        rgb, contours = _chart()
        for changed in [
            dict(contours, iris=[[1, 3]]),
            dict(contours, iris=[[1, 3], [float("nan"), 50]]),
            dict(contours, eyes=[[[0, 1], [0, 4], [0, 5]]]),
            dict(contours, iris=[[20, 30], [1000, 20]]),
        ]:
            with self.assertRaises(ValueError):
                iris_swatches(rgb, changed, **_PRIOR)
        with self.assertRaises(ValueError):
            iris_swatches(rgb.astype(float), contours, **_PRIOR)
        with self.assertRaises(ValueError):
            iris_swatches(rgb, contours, fallback_inner=(0, 0, 256), fallback_edge=(0, 0, 0))


if __name__ == "__main__":
    unittest.main()
