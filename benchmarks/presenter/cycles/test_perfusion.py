"""Pose and boundary tests. The final material check runs within Blender."""

from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import perfusion
from test_lip_film import _fixture


class PerfusionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.actor, cls.detail = _fixture()
        cls.tissue = perfusion.Tissue(cls.detail, cls.actor, 324)

    def test_density_and_identity(self):
        a = perfusion.attenuation(324)
        b = perfusion.attenuation(324)
        np.testing.assert_array_equal(a, b)
        del b
        c = perfusion.attenuation(1489)
        self.assertFalse(np.array_equal(a, c))
        self.assertTrue(a.flags.c_contiguous and a.dtype == np.float32)
        self.assertTrue(np.isfinite(a).all())
        self.assertTrue((a[:, :, 3] == 1).all())
        self.assertTrue((a <= 1).all() and (a > 0.78).all())
        # The cheeks and nose have fine warm branches. The temples carry
        # deeper tracks. A clear chin and borders keep the chart localized.
        u, v = np.meshgrid(np.arange(len(a)), np.arange(len(a)))
        x, y = abs((u + 0.5) / perfusion._PX - 96), (v + 0.5) / perfusion._PX + 610
        for image in (a, c):
            r, g, b, _ = image.transpose(2, 0, 1)
            cheek = (x < 44) & (y > 690) & (y < 707)
            temple = (x > 38) & (y > 733) & (y < 758)
            self.assertGreater(np.max((r - g)[cheek]), 0.025)
            self.assertGreater(np.max((b - r)[temple]), 0.009)
            self.assertTrue((image[y < 636] == 1).all())

    def test_material_guards_and_static_chart(self):
        t, d = self.tissue, self.detail
        p = self.actor.vertices
        original = p.copy()
        coords, gain = t.sample(p)
        self.assertGreater(np.count_nonzero(t.cover == 1), 150)
        for field in (coords, gain):
            self.assertEqual(field.shape, (d.vertex_count, 3))
            self.assertTrue(field.flags.c_contiguous and field.dtype == np.float32)
            self.assertTrue(np.isfinite(field).all())
        for idx in (d.cut, d.faces[d.slots != t.slot], *[d.rings[k] for k in ("l-eye", "r-eye", "mouth")]):
            self.assertTrue((coords[idx][..., 2] == 0).all())
            self.assertTrue((gain[idx] == 1).all())
        rot = np.array([[0, 1, 0], [0, 0, -1], [-1, 0, 0]])
        for a, b in zip(t.sample(p @ rot + [3, -2, 1]), (coords, gain)):
            np.testing.assert_allclose(a, b, atol=1e-6)
        np.testing.assert_array_equal(p, original)

    def test_local_compression_and_random_access(self):
        t, p = self.tissue, self.actor.vertices
        uv, rest = t.sample(p)
        q = p.copy()
        q[:, 0] *= np.where(q[:, 0] < 0, 0.78, 1.23)
        coords, gain = t.sample(q)
        np.testing.assert_array_equal(uv[:, :2], coords[:, :2])
        x = self.detail.evaluate(p)[:, 0]
        compressed = (x < -0.017) & (t.cover == 1)
        free = (x > 0.017) & (t.cover == 1)
        self.assertGreater(compressed.sum(), 40)
        self.assertGreater(free.sum(), 40)
        # Blanching lifts green most and limits vessel contrast. Stretch
        # alone cannot make the untouched half turn red.
        self.assertGreater(np.mean((gain - rest)[compressed, 1]), 0.02)
        self.assertGreater(np.mean((uv - coords)[compressed, 2]), 0.12)
        np.testing.assert_allclose(gain[free], rest[free], atol=1e-6)
        self.assertTrue((coords[:, 2] >= 0).all() and (coords[:, 2] <= uv[:, 2]).all())
        self.assertTrue((gain > 0.83).all() and (gain < 1.10).all())
        self.assertTrue((gain[t.cover == 0] == 1).all())
        for a, b in zip(t.sample(p), (uv, rest)):
            np.testing.assert_array_equal(a, b)

    def test_degenerate_reference(self):
        with self.assertRaises(ValueError):
            perfusion.Tissue(
                self.detail,
                SimpleNamespace(vertices=np.zeros_like(self.actor.vertices), parts=self.actor.parts),
                324,
            )

    def test_material_in_blender(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        mat = bpy.data.materials.new("Test blood attenuation")
        image = bpy.data.images.new("Test vessels", 4, 4, float_buffer=True, is_data=True)
        try:
            mat.use_nodes = True
            tree = mat.node_tree
            bs = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
            tone = tree.nodes.new("ShaderNodeRGB").outputs[0]
            tree.links.new(tone, bs.inputs["Base Color"])
            perfusion._shader(tree, image)
            outer = bs.inputs["Base Color"].links[0].from_node
            inner = outer.inputs[1].links[0].from_node
            self.assertTrue(outer.use_clamp and inner.use_clamp)
            self.assertEqual(outer.inputs[2].links[0].from_node.attribute_name, perfusion._GAIN)
            self.assertEqual(inner.inputs[1].links[0].from_socket, tone)
            self.assertEqual(inner.inputs[2].links[0].from_node.image, image)
            self.assertEqual(inner.inputs[0].links[0].from_socket.name, "Z")
        finally:
            bpy.data.materials.remove(mat)
            bpy.data.images.remove(image)


if __name__ == "__main__":
    unittest.main(argv=["test_perfusion"])
