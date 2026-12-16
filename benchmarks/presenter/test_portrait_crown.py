"""Analytic silhouettes. Keep the three portrait comparisons outside the tests."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np
from PIL import Image

from check_portrait_crown import ANGLES, _metrics, _radii, _sample, compare


def circle(width=560, radius=0.34, shift=0, light=180):
    # Ground truth in image coordinates, without relying on the ray sampler.
    height = width * 5 // 4
    y, x = np.ogrid[:height, :width]
    r = np.hypot((x + 0.5) / width - 0.5 - shift, (y + 0.5 - 0.4 * height) / width)
    return np.repeat(np.where(r < radius, 25, light).astype("u1")[..., None], 3, axis=2)


class CrownTest(unittest.TestCase):
    def test_known_radial_difference(self):
        a = _radii(_sample(circle()), 0.65)
        b = _radii(_sample(circle(radius=0.37)), 0.65)
        np.testing.assert_allclose(a, 0.34, rtol=0, atol=0.003)
        measured = _metrics(a, b, 1120)
        self.assertAlmostEqual(measured["meanAbsolutePx"], 33.6, delta=0.3)
        self.assertAlmostEqual(measured["p95AbsolutePx"], 33.6, delta=0.8)
        self.assertAlmostEqual(_metrics(b, a, 1120)["biasPx"], -33.6, delta=0.3)

    def test_shift_is_visible_and_signed(self):
        a = _radii(_sample(circle()), 0.65)
        b = _radii(_sample(circle(shift=0.05)), 0.65)
        result = _metrics(a, b, 560)
        self.assertGreater(result["imageRightBiasPx"], 18)
        self.assertLess(result["imageLeftBiasPx"], -18)
        self.assertLess(abs(result["topBiasPx"]), 3)
        self.assertGreater(result["meanAbsolutePx"], 12)

    def test_outer_envelope_ignores_interior_and_sparse_flyaway(self):
        rgb = circle()
        expected = _radii(_sample(rgb), 0.65)
        rgb[215:320, 220:340] = 180
        rgb[49, 200:320] = 0
        np.testing.assert_allclose(_radii(_sample(rgb), 0.65), expected, atol=1e-8)

    def test_resolution_light_and_provenance(self):
        with TemporaryDirectory() as directory:
            a, b = [Path(directory) / f"{n}.png" for n in (1, 2)]
            Image.fromarray(circle(1120)).save(a)
            Image.fromarray(circle(560, light=135)).save(b)
            result = compare(a, b)
            self.assertEqual(result["rayCount"], 161)
            self.assertEqual(result["images"]["original"]["width"], 1120)
            self.assertEqual(result["images"]["still"]["width"], 560)
            for row in [result["primary"], *result["sensitivity"]]:
                self.assertLess(row["meanAbsolutePx"], 1)
            with self.assertRaisesRegex(ValueError, "separate rendered"):
                compare(a, a)

    def test_invalid_crop_background_and_failed_rays(self):
        with self.assertRaisesRegex(ValueError, "4:5"):
            _sample(circle()[:500])
        with self.assertRaisesRegex(ValueError, "background"):
            _sample(circle(light=90))
        striped = circle()
        striped[49] = 0
        with self.assertRaisesRegex(ValueError, "background"):
            _sample(striped)
        with self.assertRaisesRegex(ValueError, "outline"):
            _radii(_sample(circle(radius=0)), 0.65)
        # Clip the top only. Other rays should never be reported as a full score.
        rgb = circle()
        rgb[:140, 240:320] = 25
        with self.assertRaisesRegex(ValueError, "Clipped"):
            _radii(_sample(rgb), 0.65)

    def test_reports_missing_sensitivity_without_dropping_primary(self):
        with TemporaryDirectory() as directory:
            a, b = [Path(directory) / f"{n}.png" for n in (1, 2)]
            rgb = circle()
            Image.fromarray(rgb).save(a)
            rgb[rgb == 25] = 108
            Image.fromarray(rgb).save(b)
            result = compare(a, b)
            self.assertIn("biasPx", result["primary"])
            low, high = result["sensitivity"]
            self.assertEqual(set(low["unresolved"]), {"still"})
            self.assertNotIn("biasPx", low)
            self.assertIn("biasPx", high)
            self.assertEqual(result["rayCount"], len(ANGLES))
