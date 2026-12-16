"""Regression tests for both optional native identity sculpts."""
import unittest

import numpy as np

from cast import CAST
from head import SOURCE, expressions, neutral
from structure import sculpt


def _fit(head):
    # Radial crown samples in hair._Parting for both styles.
    p = np.array(list(head.values())) - (head[882] + [0, -0.895, 0.032])
    x, y, z = p.T
    r = np.linalg.norm(p / [0.70, 0.90, 0.92], axis=1)
    mask = (
        (y > 0.145)
        | ((y > -0.18) & (abs(x) > 0.56) & (z > 0.115))
        | ((y > -0.88) & (z < -0.302))
        | ((y > -0.145) & (abs(x) < 0.72) & (z < -0.132))
    )
    return p[mask & ((r > 0.84) | (y < -0.38)) & (r < 1.22)]


class StructureTests(unittest.TestCase):
    def test_anchors_and_winding(self):
        pins = set(SOURCE["neck"]) | {882, 521, 524, 436, 7196, 558, 575, 592}
        for k in ("r-eye", "l-eye", "mouth"):
            pins.update(i for row in SOURCE["rings"][k] for i in row)
            pins.update(i for j in SOURCE["regions"][k] for i, _ in SOURCE["f"][j])
        jaw, chin, ala = {}, {}, {}
        for name, actor in CAST.items():
            with self.subTest(performer=name):
                original = neutral(actor=actor, refine=True)
                saved = np.array(list(original.values()))
                moved = sculpt(original, SOURCE, name)
                self.assertEqual(list(original), list(moved))
                np.testing.assert_array_equal(saved, np.array(list(original.values())))
                np.testing.assert_array_equal(_fit(original), _fit(moved))
                offsets = np.linalg.norm(np.array(list(moved.values())) - saved, axis=1) * 100
                self.assertGreater(offsets.max(), 2.5)
                self.assertLess(offsets.max(), 6.0)
                self.assertTrue(np.all(offsets[(saved[:, 1] <= 6.27) | (saved[:, 1] >= 7.32)] == 0))
                order = {i: j for j, i in enumerate(original)}
                tri = np.array([[order[i] for i, _ in row] for row in SOURCE["f"]])
                tri = tri[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
                held = [order[i] for i in pins]
                before = dict(rest=original, **expressions(original))
                after = dict(rest=moved, **expressions(moved))
                self.assertEqual(before.keys(), after.keys())

                def normals(p):
                    a, b, c = p[tri].transpose(1, 0, 2)
                    return np.cross(b - a, c - a)

                for tag in before:
                    p, q = (np.array([h[tag][i] for i in original]) for h in (before, after))
                    np.testing.assert_array_equal(p[held], q[held])
                    n, m = normals(p), normals(q)
                    size = np.linalg.norm(n, axis=1)
                    final = np.linalg.norm(m, axis=1)
                    self.assertTrue(np.all(np.isfinite(final) & (final > 0)))
                    self.assertGreater(np.min(np.sum(n * m, axis=1) / (size * final)), 0.85)
                    self.assertGreater(np.min(final / size), 0.65)
                    self.assertLess(np.max(final / size), 1.60)
                jaw[name] = 100 * (moved[7598][0] - moved[896][0])
                chin[name] = 100 * (moved[521][1] - moved[5297][1])
                ala[name] = 100 * (moved[11711][0] - moved[5096][0])
        self.assertGreater(jaw["ines"] - jaw["mira"], 10)
        self.assertGreater(chin["mira"] - chin["ines"], 4)
        self.assertGreater(ala["ines"] - ala["mira"], 5)

    def test_unknown_identity(self):
        with self.assertRaises(ValueError):
            sculpt({}, {}, "unknown")


if __name__ == "__main__":
    unittest.main()
