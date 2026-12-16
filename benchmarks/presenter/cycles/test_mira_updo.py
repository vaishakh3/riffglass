"""Test Mira's planted, raised strands on a small fitted scalp, without Blender."""

import unittest

import numpy as np

from cycles_hair import _hairline_turns, _interlace


class UpdoTests(unittest.TestCase):
    def setUp(self):
        # Each guide starts just behind the local plane of the skin.
        self.up = np.array([0.0, -0.8, 0.6])
        self.origin = np.array([0.022, -0.123, 0.794])
        self.skin = self.origin + self.up * 0.0015
        a, b = np.array([0.12, 0, 0]), np.array([0, 0.072, 0.096])
        self.triangles = self.skin + np.array([[-a - b, a - b, a + b], [-a - b, a + b, -a + b]])
        u = np.linspace(0.0, 0.074, 28)[:, None]
        t = np.linspace(0.0, 0.104, 30)[None, :]
        self.batches = [None] * 4
        for index, side in ((0, -1), (3, 1)):
            offset = np.stack(np.broadcast_arrays(side * u, 0.6 * t, 0.8 * t), axis=2)
            grid = np.concatenate([self.origin + offset, np.broadcast_to(self.up, offset.shape)], axis=2)
            self.batches[index] = grid, 0, None

    def assert_planted(self, group):
        p, radius, melanin = group
        self.assertGreater(len(p), 20)
        self.assertEqual(p.shape, radius.shape + (3,))
        self.assertEqual(melanin.shape, (len(p),))
        self.assertTrue(np.isfinite(p).all())
        self.assertTrue(((0 < radius) & (radius < 0.00006)).all())
        self.assertTrue((radius[:, -1] < 0.1 * radius[:, 4]).all())
        self.assertTrue(((0 < melanin) & (melanin < 1)).all())
        depth = (p[:, 0] - self.skin) @ self.up
        self.assertTrue(((depth < 0) & (depth > -0.00055)).all())
        self.assertEqual(len(np.unique(p[:, 0], axis=0)), len(p))
        d = np.diff(p, axis=1)
        self.assertTrue(((d[:, :-1] * d[:, 1:]).sum(2) > 0).all())

    def test_hairline_both_sides(self):
        banks = list(_hairline_turns(self.batches, self.triangles, np.random.default_rng(17), 0.3))
        self.assertEqual(len(banks), 2)
        for group in banks:
            self.assert_planted(group)
            self.assertTrue((((group[0][:, 1:] - self.skin) @ self.up) > 0.0).all())

    def test_raised_group_reproducibility(self):
        def sample():
            return next(_interlace(self.batches, self.triangles, np.random.default_rng(82), 0.45))

        group = sample()
        self.assert_planted(group)
        self.assertGreater(np.median((group[0][:, 12] - self.skin) @ self.up), 0.002)
        for a, b in zip(group, sample()):
            np.testing.assert_array_equal(a, b)


if __name__ == "__main__":
    unittest.main()
