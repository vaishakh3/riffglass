"""The nose pass may reshape the cheeks but must preserve mouth contact and lid anchors."""

import unittest

import numpy as np

from cast import CAST
from head import SOURCE, neutral, expressions
from midface import midface


class MidfaceTests(unittest.TestCase):
    def test_anatomical_limits_and_attachments(self):
        faces = SOURCE["f"]
        protected = {i for ring in SOURCE["rings"]["mouth"] for i in ring}
        protected.update(i for f in SOURCE["regions"]["mouth"] for i, _ in faces[f])
        for actor in CAST.values():
            first = neutral(actor=actor)
            second = neutral(actor=actor, refine=True)
            with self.subTest(actor=actor):
                self.assertEqual(first.keys(), second.keys())
                base, altered = expressions(first), expressions(second)
                self.assertEqual(base.keys(), altered.keys())
                delta = {i: 100 * np.linalg.norm(first[i] - second[i]) for i in first}
                self.assertGreater(max(delta.values()), 0.25)
                self.assertLess(max(delta.values()), 2.0)
                for idx in protected:
                    self.assertEqual(delta[idx], 0)
                for tag in base:
                    for idx in protected:
                        np.testing.assert_array_equal(base[tag][idx], altered[tag][idx])
                self.assertTrue(all(d == 0 for i, d in delta.items() if first[i][1] > 7.18))
                for shape, updated in [(first, second)] + [(base[tag], altered[tag]) for tag in base]:
                    # A turned-over triangle is a local failure even with a tiny displacement.
                    indices = np.array(
                        [
                            (a[0], b[0], c[0])
                            for f in faces
                            for a, b, c in [(f[0], f[j], f[j + 1]) for j in range(1, len(f) - 1)]
                        ]
                    )

                    def normals(mesh):
                        a, b, c = np.array([[mesh[i] for i in row] for row in indices]).transpose(1, 0, 2)
                        return np.cross(b - a, c - a)

                    n0, n1 = normals(shape), normals(updated)
                    self.assertGreater(np.min((n0 * n1).sum(axis=1)), 0)

    def test_disable_and_bound_controls(self):
        src = neutral()
        off = midface(src, SOURCE, tip=0, ala=0, philtrum=0)
        self.assertTrue(all(np.array_equal(off[i], v) for i, v in src.items()))
        for name in ("tip", "ala", "philtrum"):
            for value in (-0.1, 1.1, float("nan")):
                with self.assertRaises(ValueError):
                    midface(src, SOURCE, **{name: value})


if __name__ == "__main__":
    unittest.main()
