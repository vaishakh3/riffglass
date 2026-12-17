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

    def test_shared_diameter_respects_camera_and_bilateral_uncertainty(self):
        from portrait.fit import ANCHORS, ORIGIN
        from portrait.iris import fit_scale

        camera = dict(f=4000.0, t=np.array([0, 0, -850.0]), principal=np.zeros(2), R=np.eye(3))
        head = {k: ORIGIN / 100 for name in ("rightIris", "leftIris") for k in ANCHORS[name]}

        def measure(a, b, spread=0.35, **overrides):
            stats = [dict(radiusPx=r, radiusMadPx=spread) for r in (a, b)]
            return fit_scale(head, dict(camera, **overrides), dict(eyes=stats, fallback=False))

        self.assertEqual(fit_scale(head, camera, dict(fallback=True))["scale"], 1)
        self.assertEqual(measure(27, 26)["scale"], 0.9464)
        self.assertEqual(measure(27, 26)["scale"], measure(54, 52, f=8000)["scale"])
        self.assertTrue(measure(24, 24)["limited"])
        self.assertEqual(measure(24, 24)["scale"], 0.91)
        self.assertEqual(measure(31, 31)["scale"], 1.04)
        for sample in (
            measure(24, 26), measure(26, 26, 1.1), measure(28, 27.5), measure(32, 32, f=2000),
            measure(10, 10, f=1600), measure(27, 27, t=np.zeros(3)),
        ):
            self.assertIn("reason", sample)
            self.assertEqual(sample["scale"], 1)

    def test_native_diameter_keeps_pupil_and_globe_motion(self):
        from eyes import _Cornea

        x = np.linspace(-0.14, 0.14, 15)
        edges = [
            np.column_stack([x, 7.3 + side * 0.04 * (1 - (x / 0.14) ** 2), 1.29 - x * x])
            for side in (1, -1)
        ]
        cornea = _Cornea(*edges, 1)
        base = cornea.globe("EyeL")
        rgb = base["texture"]
        h, w = rgb.shape[:2]
        x, y = np.meshgrid(((np.arange(w) + 0.5) / w - 0.5) * 32.4, ((np.arange(h) + 0.5) / h - 0.5) * 19)
        radius = np.hypot(x, y)
        for ratio in (0.91, 1.0, 1.04):
            tuned = cornea.globe("EyeL", iris_scale=ratio)
            for name in ("positions", "normals", "uv", "triangles"):
                np.testing.assert_array_equal(tuned[name], base[name])
            for group in ("poses", "poseNormals"):
                for key in base[group]:
                    np.testing.assert_array_equal(tuned[group][key], base[group][key])
            colour = tuned["texture"]
            pinned = (radius < 2.3) | (radius > 10)
            np.testing.assert_array_equal(colour[pinned], rgb[pinned])
            if ratio == 1.0:
                np.testing.assert_array_equal(colour, rgb)
            # Locate the strongest dark-to-light transition on both sides.
            for side in (-1, 1):
                scan = (abs(y) < 0.2) & (side * x > 4.7) & (side * x < 7)
                values = np.median(colour[scan].reshape(scan.any(axis=1).sum(), -1, 3), axis=(0, 2))
                middle = np.argmax(side * np.diff(values))
                r = abs(x[scan][middle] + 0.5 * 32.4 / w)
                self.assertAlmostEqual(r, ratio * 5.95, delta=0.19)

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
