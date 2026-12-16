"""Protect apertures near the cheek silhouette on a moving camera."""

import unittest
import numpy as np

from contact import _silhouette


class SilhouetteTests(unittest.TestCase):
    def test_keep_interior_holes_and_every_oral_hit(self):
        hit = np.zeros((25, 30), dtype=np.int8)
        hit[:2, :5] = -1
        hit[5:8, 2:5] = -1
        hit[0, 1:5] = [1, 2, 3, 4]
        lips = np.array([[12, 7], [18, 13]])
        background = _silhouette(hit, lips, 2)
        expected = np.zeros_like(hit, dtype=bool)
        expected[1, :5] = expected[0, 0] = True
        np.testing.assert_array_equal(background, expected)

    def test_never_ignore_a_miss_on_the_lips_or_padding(self):
        hit = np.zeros((25, 30), dtype=np.int8)
        hit[9, :13] = -1
        hit[12, 13:] = -1
        hit[0:9, 15] = -1
        lips = np.array([[12, 7], [18, 13]])
        background = _silhouette(hit, lips, 2)
        expected = np.zeros_like(hit, dtype=bool)
        expected[9, :10] = expected[12, 21:] = expected[:5, 15] = True
        np.testing.assert_array_equal(background, expected)

    def test_protect_subpixel_bounds_on_an_oblique_face(self):
        hit = np.full((80, 120), -1, dtype=np.int8)
        lips = np.array([[14.2, 13.9], [80.1, 55.0], [103.5, 19.6]])
        background = _silhouette(hit, lips, 8)
        keep = np.zeros_like(hit, dtype=bool)
        keep[6:64, 7:112] = True
        np.testing.assert_array_equal(~background, keep)
