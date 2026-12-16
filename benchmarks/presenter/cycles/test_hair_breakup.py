"""Coverage, provenance and scattering checks for the optional hairline pass."""

from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import hair_breakup as hb
import parting


def _fixture(m, n=192):
    # A strand bank growing just across a fitted, curved forehead boundary.
    phi = np.linspace(-1.26, 1.26, 101)
    d = np.column_stack((np.sin(phi) * 0.85, -np.cos(phi) * 0.85, np.full_like(phi, 0.51)))
    roots = parting._ORIGIN + parting._RADIUS * d
    normal = parting._radial(roots)
    up = hb._unit(np.cross(normal, np.gradient(roots, axis=0)))
    chart = np.column_stack((phi, roots, up, normal))
    t = np.linspace(0, 1, m)
    i = 27 + np.arange(n) % 22
    vertical = (0.007 * t - 0.002)[None, :, None]
    outside = (0.0021 * np.sin(2.55 * t) - 0.00035)[None, :, None]
    p = roots[i, None] + up[i, None] * vertical + normal[i, None] * outside
    width = 38e-6 * (0.5 + 0.5 * hb._ramp(5 * t)) * (1 - 0.969 * hb._ramp((t - 0.6) / 0.4))
    radius = np.broadcast_to(width, (n, m)).astype("f")
    return chart, p.astype("f"), radius, np.full(n, m, dtype="i")


class StrandTests(unittest.TestCase):
    def test_taper_and_anchors(self):
        for bob, m in ((True, 37), (True, 9), (False, 25), (False, 15)):
            with self.subTest(bob=bob, controls=m):
                chart, xyz, radius, counts = _fixture(m)
                pristine = xyz.copy()

                def run(seed):
                    width = radius.copy()
                    gloss, tilt = hb.refine(
                        xyz.reshape(-1, 3), width.ravel(), counts, chart, bob=bob, seed=seed
                    )
                    return width, gloss, tilt

                width, gloss, tilt = run(417)
                for a, b in zip((width, gloss, tilt), run(417)):
                    np.testing.assert_array_equal(a, b)
                self.assertFalse(np.array_equal(tilt, run(809)[2]))
                np.testing.assert_array_equal(xyz, pristine)
                np.testing.assert_array_equal(width[:, [0, 1, -1]], radius[:, [0, 1, -1]])
                self.assertTrue(np.all((width > 0) & (width <= radius)))
                self.assertGreater(np.mean(width < 0.8 * radius), 0.08)
                self.assertTrue(np.any(np.all(width == radius, axis=1)))
                self.assertLess(np.max(np.abs(np.diff(width / radius, axis=1))), 0.45)
                self.assertTrue(np.all((gloss >= -0.301) & (gloss <= 1)))
                self.assertTrue(np.all(abs(tilt) <= 1))
                self.assertGreater(np.std(gloss), 0.25)
                self.assertGreater(np.std(tilt), 0.33)

    def test_outside_fitted_edge(self):
        chart, xyz, radius, counts = _fixture(25)
        for label in ("core", "return", "part", "ends"):
            with self.subTest(region=label):
                path = xyz.copy()
                if label == "core":
                    path[:, :, 2] += 0.026
                elif label == "return":
                    path[:, :1, 2] += 0.026
                elif label == "part":
                    path[:, :, 0] = 0.0265
                else:
                    path[:, :, 2] -= 0.19
                width = radius.copy()
                hb.refine(path.reshape(-1, 3), width.ravel(), counts, chart, bob=True)
                np.testing.assert_array_equal(width, radius)

    def test_highlight_bounds(self):
        for bob in (False, True):
            limits = {}
            for key, name, center, gain in hb._settings(bob):
                bounds = np.array([-1, 1]) if name == "CuticleTilt" else np.array([-0.3, 1])
                limits[key] = np.sort(center + gain * bounds)
            lo, hi = limits["Roughness"]
            self.assertTrue(0.20 < lo < 0.24 < 0.35 < hi < 0.40)
            lo, hi = limits["Radial Roughness"]
            self.assertTrue(0.26 < lo < 0.31 < 0.38 < hi < 0.45)
            lo, hi = np.rad2deg(limits["Offset"])
            self.assertTrue(0.5 < lo < 1.0 < 5.0 < hi < 6.0)

    def test_blender_links(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        import cycles_hair
        import cycles_wave
        import groom

        for bob, m in ((True, 37), (False, 25)):
            layer = "WavePigment" if bob else "MiraPigmentVariation"
            material = (cycles_wave._scattering if bob else cycles_hair._espresso)(bpy, layer)
            data = bpy.data.hair_curves.new("Hairline")
            try:
                chart, xyz, radius, counts = _fixture(m)
                data.add_curves(counts.tolist())
                width = data.attributes.get("radius") or data.attributes.new("radius", "FLOAT", "POINT")
                width.data.foreach_set("value", radius.ravel())
                data.attributes["position"].data.foreach_set("vector", xyz.ravel())
                data.materials.append(material)
                groom._scatter(material, bob)
                parting._cuticle(material, bob)
                tree = material.node_tree
                hair = next(n for n in tree.nodes if n.bl_idname == "ShaderNodeBsdfHairPrincipled")
                tone = hair.inputs["Melanin"].links[0].from_node
                rig = SimpleNamespace(source=SimpleNamespace(actors={"hair": None}))
                with patch.object(hb, "_hairline", return_value=chart), patch.object(
                    hb, "_skin_triangles", return_value=None
                ):
                    hb.finish(SimpleNamespace(data=data), rig, bob=bob)
                self.assertEqual(hair.inputs["Melanin"].links[0].from_node, tone)
                self.assertEqual(data.attributes["CuticleTilt"].domain, "CURVE")
                self.assertEqual(data.attributes["CuticleGloss"].domain, "POINT")
                for key, name, center, gain in hb._settings(bob):
                    node = hair.inputs[key].links[0].from_node
                    self.assertEqual(node.inputs[0].links[0].from_node.attribute_name, name)
                    self.assertAlmostEqual(node.inputs[1].default_value, gain)
                    self.assertAlmostEqual(node.inputs[2].default_value, center)
            finally:
                bpy.data.hair_curves.remove(data)
                bpy.data.materials.remove(material)


if __name__ == "__main__":
    unittest.main(argv=["test_hair_breakup"])
