"""Check the brushed-back groom without Blender or any reference image."""

from io import BytesIO
import unittest

import numpy as np

from cast import MIRA
from cycles.cycles_hair import _in_skin, _unit, strand_data
from head import neutral
from mara_hair import hair
from native_hair import native_hair
from test_native_hair import _guides, _skin


class MaraHairTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Exercise the chart on the stock head as well as the fitted head
        # used for measuring Mara's silhouette.
        head = neutral(actor=MIRA, refine=True)
        cls.source = hair(head)
        cls.original = hair(head, swept=False)
        cls.face = _skin(head)
        cls.before = _guides(cls.source)
        tri = cls.face["positions"][cls.face["triangles"]]
        cls.skin = tri[:, :, [0, 2, 1]] * [0.1, -0.1, 0.1]

    def _assert_planted(self, p):
        normal = _unit((p - [0, -0.050, 0.746]) / np.square([0.070, 0.092, 0.090]))
        depth = _in_skin(p, normal, self.skin)
        self.assertTrue(((depth > 0) & (depth < 0.0007)).all())

    def test_shape_and_guides(self):
        body, fly = self.source
        self.assertEqual(body["groom"], "mara")
        unmarked = body.copy()
        del unmarked["groom"]
        with np.load(BytesIO(self.before), allow_pickle=False) as guides:
            self.assertEqual(guides["groom"].item(), "mara")
            self.assertEqual(len(guides["grids"]), 62)
            with np.load(BytesIO(_guides([unmarked, fly])), allow_pickle=False) as legacy:
                self.assertEqual(set(legacy.files), set(guides.files) - {"groom"})
                for key in legacy:
                    np.testing.assert_array_equal(legacy[key], guides[key])
            # The tied coil sits behind the scalp and below the crown.
            kinds = np.repeat(guides["grids"][:, 0], guides["grids"][:, 1:].prod(1))
            p = guides["xyz"]
            knot = p[(kinds >= 3) & (kinds <= 5)]
            self.assertGreater(knot[:, 1].mean(), 0.032)
            self.assertLess(knot[:, 2].max(), p[kinds == 0, 2].max())
        for item in self.source:
            f, n = item["triangles"], item["normals"]
            a, b, c = item["positions"][f].astype(float).transpose(1, 0, 2)
            facing = np.einsum("ij,ikj->ik", np.cross(b - a, c - a), n[f])
            self.assertTrue((facing > 0).all())

    def test_preserve_fit_and_tie(self):
        before, after = self.original[0], self.source[0]
        np.testing.assert_array_equal(before["uv"], after["uv"])
        np.testing.assert_array_equal(before["texture"], after["texture"])
        np.testing.assert_array_equal(before["normalMap"], after["normalMap"])
        with np.load(BytesIO(self.before), allow_pickle=False) as guides:
            grids = guides["grids"]
            kinds = np.repeat(grids[:, 0], grids[:, 1:].prod(1))
            knot = (kinds >= 3) & (kinds <= 5)
            np.testing.assert_array_equal(before["positions"][knot], after["positions"][knot])
            # The whole root ring is still in the original fitted chart.
            old, cap = [item["positions"][kinds == 0].reshape(2, 70, 30, 3) for item in (before, after)]
            np.testing.assert_array_equal(old[:, :, 0], cap[:, :, 0])
            # Keep the shared lip on a single, increasing path for parting._seam.
            np.testing.assert_array_equal(cap[0, 0], cap[1, 0])
            lip = cap[0, 0, :15]
            angle = np.arctan2(lip[:, 1] - 7.46, lip[:, 2] - 0.50)
            self.assertTrue((np.diff(angle) > 0).all())
            # Follow the new outward turn on both banks before gathering.
            self.assertLess(cap[0, 11, 10, 0], old[0, 11, 10, 0] - 0.05)
            self.assertGreater(cap[1, 11, 10, 0], old[1, 11, 10, 0] + 0.05)
            drop = 100 * (old[:, :, :, 1].max() - cap[:, :, :, 1].max())
            self.assertGreater(drop, 0.5)
            self.assertLess(drop, 6)

    def test_crossing_and_loose_ends(self):
        with np.load(BytesIO(self.before), allow_pickle=False) as guides:
            p = guides["xyz"]
            lip = p[:15]
            # The raised forelock crosses both banks of the part throughout
            # the exposed forehead. Interpolate the lip at its control points.
            stations = np.r_[0, 0.013, 0.027, 0.045, 0.069, 0.098, 0.136, np.linspace(0.174, 1, 23)]
            t = 0.013 + 0.80 * np.arange(2, 11) / 28
            edge = np.stack([np.interp(t, stations[:15], a) for a in lip.T], axis=1)
            sheet = p[-7 * 29 :].reshape(7, 29, 3)[:, 2:11]
            radial = _unit((edge - [0, -0.050, 0.746]) / np.square([0.070, 0.092, 0.090]))
            lateral = _unit(np.cross(np.gradient(edge, axis=0), radial))
            over = sheet - edge
            side = (over * lateral).sum(2)
            self.assertTrue(((side.min(0) < 0) & (side.max(0) > 0)).all())
            self.assertTrue(((over * radial).sum(2).max(0) > 0.003).all())
            self.assertEqual((guides["counts"] == 7).sum(), 272)
        for name in ("positions", "triangles"):
            count = sum(len(item[name]) for item in self.source)
            previous = sum(len(item[name]) for item in self.original)
            self.assertGreater(count, previous)
            self.assertLess(count, 1.06 * previous)

    def test_native(self):
        kit = native_hair(self.source, self.face, bob=False)
        self.assertIs(kit[0], self.source[0])
        self.assertEqual(_guides(self.source), self.before)
        self.assertEqual(_guides(kit), _guides(native_hair(self.source, self.face, bob=False)))
        with np.load(BytesIO(_guides(kit)), allow_pickle=False) as guides:
            k = guides["counts"]
            root = guides["fibres"][(k.cumsum() - k)[k == 7]]
            self.assertGreater(len(root), 250)
            self._assert_planted(root)

    def test_strands(self):
        def sample():
            tones = []
            p, r, k = strand_data(BytesIO(self.before), density=0.05, skin=self.skin, pigment=tones)
            return p, r, k, np.concatenate(tones)

        p, r, k, tones = result = sample()
        self.assertEqual(len(p), k.sum())
        self.assertEqual(len(tones), len(k))
        self.assertTrue((r > 0).all())
        for a, b in zip(result, sample()):
            self.assertTrue(np.isfinite(a).all())
            np.testing.assert_array_equal(a, b)
        # All the 25-control outer bends start on actual skin.
        roots = p[(k.cumsum() - k)[k == 25]]
        self.assertGreater(len(roots), 250)
        self._assert_planted(roots)
        x, y, z = p.T
        self.assertFalse(((abs(x) < 0.050) & (z > 0.701) & (z < 0.752) & (y < -0.094)).any())


if __name__ == "__main__":
    unittest.main()
