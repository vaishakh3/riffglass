"""Conservative joint-pitch bounds without a renderer or external model."""

import unittest

import numpy as np

from check_clearance import _hinge


class LipHinge(unittest.TestCase):
    def test_bounds_cover_rotation_times_changing_shape(self):
        weights = np.array([[1.0, 0], [1, .8], [1, .3], [1, 1]])
        turns = np.deg2rad([0, -12.5, -11, 0])
        q = np.column_stack((np.sin(turns / 2), np.zeros((len(turns), 2)), np.cos(turns / 2)))
        pivot = np.array([0., .652, .130])
        coeff = np.array([
            [[0, .666, .137], [0, -.002, .001]],
            [[.006, .666, .143], [.001, -.004, .002]],
            [[.012, .685, .131], [0, -.002, .002]],
        ])
        share = np.array([1, .45, 0.])
        offset = np.array([0., 1.e-8, 0.])
        keys, basis, error = _hinge(weights, coeff, share, q, pivot, offset)
        self.assertGreater(error[0], 0)
        self.assertEqual(error[-1], 0)
        for i in range(len(weights) - 1):
            for t in np.linspace(0, 1, 51):
                w = np.array([1 - t, t])
                angle = w @ turns[i:i + 2]
                c, s = np.cos(angle), np.sin(angle)
                matrix = np.array([[1., 0, 0], [0, c, -s], [0, s, c]])
                a = np.einsum("k,vkc->vc", w @ weights[i:i + 2], coeff)
                expected = a + share[:, None] * ((a - pivot) @ (matrix - np.eye(3)).T + offset)
                approx = np.einsum("k,vkc->vc", w @ keys[i:i + 2], basis)
                diff = np.linalg.norm(expected - approx, axis=1)
                self.assertTrue((diff <= error + 1e-14).all())
                if t in (0, 1):
                    np.testing.assert_allclose(approx, expected, atol=1e-14, rtol=0)

    def test_reject_unsupported_rotations(self):
        for q in ([0, .01, 0, .99995], [0, 0, 0, -1], [0, 0, 0, .999], [0, 0, 0, np.nan]):
            with self.assertRaisesRegex(ValueError, "pitch"):
                _hinge(np.ones((1, 1)), np.zeros((1, 1, 3)), np.ones(1), np.array([q]),
                       np.zeros(3), np.zeros(3))
