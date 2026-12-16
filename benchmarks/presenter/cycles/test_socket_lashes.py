"""Check eyelash contact and coverage when the two canthi change position."""

from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from lashes import _Row


class LashRowTest(unittest.TestCase):
    def test_upper_fan_preserves_roots_length_and_lower_groom(self):
        v = np.array([[-0.06, 0.70, 0.13], [0.06, 0.70, 0.13], [0.06, 0.78, 0.13], [-0.06, 0.78, 0.13]])
        tri = np.array([[0, 1, 2], [0, 2, 3]])
        turn = np.array([[0.8, 0, 0.6], [0, 1, 0], [-0.6, 0, 0.8]])
        for side in (-1, 1):
            seam = np.array([[side * x, 0.727, 0.13] for x in np.linspace(0.016, 0.043, 15)])
            args = v, tri, seam, side
            old_rng = np.random.default_rng(630521)
            new_rng = np.random.default_rng(630521)
            for upper in (True, False):
                old = _Row(*args, upper, old_rng, sockets=True)
                new = _Row(*args, upper, new_rng, sockets=True, lash_fan=True)
                for key in ("faces", "weights", "layer", "angle", "curl", "length", "radius", "pigment"):
                    np.testing.assert_array_equal(getattr(new, key), getattr(old, key))
                for blink in (0, 0.5, 1):
                    a = old.curves(v @ turn.T, turn, blink)
                    b = new.curves(v @ turn.T, turn, blink)
                    np.testing.assert_array_equal(a[:, 0], b[:, 0])
                    np.testing.assert_array_equal(a[:, :, 1], b[:, :, 1])
                    arc = np.linalg.norm(np.diff(b, axis=1), axis=-1).sum(1)
                    np.testing.assert_allclose(arc, new.length, atol=1e-12)
                    if upper:
                        self.assertGreater(abs(a - b).max(), 0.0001)
                        self.assertLess(abs(a - b).max(), 0.0015)
                    else:
                        np.testing.assert_array_equal(a, b)
                if upper:
                    # Retain a strong temporal sweep while reducing abrupt
                    # variations between neighbouring follicle directions.
                    self.assertGreater(side * (new.fan[-1] - new.fan[0]), 0.8)
                    self.assertLess(np.std(np.diff(new.fan)), 0.7 * np.std(np.diff(old.fan)))
                    self.assertGreater(np.std(np.diff(new.fan)), 0)
            self.assertEqual(old_rng.random(), new_rng.random())

    def test_shift_and_stretch(self):
        v = np.array([[-0.06, 0.70, 0.13], [0.06, 0.70, 0.13], [0.06, 0.78, 0.13], [-0.06, 0.78, 0.13]])
        tri = np.array([[0, 1, 2], [0, 2, 3]])
        for side in (-1, 1):
            for upper in (False, True):
                roots = []
                for inner, width in ((0.015, 0.028), (0.017, 0.026)):
                    seam = np.array(
                        [[side * x, 0.727, 0.13] for x in np.linspace(inner, inner + width, 12)]
                    )
                    row = _Row(v, tri, seam, side, upper, np.random.default_rng(990), sockets=True)
                    x = side * row.curves(v, np.eye(3), 0)[:, 0, 0]
                    roots.append((x - inner) / width)
                    posed = v + [0, -0.004, 0.0002]
                    expected = np.einsum("ij,ijk->ik", row.weights, posed[row.faces])
                    np.testing.assert_allclose(
                        row.curves(posed, np.eye(3), 1)[:, 0], expected - [0, 0, 0.000046], atol=1e-12
                    )
                np.testing.assert_allclose(*roots, atol=1e-12)
                self.assertGreater(roots[0].min(), 0.15 if upper else 0.41)
                self.assertLess(roots[0].min(), 0.19 if upper else 0.47)
                self.assertGreater(roots[0].max(), 0.89)
                self.assertLess(roots[0].max(), 0.97)


if __name__ == "__main__":
    unittest.main()
