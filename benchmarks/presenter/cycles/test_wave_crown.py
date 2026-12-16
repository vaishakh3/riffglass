"""Coverage for raised waves and parted roots in the Ines portrait."""

import unittest

import numpy as np

from cycles_wave import _LEFT, _RIGHT, _float_locks, _part_line


class CrownTests(unittest.TestCase):
    def setUp(self):
        # Local patch of brow: forward is negative Y in Blender coordinates.
        u = np.linspace(-0.012, 0.012, 9)[:, None]
        t = np.linspace(0, 0.05, 17)[None, :]
        x, y = np.broadcast_arrays(0.024 + u, -0.125 + 0.6 * t)
        z = 0.796 + 0.8 * t + 0 * x
        self.grid = np.stack([x, y, z, 0 * x, 0 * x - 0.8, 0 * x + 0.6], axis=2)
        normal = np.array([0, -0.8, 0.6])
        origin = np.array([0.024, -0.125, 0.796]) + normal * 0.00075
        a, b = np.array([0.08, 0, 0]), np.array([0, 0.048, 0.064])
        self.patch = origin + np.array([[-a - b, a - b, a + b], [-a - b, a + b, -a + b]])
        self.surface = origin
        self.normal = normal

    def check_shape(self, sample):
        xyz, radius, pigment = sample
        self.assertGreater(len(xyz), 50)
        self.assertEqual(xyz.shape, radius.shape + (3,))
        self.assertEqual(pigment.shape, (len(xyz),))
        self.assertTrue(np.isfinite(xyz).all())
        self.assertTrue(((0 < radius) & (radius < 0.00006)).all())
        self.assertTrue(((0 < pigment) & (pigment < 1)).all())
        self.assertTrue((radius[:, -1] < radius[:, 3]).all())
        offset = (xyz[:, 0] - self.surface) @ self.normal
        self.assertTrue(((offset < 0) & (offset > -0.0007)).all())

    def test_part(self):
        a = _part_line(self.grid, self.patch, True, 140, np.random.default_rng(304))
        b = _part_line(self.grid, self.patch, True, 140, np.random.default_rng(304))
        self.check_shape(a)
        for x, y in zip(a, b):
            np.testing.assert_array_equal(x, y)

    def test_two_distinct_sweeps(self):
        peaks = []
        for left, shapes, sign in [(True, _LEFT, -1), (False, _RIGHT, 1)]:
            sample = _float_locks(self.grid, shapes, 0.09, np.random.default_rng(782), self.patch, left)
            self.check_shape(sample)
            points, _, pigment = sample
            self.assertGreater(sign * np.median(points[:, -1, 0]), 0.041)
            self.assertGreater(np.ptp(pigment), 0.24)
            # Long and short groups overlap the temple bend without ending
            # in one level band. A lower right crest follows the smaller part.
            tips = points[:, -1, 2]
            self.assertLess(np.percentile(tips, 20), 0.712)
            self.assertGreater(np.ptp(tips), 0.055)
            peaks.append(np.percentile(points[:, :, 2].max(1), 95))
        self.assertGreater(peaks[0] - peaks[1], 0.007)


if __name__ == "__main__":
    unittest.main()
