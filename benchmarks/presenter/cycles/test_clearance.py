"""Continuous clearance regressions independent of Blender and SDK captures."""

import unittest

import numpy as np

from clearance import MARGIN, boxes, check_pair, mesh, near
from crown_check import _deformation, _distance, _shells


class Clearance(unittest.TestCase):
    triangle = np.asarray([[0, 1, 2]])
    base = np.asarray([[0.0, 0, 0], [1.0, 0, 0], [0, 1.0, 0]])

    def check(self, left, right, weights):
        pairs = near(boxes(left, weights), boxes(right, weights), MARGIN)
        return check_pair(left, right, pairs, weights)

    def trial(self, start, end, radius=0.0, keys=(0.0, 0.1, 0.4, 1.0)):
        p = self.base
        q = p + [0, 0, start]
        delta = np.zeros_like(p)
        left = mesh(np.stack((p, delta), 1), self.triangle, np.full(3, radius))
        delta[:, 2] = end - start
        right = mesh(np.stack((q, delta), 1), self.triangle)
        return self.check(left, right, np.column_stack((np.ones(len(keys)), keys)))

    def test_crossing_between_keys(self):
        witness = self.trial(1, -1)
        self.assertIsNotNone(witness)
        self.assertEqual(witness.key, 2)
        self.assertIsNotNone(self.trial(1, -1, keys=(0, 1)))

    def test_authored_excursion_with_equal_endpoints(self):
        self.assertIsNotNone(self.trial(0.2, -0.3, keys=(0, 1, 0)))
        self.assertIsNone(self.trial(0.2, -0.3, keys=(0, 0.2, 0)))

    def test_strict_margin_and_uncertainty(self):
        self.assertIsNone(self.trial(0.015, 0.019))
        self.assertIsNotNone(self.trial(0.015, 0.019, 0.006))
        self.assertIsNotNone(self.trial(0.01, 0.01, keys=(0,)))
        self.assertIsNone(self.trial(-0.5, -3.0))

    def test_coplanar_diagonal(self):
        left = mesh(self.base[:, None, :], self.triangle)
        far = mesh((1 - self.base)[:, None, :] * [1, 1, 0] + [0.1, 0.1, 0], self.triangle)
        self.assertIsNone(self.check(left, far, np.ones((1, 1))))
        touch = mesh((1 - self.base)[:, None, :] * [1, 1, 0], self.triangle)
        self.assertIsNotNone(self.check(left, touch, np.ones((1, 1))))

    def test_same_translation_cannot_close_a_gap(self):
        motion = np.zeros_like(self.base) + [0, 0, 3.0]
        a = mesh(np.stack((self.base, motion), 1), self.triangle)
        b = mesh(np.stack((self.base + [0, 0, 0.026], motion), 1), self.triangle)
        keys = np.linspace(0, 1, 33)
        self.assertIsNone(self.check(a, b, np.column_stack((np.ones(len(keys)), keys))))

    def test_invalid_inputs_fail_closed(self):
        for radius in (np.nan, np.inf, -0.01):
            with self.assertRaises(ValueError):
                self.trial(0.01, 0.01, radius)
        for key in (np.nan, np.inf):
            with self.assertRaises(ValueError):
                self.trial(0.1, 0.2, keys=(0, key))


class Crowns(unittest.TestCase):
    def test_reversed_or_missing_face(self):
        tetra = np.asarray([[0, 1, 2], [0, 3, 1], [2, 1, 3], [2, 3, 0]])
        self.assertEqual(len(list(_shells(tetra, 4))), 1)
        with self.assertRaises(ValueError):
            list(_shells(tetra[:-1], 4))
        tetra[0] = tetra[0, ::-1]
        with self.assertRaises(ValueError):
            list(_shells(tetra, 4))

    def test_face_and_skew_edge_distances(self):
        p = Clearance.base[None, :, :]
        self.assertAlmostEqual(_distance(p, p * 0.5 + [0, 0, 0.12]), 0.12)
        a = np.array([[[-1.0, 0, 0], [1.0, 0, 0], [0, 0, -1]]])
        b = np.array([[[0, -1.0, 0.25], [0, 1.0, 0.25], [0, 0, 0.5]]])
        self.assertAlmostEqual(_distance(a, b), 0.25)

    def test_detached_tooth_breaks_affine_enclosure(self):
        p = np.array([[0.0, 0, 0], *np.eye(3), [1.0, 1, 1]])
        motion = np.ones_like(p)
        weights = np.array([[1, 0], [1, 1]])
        stretch, _ = _deformation(np.stack((p, motion), 1), weights)
        self.assertAlmostEqual(stretch, 0.0)
        motion[0, 0] += 0.02
        with self.assertRaises(ValueError):
            _deformation(np.stack((p, motion), 1), weights)


if __name__ == "__main__":
    unittest.main()
