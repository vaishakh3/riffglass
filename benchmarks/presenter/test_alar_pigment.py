"""Check the optional nostril tint against both independent portrait shapes."""

import unittest

import numpy as np

from alar_roll import fit
from cast import CAST
from complexion import _lining, face, samples
from head import SOURCE, neutral
from nasal_shape import sculpt as nose


class AlarPigmentTests(unittest.TestCase):
    def test_lining(self):
        # A duplicate at a UV seam must receive the same tint on both sides.
        self.assertEqual(_lining([396, 349, 386, 396]), [1.0, 0.19, 0.78, 1.0])
        controls = [i for i, *_ in SOURCE["v"]]
        layer = np.array(_lining(controls))
        self.assertEqual(np.count_nonzero(layer), 60)
        for level, count in [(0.19, 24), (0.78, 24), (1.0, 12)]:
            self.assertEqual(np.count_nonzero(layer == level), count)
        for name in ("mouth", "r-eye", "l-eye"):
            self.assertFalse(any(_lining([i for row in SOURCE["rings"][name] for i in row])))

    def test_paint(self):
        quads = [SOURCE["f"][i] for i in SOURCE["regions"]["skin"]]
        ids = [i for i, j in dict.fromkeys((i, j) for row in quads for i, j in row)]
        for name, actor in CAST.items():
            with self.subTest(performer=name):
                tissue = name == "ines"
                h = nose(neutral(actor=actor, refine=tissue), SOURCE, name)
                h, _ = fit(h, {}, SOURCE, name)
                old = face(h, {}, actor=actor, tissue=tissue)[0]
                new = face(h, {}, actor=actor, tissue=tissue, alar_roll=True)[0]
                for key in ("normalMap", "surface", "positions", "uv", "triangles"):
                    np.testing.assert_array_equal(old[key], new[key])
                attr = np.column_stack(([h[i] for i in ids], _lining(ids)))
                x, y, z, lining = samples(new["uv"], new["triangles"], attr)
                changes = new["texture"].astype(float) - old["texture"]
                keep = (z <= 1.30) | (abs(x) >= 0.27) | (abs(y - 6.94) >= 0.14)
                np.testing.assert_array_equal(changes[keep], 0)
                for side in (x < 0, x > 0):
                    inside = side & (lining > 0.5)
                    self.assertGreater(inside.sum(), 40)
                    self.assertLess(changes[inside].mean(), -5)
                ridge = (lining == 0) & (abs(x) < 0.125) & (y > 6.93) & (y < 6.98) & (z > 1.53)
                self.assertGreater(ridge.sum(), 60)
                self.assertGreater(changes[ridge].mean(), 1)


if __name__ == "__main__":
    unittest.main()
