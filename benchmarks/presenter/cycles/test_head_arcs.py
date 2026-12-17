"""A conservative surface bound may tighten, while every key interval still counts."""

import unittest

import numpy as np

from check_clearance import _recheck_pairs
from clearance import MARGIN, PAD, check_pair, mesh


class HeadArcs(unittest.TestCase):
    tri = np.asarray([[0, 1, 2]])
    base = np.asarray([[0.0, 0, 0], [1.0, 0, 0], [0, 1.0, 0]])
    pairs = np.asarray([[0, 0]])

    def test_refine_the_bound_with_a_shared_endpoint(self):
        # Two flat triangles with a 0.1 mm gap. One surface has an uncertainty
        # proportional to the number of intervals covered by its motion bound.
        clock = np.arange(130)
        windows = []

        def section(cut):
            keys = clock[cut]
            windows.append((keys[0], keys[-1]))
            radius = 0.001 * (keys[-1] - keys[0])
            return (
                mesh(self.base[:, None], self.tri, np.full(3, radius + PAD)),
                mesh((self.base + [0, 0, 0.1])[:, None], self.tri, np.full(3, PAD)),
                np.ones((len(keys), 1)),
            )

        left, right, weights = section(slice(None))
        self.assertIsNotNone(check_pair(left, right, self.pairs, weights))
        self.assertIsNone(_recheck_pairs(len(clock), self.pairs, section))
        self.assertEqual(windows[1:], [(0, 64), (64, 128), (128, 129)])

    def test_strict_margin_and_exact_key_indices(self):
        # A sign change in any interval crosses the opposite triangle.
        up = np.broadcast_to([0, 0, 1], self.base.shape)
        fixed = mesh(np.stack((self.base, up * 0), 1), self.tri)
        moving = mesh(np.stack((self.base, up), 1), self.tri)

        def check(y):
            def section(cut):
                return fixed, moving, np.column_stack((np.ones(len(y[cut])), y[cut]))

            return _recheck_pairs(len(y), self.pairs, section, width=3)

        for i in range(7):
            values = np.ones(8)
            values[i + 1 :] = -1
            self.assertEqual(check(values).key, i)
        self.assertEqual(check(np.array([1, 1, 1, 1, MARGIN, 1, 1])).key, 3)
        self.assertIsNone(check(np.array([1, 1, 1, 1, MARGIN + 0.001, 1, 1])))

        with self.assertRaisesRegex(ValueError, "Invalid clearance window"):
            check(np.ones(1))
        with self.assertRaisesRegex(ValueError, "Incomplete clearance"):
            _recheck_pairs(8, self.pairs, lambda cut: (fixed, moving, np.ones((3, 2))))
