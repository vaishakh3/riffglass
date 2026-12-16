"""Bound the opt-in Cycles finish on the cheek, forehead, nose and chin."""

from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import hero_skin
import skin_finish as finish
from test_lip_film import _fixture


def _reflected(values, level, radius):
    # At normal incidence the GGX fraction inside a uniform disk is
    # tan²(theta/2) / (tan²(theta/2) + alpha²), before masking. Treat the
    # two dielectrics separately. This checks sensitivity, not pixel color.
    rough, weight, coat = values.T
    t = np.tan(np.radians(radius / 2)) ** 2
    base = ((1.45 - 1) / (1.45 + 1)) ** 2 * 2 * level
    return base * (1 - 0.04 * weight) ** 2 * t / (t + rough**4) + 0.04 * weight * t / (t + coat**4)


class SkinBalance(unittest.TestCase):
    def test_small_pane_and_large_window(self):
        # Rest points in mm. Approximate atlas roughness at each, with
        # the underlying hero oil pattern at its midpoint.
        points = np.array([[-36, 702, 134], [-22, 761, 139], [-4, 703, 157], [-5, 649, 137]])
        atlas = np.array([0.52, 0.49, 0.45, 0.52])
        cover = np.ones(len(points))
        skin, transport = hero_skin._profile(points, cover)
        base = np.column_stack((atlas + skin[:, 1], skin[:, 2], transport[:, 1]))
        original = finish.Surface(points, cover)
        balanced = finish.Surface(points, cover, balanced=True)
        np.testing.assert_array_equal(balanced.tissue, original.tissue)
        level = 0.361 + balanced.tissue[:, 0]
        dry = base + balanced.dry
        wet = dry + balanced.film
        self.assertGreater(wet[2, 1], wet[0, 1])
        self.assertLess(wet[2, 2], wet[0, 2])
        for radius, limit in ((5, 2.0), (21, 1.5)):
            new = _reflected(wet, level, radius) / _reflected(dry, level, radius)
            old_dry = base + original.dry
            old = _reflected(old_dry + original.film, level, radius) / _reflected(old_dry, level, radius)
            self.assertTrue(np.all((new > 1.1) & (new < limit) & (new < old)))

    def test_motion_and_material_boundaries(self):
        actor, detail = _fixture()
        slot = next(i for i, p in enumerate(actor.parts) if p.name == "Face")
        guard = finish._coverage(detail, slot)
        mm = 1000 * detail.evaluate(actor.vertices)
        original = finish.Surface(mm, guard)
        explicit = finish.Surface(mm, guard, balanced=False)
        balanced = finish.Surface(mm, guard, balanced=True)
        for name in ("dry", "film", "tissue"):
            np.testing.assert_array_equal(getattr(original, name), getattr(explicit, name))
            self.assertTrue(np.all(getattr(balanced, name)[guard == 0] == 0))
        pressure = np.ones((4, 2))
        compressed = balanced.sample(pressure)
        relaxed = balanced.sample(np.zeros_like(pressure))
        self.assertTrue(np.all(np.abs(compressed) <= np.abs(relaxed)))
        self.assertGreater(np.max(relaxed[:, 1] - compressed[:, 1]), 0.005)
        np.testing.assert_array_equal(balanced.sample(pressure), compressed)
        # The finer noise must not increase the film's nominal bump slope.
        before = np.linalg.norm(original.film, axis=1) * finish._SCALE
        after = np.linalg.norm(balanced.film, axis=1) * finish._BALANCED_SCALE
        self.assertGreater(after.max(), 0)
        self.assertTrue(np.all(after <= before))


if __name__ == "__main__":
    unittest.main(argv=["test_skin_balance"])
