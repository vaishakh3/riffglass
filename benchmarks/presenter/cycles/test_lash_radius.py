"""Finite cross sections against moving skin and eye triangles, in mm."""

from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_lashes import _check, _chords, _hits, _radius
from check_lash_radius import _closest, _disk_gap, _spans


class LashRadiusTest(unittest.TestCase):
    skin = np.array([[[-2.0, -1, 0], [2.0, -1, 0], [0.5, 2, 0]]])
    globe = skin - [0, 0, 1]
    points = np.array([[[0, 0, -0.046], [0.1, 0, 0.1], [0.2, 0, 0.1], [0.3, 0, 0.1]]])

    def test_skin_exit_and_globe_inside_first_span(self):
        radii = np.full((1, 4), 0.03)
        _check(_chords(self.points), self.skin, self.globe, 1)
        _radius(self.points, radii, self.skin, self.globe, 1)
        # Offset the eye from the centre line to catch a radius-only graze.
        globe = np.array([[[-0.1, 0.02, -0.1], [0.15, 0.02, -0.1], [0.05, 0.02, 0.04]]])
        _check(_chords(self.points), self.skin, globe, 1)
        with self.assertRaisesRegex(ValueError, r"control 0\..*globe.*sampled radial overlap"):
            _radius(self.points, radii, self.skin, globe, 1)

    def test_cubic_radius_overshoot_and_clearance_margin(self):
        pts = self.points.copy()
        pts[:, :, 2] = 0.1
        # The inner Bézier handles reach 0.099 mm. The actual maximum is
        # 0.09675 mm, so refining the coarse hull proves a safe clearance.
        _radius(pts, np.array([[0.036, 0.09, 0.09, 0.036]]), self.skin, self.globe, 1)
        # Every radius at an authored control is below 0.1 mm, but the
        # interpolated radius reaches 0.101875 between controls 1 and 2.
        with self.assertRaisesRegex(ValueError, "Frame 2, lash 0, control 1.*skin.*radial overlap"):
            _radius(pts, np.array([[0.04, 0.095, 0.095, 0.04]]), self.skin, self.globe, 2)
        with self.assertRaisesRegex(ValueError, "could not establish"):
            _radius(pts, np.full((1, 4), 0.099), self.skin, self.globe, 3)

    def test_disk_plane_and_edge_contacts(self):
        origin = np.array([0.0, 0.0, 0.1, 0.04])
        tri = self.skin[0] + [0, 0, 0.07]
        self.assertAlmostEqual(_disk_gap(origin, [1, 0, 0], tri), -0.01)
        # A nearby triangle can lie in the bounding sphere but outside
        # the perpendicular disk. A coplanar triangle can contain its centre.
        self.assertEqual(_disk_gap(origin, [0, 0, 1], tri), np.inf)
        self.assertAlmostEqual(_disk_gap(origin, [0, 0, 1], self.skin[0] + origin[:3]), -0.04)
        edge = np.array([[-0.1, 0.01, 0.1], [0.1, 0.01, 0.1], [0.0, 0.06, 0.1]])
        self.assertAlmostEqual(_disk_gap(origin, [1, 0, 0], edge), -0.03)
        np.testing.assert_allclose(_closest(origin[None, :3], edge[None]), [[0.0, 0.01, 0.1]])

    def test_shared_candidates_retain_buried_roots(self):
        p = np.repeat(self.points, 2, axis=0)
        p[1, :, 0] += 1
        skin = np.concatenate((self.skin, self.skin + [1, 0, 0]))
        globe = self.globe.copy()
        lines = _chords(p)
        candidates = _radius(p, np.full((2, 4), 0.03), skin, globe, 0)
        for triangles, pairs in zip((skin, globe), candidates):
            expected = _hits(lines, triangles)
            observed = _hits(lines, triangles, pairs)
            np.testing.assert_array_equal(observed, expected)
        # Root span 0 is excluded only from the thickness test.
        self.assertTrue(_hits(lines, skin, candidates[0])[1].any(axis=1).all())

    def test_invalid_or_misaligned_radius(self):
        for r in ([[0.1, 0.1]], [[0.1, np.nan, 0.1, 0.1]], [[0.1, -0.01, 0.01, 0.01]]):
            with self.assertRaises(ValueError):
                _spans(self.points, np.array(r))


if __name__ == "__main__":
    unittest.main()
