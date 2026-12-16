"""Geometry tests for the F section. No chart library or captured GLB needed."""
import unittest

import numpy as np

from lip_section import compare, section


class Section(unittest.TestCase):
    def test_parallel_separation_and_contact(self):
        a = np.array([[[-2., 0., -1.], [2., 0., -1.], [0., 0., 2.]]])
        b = np.array([[[-.2, -2., 0.], [.2, 2., 0.], [.2, -2., 0.]]])
        self.assertEqual(compare(a, b), {"gapMm": 0., "intersectingPairs": 1})
        self.assertEqual(compare(a, a + [0., .25, 0.]), {"gapMm": .25, "intersectingPairs": 0})
        # Both vertices and edges matter. The nearest vertex pair is farther away.
        self.assertAlmostEqual(compare(a, b + [0., 2.12, 0.])["gapMm"], .12)
        self.assertEqual(compare(a, np.vstack((b, b + [1., 0., 0.])))["intersectingPairs"], 2)

    def test_section_retains_depth_and_height(self):
        p = np.array([[-1., 0., 3.], [1., 2., 3.], [1., 0., 5.], [3., 5., 6.]])
        t = np.array([[0, 1, 2], [1, 2, 3]])
        lines = section(p, t, 0)
        self.assertEqual(lines.shape, (1, 2, 2))
        np.testing.assert_allclose(sorted(lines[0].tolist()), [[3., 1.], [4., 0.]])
