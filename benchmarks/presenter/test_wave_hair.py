"""Fast bind-pose checks for the second portrait groom. No Blender required."""

from io import BytesIO
import unittest

import numpy as np

from cast import INES
from head import neutral
from wave_hair import hair
from write_guides import write_guides


class WaveHairTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sections, cls.wisps = hair(neutral(actor=INES))

    def test_budget_and_normals(self):
        for item, name, vertices, faces in (
            (self.sections, "HairSections", 11673, 19816),
            (self.wisps, "HairWisps", 16708, 15316),
        ):
            self.assertEqual(item["name"], name)
            p, f, n = item["positions"], item["triangles"], item["normals"]
            self.assertEqual((len(p), len(f)), (vertices, faces))
            self.assertTrue(np.isfinite(p).all())
            np.testing.assert_allclose(np.linalg.norm(n, axis=1), 1, atol=1e-5)
            a, b, c = np.moveaxis(p[f].astype(float), 1, 0)
            face = np.cross(b - a, c - a)
            self.assertTrue((np.einsum("ij,ikj->ik", face, n[f]) > 0).all())
        self.assertTrue(((self.sections["uv"] >= 0) & (self.sections["uv"] <= 1)).all())
        for key in ("texture", "normalMap"):
            self.assertEqual(self.sections[key].shape, (512, 512, 3))

    def test_part_and_free_ends(self):
        stream = BytesIO()
        write_guides(stream, [self.sections, self.wisps])
        stream.seek(0)
        with np.load(stream, allow_pickle=False) as guides:
            self.assertEqual(len(guides["grids"]), 62)
            self.assertEqual(len(guides["counts"]), 696)
            self.assertEqual(guides["counts"].sum(), len(guides["fibres"]))
            p = self.sections["positions"]
            np.testing.assert_allclose(guides["xyz"], p[:, [0, 2, 1]] * [0.1, -0.1, 0.1], atol=1e-7)
            # The leading part is off centre. Both sides fall below the jaw.
            self.assertGreater(guides["xyz"][0, 0], 0.018)
            for side in (-1, 1):
                ends = guides["xyz"][side * guides["xyz"][:, 0] > 0.045]
                self.assertGreater(ends[:, 2].min(), 0.605)
                self.assertLess(ends[:, 2].min(), 0.644)
        x, y, z = np.concatenate([self.sections["positions"], self.wisps["positions"]]).T
        self.assertFalse(((abs(x) < 0.5) & (y > 7.01) & (y < 7.52) & (z > 0.94)).any())


if __name__ == "__main__":
    unittest.main()
