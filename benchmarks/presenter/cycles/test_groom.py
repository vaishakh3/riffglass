"""Geometry and optional Blender data checks for the presenter hair finish."""

from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import groom


class HairTest(unittest.TestCase):
    def test_exterior_banks(self):
        for bob, steps in ((False, 25), (True, 37)):
            t = np.linspace(0, 1, steps)[None]
            x = np.linspace(-0.037, 0.039, 58)[:, None]
            p = np.stack(
                np.broadcast_arrays(
                    x + 0.045 * t, -0.134 - 0.003 * np.sin(4.3 * t), 0.79 + 0.046 * np.sin(5.1 * t)
                ),
                axis=2,
            ).astype("f")
            melanin = np.linspace(0.52, 0.8, len(p))

            def draft(seed):
                return groom._dress(p, melanin, bob, np.random.default_rng(seed), 1.0)

            q, tone = draft(74)
            for a, b in zip((q, tone), draft(74)):
                np.testing.assert_array_equal(a, b)
            self.assertTrue(np.all(np.isfinite(q)) and np.all((0.4 < tone) & (tone < 0.9)))
            self.assertFalse(np.array_equal(q, draft(75)[0]))
            np.testing.assert_array_equal(p[:, (0, -1)], q[:, (0, -1)])
            self.assertGreater(np.max(np.abs(p - q)), 0.001)
            old = np.linalg.norm(np.diff(p, axis=1), axis=2)
            d = np.diff(q, axis=1)
            length = np.linalg.norm(d, axis=2)
            self.assertTrue(np.all((d[:, 1:] * d[:, :-1]).sum(2) > 0))
            self.assertTrue(np.all(length.sum(1) < 1.091 * old.sum(1)))
            self.assertTrue(np.all((length > 0.529 * old) & (length < 1.581 * old)))
            # The flexible ends must still be aligned with the mesh panels.
            p[:, :, 2] -= 0.2
            np.testing.assert_array_equal(p, draft(74)[0])

    def test_fringe_hits_and_misses(self):
        from unittest.mock import patch

        up = np.array([0, -0.8, 0.6])
        center = np.array([0.02, -0.124, 0.794])
        a, b = np.array([0.13, 0, 0]), np.array([0, 0.072, 0.096])
        plane = center + up * 0.0016
        triangles = plane + np.array([[-a - b, a - b, a + b], [-a - b, a + b, -a + b]])
        edge = np.linspace(0, 0.075, 28)
        offsets = np.repeat(edge[:, None] * [1, 0, 0], 30, axis=0)
        xyz = np.vstack([center + side * offsets for side in (-1, -1, 1, 1)])
        with patch("groom.np.load") as source:
            source.return_value.__enter__.return_value = {
                "xyz": xyz,
                "grids": np.tile([0, 28, 30], (4, 1)),
            }
            for p, radius, pigment in groom._fringe(None, triangles, np.random.default_rng(251), 0.45):
                self.assertGreater(len(p), 40)
                self.assertEqual(p.shape, radius.shape + (3,))
                self.assertEqual(pigment.shape, (len(p),))
                d = (p - plane) @ up
                self.assertTrue(np.all((d[:, 0] < 0) & (d[:, 0] > -0.0004)))
                self.assertTrue(np.all(d[:, 1:] > 0))
                self.assertTrue(np.all(radius > 0) and np.all(radius[:, -1] < 0.06 * radius[:, 3]))
            for p, _, _ in groom._fringe(None, triangles + 1, np.random.default_rng(251), 0.45):
                self.assertEqual(len(p), 0)

    def test_blender_curves_and_material(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        import cycles_hair
        import cycles_wave

        for bob in (False, True):
            layer = "WavePigment" if bob else "MiraPigmentVariation"
            material = (cycles_wave._scattering if bob else cycles_hair._espresso)(bpy, layer)
            data = bpy.data.hair_curves.new("Test locks")
            try:
                groom._scatter(material, bob)
                data.add_curves([3, 4])
                for name, kind, domain in (
                    ("radius", "FLOAT", "POINT"),
                    ("resolution", "INT", "CURVE"),
                    (layer, "FLOAT", "CURVE"),
                ):
                    if data.attributes.get(name) is None:
                        data.attributes.new(name, kind, domain)
                p = np.arange(21, dtype="f").reshape(7, 3)
                r = np.full(7, 0.000034, dtype="f")
                extra = [(p[:3][None], r[:3][None], np.array([0.62], dtype="f"))]
                groom._write(data, extra, p, [3, 4], r, np.zeros(2, dtype="f"), layer)
                indices = np.empty(4, dtype="i")
                data.curve_offset_data.foreach_get("value", indices)
                np.testing.assert_array_equal(indices, [0, 3, 7, 10])
                xyz = np.empty((10, 3), dtype="f")
                data.attributes["position"].data.foreach_get("vector", xyz.ravel())
                np.testing.assert_array_equal(xyz, np.vstack([p, p[:3]]))
                self.assertAlmostEqual(data.attributes[layer].data[2].value, -0.111, places=5)
            finally:
                bpy.data.hair_curves.remove(data)
                bpy.data.materials.remove(material)


if __name__ == "__main__":
    unittest.main(argv=["test_groom"])
