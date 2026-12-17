"""Fitted guide checks on an artificial trace, independent of image fixtures."""

from io import BytesIO
from types import SimpleNamespace
import unittest

import numpy as np

from cast import MIRA
from cycles.cycles_hair import _in_skin, _root_coverage, _soft_roots, _unit, strand_data
from head import neutral
from mara_hair import _Brush
from native_hair import native_hair
from portrait.fit import project
from portrait.groom import hair
from test_native_hair import _guides, _skin


class CollectedHairTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.head = neutral(actor=MIRA, refine=True)
        cls.face = _skin(cls.head)
        xyz = cls.face["positions"][cls.face["triangles"]]
        cls.skin = xyz[:, :, [0, 2, 1]] * [0.1, -0.1, 0.1]
        cls.camera = dict(f=3350.0, R=np.eye(3), principal=np.array([558.5, 694.5]), t=[1, 15, -775])
        # Offset one side a little more and deliberately repeat one vertex.
        brush = _Brush(cls.head)
        s = np.linspace(-1.36, 1.36, 37)
        q, _ = brush.sample(s - brush.part, 0.0, root_delta=(-0.12 + 0.035 * s) * np.exp(-(s**4)))
        trace = project(100 * q, cls.camera)[0]
        cls.trace = np.insert(trace, 8, trace[8], axis=0)
        cls.kits = {
            style: hair(cls.head, cls.camera, cls.trace, style)
            for style in ("textured", "ponytail", "loose-knot")
        }

    def test_trace_and_profiles(self):
        for style, (body, _) in self.kits.items():
            self.assertEqual(body["groom"], style)
            # Check real exported grid roots against the synthetic input.
            cap = body["positions"][:4200].reshape(2, 70, 30, 3)
            edge = np.concatenate((cap[0, 27:0:-1, 0], cap[1, :28, 0]))
            uv = project(edge * 100, self.camera)[0]
            central = self.trace[10:-10]
            y = np.interp(central[:, 0], uv[:, 0], uv[:, 1])
            self.assertLess(np.max(abs(y - central[:, 1])), 8)
            np.testing.assert_array_equal(cap[0, 0], cap[1, 0])
            lip = cap[0, 0, :15]
            angle = np.arctan2(lip[:, 1] - 7.46, lip[:, 2] - 0.50)
            self.assertTrue((np.diff(angle) > 0).all())
            # Force a distinct back silhouette on the very same head.
            end = body["positions"][7890 : 7890 + 4 * 17 * 21]
            if style == "textured":
                self.assertLess(end[:, 0].mean(), -0.20)
                self.assertLess(end[:, 1].max(), 7.61)
                self.assertGreater(end[:, 1].min(), 6.32)
            elif style == "loose-knot":
                self.assertLess(end[:, 1].max(), 8.54)
                self.assertGreater(end[:, 1].min(), 7.4)
            else:
                self.assertGreater(end[:, 1].max(), 8.54)
                self.assertLess(end[:, 1].min(), 5.6)
                self.assertTrue((end[end[:, 1] < 6.25, 2] < -0.55).all())

    def test_native_and_guide_layout(self):
        for style, kit in self.kits.items():
            before = _guides(kit)
            native = native_hair(kit, self.face, bob=False)
            self.assertEqual(before, _guides(kit))
            self.assertIs(native[0], kit[0])
            for item in (*native, kit[1]):
                f, n = item["triangles"], item["normals"]
                a, b, c = item["positions"][f].astype(float).transpose(1, 0, 2)
                facing = np.einsum("ij,ikj->ik", np.cross(b - a, c - a), n[f])
                self.assertTrue((facing > 0).all(), style)
            with np.load(BytesIO(before), allow_pickle=False) as data:
                self.assertEqual(data["groom"].item(), style)
                self.assertTrue(data["closedBrush"].item())
                self.assertEqual(data["grids"].shape, (62, 3))
                self.assertEqual(data["counts"].sum(), len(data["fibres"]))
                self.assertEqual((data["counts"] == 7).sum(), 272)
            with np.load(BytesIO(_guides(native)), allow_pickle=False) as data:
                counts = data["counts"]
                roots = data["fibres"][(counts.cumsum() - counts)[counts == 7]]
                self._planted(roots)

    def test_fitted_native_roots(self):
        for style, kit in self.kits.items():
            guides = _guides(kit)
            original = kit[0]["texture"].copy()
            stock = native_hair(kit, self.face, bob=False)
            trial = native_hair(kit, self.face, bob=False, root_skin="#b56f4a")
            np.testing.assert_array_equal(kit[0]["texture"], original)
            self.assertEqual(guides, _guides(kit))
            for field in ("positions", "normals", "triangles", "uv", "normalMap"):
                self.assertIs(trial[0][field], kit[0][field])
            tint = trial[0]["texture"]
            self.assertGreater(tint[1].mean(), original[1].mean())
            np.testing.assert_array_equal(tint[32:], original[32:])
            # Compare the exported centrelines, including every planted root.
            with np.load(BytesIO(_guides(stock))) as src, np.load(BytesIO(_guides(trial))) as dst:
                counts = src["counts"]
                loops = np.flatnonzero(counts == 22)
                keep = np.ones(len(counts), dtype=bool)
                if style == "loose-knot":
                    self.assertGreater(len(loops), 60)
                    keep[loops] = np.arange(len(loops)) % 3 == 0
                np.testing.assert_array_equal(dst["counts"], counts[keep])
                np.testing.assert_array_equal(dst["fibres"], src["fibres"][np.repeat(keep, counts)])
                tri = trial[1]["triangles"]
                self.assertEqual(len(tri), 2 * sum(dst["counts"] - 1))
                self.assertLess(tri.max(), len(trial[1]["positions"]))

    def _planted(self, roots):
        self.assertGreater(len(roots), 250)
        n = _unit((roots - [0, -0.050, 0.746]) / np.square([0.070, 0.092, 0.090]))
        depth = _in_skin(roots, n, self.skin)
        self.assertTrue(((depth > 0) & (depth < 0.0007)).all())

    def test_sampled_strands(self):
        def sample(blob):
            tones = []
            p, r, k = strand_data(BytesIO(blob), density=0.052, skin=self.skin, pigment=tones)
            return p, r, k, np.concatenate(tones)

        for style, kit in self.kits.items():
            blob = _guides(kit)
            p, r, k, pigment = first = sample(blob)
            self.assertEqual(k.sum(), len(p))
            self.assertEqual(len(r), len(p))
            self.assertEqual(len(k), len(pigment))
            if style != "loose-knot":
                self.assertGreater(np.median(pigment), 0.8)
            self.assertTrue((r > 0).all())
            for a, b in zip(first, sample(blob)):
                self.assertTrue(np.isfinite(a).all())
                np.testing.assert_array_equal(a, b)
            starts = k.cumsum() - k
            self._planted(p[starts[(k == 25) | (k == 73)]])
            if style == "textured":
                self.assertGreater((k == 73).sum(), 200)
                shafts = p[starts[k == 73, None] + np.arange(73)]
                tangent = _unit(np.diff(shafts, axis=1))
                turn = (tangent[:, 1:] * tangent[:, :-1]).sum(2)
                self.assertGreater(np.min(turn), 0.11)
                self.assertLess(np.median(turn), 0.99)
                coils = p[starts[k == 35, None] + np.arange(35)]
                self.assertGreater(len(coils), 100)
                tangent = _unit(np.diff(coils, axis=1))
                turn = (tangent[:, 1:] * tangent[:, :-1]).sum(2)
                self.assertGreater(np.min(turn), 0.17)
                self.assertLess(np.median(turn), 0.98)
            else:
                self.assertFalse((k == 35).any())
                self.assertFalse((k == 73).any())

    def test_leading_lock_backing(self):
        for body, _ in self.kits.values():
            actor = SimpleNamespace(
                vertices=0.1 * body["positions"],
                uvs=body["uv"],
                parts=[SimpleNamespace(name="HairSections", faces=body["triangles"])],
            )
            # Both raised 7 x 29 grids should let the fibres carry the light.
            opacity = _root_coverage(actor, closed=True)
            ids = np.unique(body["triangles"][-2 * 2 * 6 * 28 :])
            self.assertEqual(len(ids), 2 * 7 * 29)
            self.assertTrue((opacity[ids] <= 0.0211).all())
            self.assertTrue((opacity[ids] >= 0).all())
            self.assertGreater(opacity[:4200].max(), 0.99)
            # Historical guides retain the old right bank.
            self.assertGreater(_root_coverage(actor)[ids].max(), 0.99)

    def test_fine_growth(self):
        # The first few millimetres of a dark brush used to form one
        # opaque band. Verify a smooth width gradient on tangential probes.
        n = 97
        front = np.zeros((n, 11, 3))
        front[:, :, 0] = np.linspace(-0.045, 0.045, n)[:, None]
        front[:, :, 1] = -0.12
        front[:, :, 2] = 0.77 + 0.004 * np.arange(11)
        back = front.copy()
        back[:, :, 1] = 0.02
        radius = np.full(front.shape[:2], 38e-6)
        widths = _soft_roots(front, radius)
        self.assertTrue((widths > 0).all())
        self.assertTrue((np.diff(widths, axis=1) >= 0).all())
        self.assertLess(np.median(widths[:, 1]), 0.35 * radius[0, 1])
        self.assertGreater(np.ptp(widths[:, 1]), 0.2 * radius[0, 1])
        np.testing.assert_array_equal(widths[:, -3:], radius[:, -3:])
        np.testing.assert_array_equal(_soft_roots(back, radius), radius)
        # More controls along the same path must not change this response.
        coarse = _soft_roots(front[:, ::2], radius[:, ::2])
        np.testing.assert_allclose(coarse, widths[:, ::2], atol=1e-11)

    def test_invalid_inputs(self):
        with self.assertRaisesRegex(ValueError, "textured"):
            hair(self.head, self.camera, self.trace, "unknown")
        for line in (self.trace[::-1], self.trace[:3], np.full((4, 2), np.nan)):
            with self.assertRaisesRegex(ValueError, "hairline"):
                hair(self.head, self.camera, line, "textured")


if __name__ == "__main__":
    unittest.main()
