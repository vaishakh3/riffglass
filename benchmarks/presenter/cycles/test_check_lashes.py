"""Exercise the sampled lash check without Blender or SDK captures."""

from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_lashes import STEPS, _chords, _check


class LashCheck(unittest.TestCase):
    # Deliberately asymmetric to catch the wrong triangle orientation and
    # broad phases that use just the closest vertex.
    plane = np.array([[[-10.0, -1.0, 0.0], [12.0, -1.0, 0.0], [8.0, 10.0, 0.0]]])

    @staticmethod
    def shaft(z):
        p = np.zeros((1, len(z), 3))
        p[0, :, 2] = z
        return p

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
