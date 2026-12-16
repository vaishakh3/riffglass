"""Exercise the sampled lash check without Blender or SDK captures."""

from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_lashes import STEPS, _chords, _check, _hits, _inspection, _times, check
from lashes import _Row


class LashCheck(unittest.TestCase):
    # Deliberately asymmetric to catch the wrong triangle orientation and
    # broad phases that use just the closest vertex.
    plane = np.array([[[-10.0, -1.0, 0.0], [12.0, -1.0, 0.0], [8.0, 10.0, 0.0]]])

    @staticmethod
    def shaft(z):
        p = np.zeros((1, len(z), 3))
        p[0, :, 2] = z
        return p

    def test_inner_lower_lash_clears_the_other_lid(self):
        # Two triangles on Mara's upper lid at frame 43.32 of "We were
        # really early.", in mm relative to the first lower root on +X.
        # The old curve crossed both triangles between control 2 and 3.
        fold = np.array(
            [
                [-1.941, -0.021, -0.427],
                [0.025, 0.025, 0.081],
                [0.016, -0.482, 0.421],
                [-1.933, -0.303, -0.077],
            ]
        )
        v = np.array([[-0.06, 0.70, 0.13], [0.06, 0.70, 0.13], [0.06, 0.78, 0.13], [-0.06, 0.78, 0.13]])
        tri = np.array([[0, 1, 2], [0, 2, 3]])
        rng, brush = [np.random.default_rng(n) for n in (630521, 630540)]
        for side in (-1, 1):
            seam = np.array([[side * x, 0.727, 0.13] for x in np.linspace(0.015, 0.042, 15)])
            for upper in (True, False):
                row = _Row(v, tri, seam, side, upper, rng, sockets=True, lash_fan=True, portrait_rng=brush)
        p = row.curves(v, np.eye(3), 1)[:1]
        curve = _chords(1000 * (p - p[:, :1]))
        self.assertEqual(_hits(curve, fold[tri])[0].sum(), 0)
        # Both triangles approach closest near the second control. The
        # shaft can graze them even when the centre line never crosses.
        a, b, c = fold[tri].transpose(1, 0, 2)
        norm = np.cross(b - a, c - a)
        norm /= np.linalg.norm(norm, axis=1, keepdims=True)
        distance = np.sum((curve[0, 2 * STEPS] - a) * norm, axis=1)
        self.assertTrue(np.all(distance > row.radius[0, 2] * 1000))

    def test_deep_fibres_clear_their_radius_on_a_steep_fold(self):
        # The slope half a millimetre below Simone's eyelid increases
        # between the fitted rest pose and the full blink.
        v = np.array([[-0.06, 0.70, 0.13], [0.06, 0.70, 0.13], [0.06, 0.78, 0.13], [-0.06, 0.78, 0.13]])
        tri = np.array([[0, 1, 2], [0, 2, 3]])
        rest, blink = v.copy(), v.copy()
        rest[:, 2] -= (v[:, 1] - 0.727) * np.tan(np.deg2rad(25))
        angle = np.deg2rad(33)
        blink[:, 2] -= (v[:, 1] - 0.727) * np.tan(angle)
        rng, brush = [np.random.default_rng(n) for n in (630521, 630540)]
        for side in (-1, 1):
            seam = np.array([[side * x, 0.727, 0.13] for x in np.linspace(0.015, 0.042, 15)])
            for upper in (True, False):
                row = _Row(rest, tri, seam, side, upper, rng, sockets=True, lash_fan=True, portrait_rng=brush)
            p = row.curves(blink, np.eye(3), 1)
            medial = (np.abs(p[:, 0, 0]) < 0.031) & (row.layer == 1)
            self.assertGreater(medial.sum(), 3)
            normal = np.array([0.0, np.sin(angle), np.cos(angle)])
            clearance = (p[medial, 1] - [0.0, 0.727, 0.13]) @ normal
            self.assertTrue(np.all(clearance > row.radius[medial, 1]))

    def test_shutter_keys_and_display_use_one_timeline(self):
        frames = 120
        grid = np.arange(frames + 1)
        grid = np.sort(np.r_[grid, 12 + 1 / 6, 43.32])
        src = SimpleNamespace(frames=frames, fps=24, grid=(grid / 24).astype(np.float32))
        np.testing.assert_array_equal(_times(src, False, 1), np.arange(frames))
        shutter = _times(src, False, 3)
        self.assertEqual(len(shutter), 358)
        self.assertAlmostEqual(shutter[1], 1 / 6)
        self.assertAlmostEqual(shutter[-2], 119 - 1 / 6)
        joint = _times(src, True, 3)
        self.assertEqual(len(joint), 359)
        self.assertTrue((np.diff(joint) > 0).all())
        self.assertTrue((np.abs(joint - 43.32) < 1e-5).any())
        self.assertLessEqual(joint[-1], 119 + 1e-5)
        self.assertEqual(len(_times(src, False, 4)), 596)
        with self.assertRaises(ValueError):
            _times(src, False, 2)

    def test_inspection_poses_are_not_film_samples(self):
        from unittest.mock import patch

        from source_view import POSES

        with self.assertRaisesRegex(ValueError, "requires --source-view"):
            check(None, None, source_fixate=True)
        for flags in (dict(keys=True), dict(taps=3)):
            with self.assertRaisesRegex(ValueError, "Independent portrait poses"):
                check(None, None, source_view=Path("identity"), **flags)
        for fixate in (False, True):
            with patch("source_view.Inspection") as inspect:
                _inspection(None, {}, Path("project"), Path("identity"), fixate)
            cfg = inspect.call_args.args[-1]
            self.assertEqual(cfg.source_pose, list(POSES))
            self.assertEqual(cfg.source_fixate, fixate)
            self.assertTrue(cfg.source_smooth)
            self.assertEqual(cfg.source_view, Path("identity"))

    def test_control_stations_and_outward_exit(self):
        p = self.shaft([-0.046, 0.23, 0.61, 1.05])
        curve = _chords(p)
        np.testing.assert_array_equal(curve[:, ::STEPS], p)
        eye = self.plane - [0.0, 0.0, 1.0]
        _check(curve, self.plane, eye, 0)
        # Also exercise the full broad phase after a change of orientation.
        turn = np.array([[0.0, 1.0, 0.0], [0.0, 0.0, 1.0], [1.0, 0.0, 0.0]])
        _check(curve @ turn, self.plane @ turn, eye @ turn, 0)
        with self.assertRaisesRegex(ValueError, "0 outward"):
            _check(curve, self.plane[:, ::-1], eye, 0)

    def test_root_failure_reentry_and_globe(self):
        skin = self.plane
        globe = self.plane - [0.0, 0.0, 0.35]
        for z in ([0.1, 0.2, 0.5], [-0.1, -0.2, 0.5], [-0.1, 0.1, -0.2]):
            with self.assertRaisesRegex(ValueError, "Frame 54.2, lash 0"):
                _check(_chords(self.shaft(z)), skin, globe, 54.2)
        # Positive control points can dip back into skin between stations.
        curve = _chords(self.shaft([-0.046, 0.02, 0.02, 1.0]))
        with self.assertRaisesRegex(ValueError, "2 later"):
            _check(curve, skin, globe, 1)
        with self.assertRaisesRegex(ValueError, "1 globe"):
            _check(_chords(self.shaft([-0.4, 0.1, 0.5])), skin, globe, 1)
        with self.assertRaisesRegex(ValueError, "Nonfinite"):
            _check(_chords(self.shaft([-0.1, np.nan, 1.0])), skin, globe, 1)


if __name__ == "__main__":
    unittest.main()
