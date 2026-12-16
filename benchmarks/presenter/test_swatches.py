"""Controlled skin calibration for the portrait baker."""

from copy import deepcopy
from pathlib import Path
import unittest

import numpy as np

from portrait.source import load, validate
from portrait.swatches import skin_swatch


class SkinCalibration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixture = Path(__file__).resolve().parent / "portrait" / "fixtures" / "mara"
        cls.rgb, cls.info, cls.ann = load(fixture / "mara.png", fixture / "landmarks.json")

    def test_front_reference(self):
        plate = np.empty_like(self.rgb)
        plate[:] = (205, 155, 134)
        before = plate.copy()
        colour, report = skin_swatch(plate, self.ann)
        self.assertEqual(colour, "#af7154")
        self.assertEqual(len(report["patches"]), 8)
        self.assertEqual(report["madSrgb"], [0, 0, 0])
        np.testing.assert_array_equal(plate, before)
        for patch in report["patches"][:2]:
            x, y = patch["xy"]
            r = patch["radius"]
            plate[y - r : y + r + 1, x - r : x + r + 1] = 255
        colour, changed = skin_swatch(plate, self.ann)
        self.assertEqual(colour, "#af7154")
        self.assertTrue(changed["review"])
        self.assertNotIn("medianSrgb", changed["patches"][0])

    def test_response_is_bounded_continuous_and_monotone(self):
        from portrait.swatches import diffuse_gain
        from portrait.texture import _LINEAR

        gains = np.array([diffuse_gain([n] * 3) for n in range(256)])
        values = _LINEAR[:, None] * gains
        self.assertTrue(np.all(np.diff(values, axis=0) > 0))
        self.assertTrue(np.all(np.abs(np.diff(gains, axis=0)) < 0.012))
        np.testing.assert_array_equal(gains[205:], 1.0)
        np.testing.assert_allclose(gains[110], [0.685, 1.069, 1.31])
        colour, profile = skin_swatch(np.full_like(self.rgb, (163, 98, 64)), self.ann)
        self.assertLess(int(colour[1:3], 16), 124)
        self.assertEqual(profile["method"], "front-softbox/v3")

    def test_foreground_only(self):
        from portrait.swatches import _face

        outside = ~_face(self.rgb.shape[:2], self.ann["contours"])
        other = self.rgb.copy()
        other[outside] = (98, 201, 46)
        self.assertEqual(skin_swatch(other, self.ann), skin_swatch(self.rgb, self.ann))
        self.assertGreater(outside.sum(), 200000)

    def test_exposure_is_linear(self):
        base = np.empty_like(self.rgb)
        base[:] = (150, 125, 115)
        darker = skin_swatch(base, dict(self.ann, skinExposureEV=-1))[0]
        normal = skin_swatch(base, self.ann)[0]
        from portrait.texture import _LINEAR

        def decode(c):
            return _LINEAR[list(bytes.fromhex(c[1:]))]

        np.testing.assert_allclose(decode(darker), decode(normal) * 0.5, atol=0.0035)
        with self.assertRaisesRegex(ValueError, "range"):
            skin_swatch(self.rgb, dict(self.ann, skinExposureEV=2))

    def test_manual_fallback_and_errors(self):
        with self.assertRaisesRegex(ValueError, "skin patches"):
            skin_swatch(np.zeros_like(self.rgb), self.ann)
        manual = validate(dict(self.ann, skin="#A7314E"), self.info)
        direct, report = skin_swatch(self.rgb, manual)
        self.assertEqual(direct, "#a7314e")
        self.assertEqual(report["method"], "manual/v1")
        for item in [
            dict(skin=True),
            dict(skin="f00"),
            dict(skin="#0088gg"),
            dict(skin=None),
            dict(skinExposureEV=2.1),
            dict(skinExposureEV=True),
            dict(skinExposureEV=-1, skin="#ff5555"),
            dict(sweater="unknown"),
        ]:
            with self.subTest(item=item), self.assertRaises(ValueError):
                validate(dict(deepcopy(self.ann), **item), self.info)
