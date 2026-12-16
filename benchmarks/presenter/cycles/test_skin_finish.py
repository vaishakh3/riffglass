"""Response and boundary tests, plus a Blender material test with no render."""

from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import hero_skin
import skin_finish as finish
from test_lip_film import _fixture


class FinishTest(unittest.TestCase):
    def test_film_and_transport(self):
        mm = np.array([[4, 703, 151], [37, 699, 135], [31, 725, 128], [15, 759, 127], [79, 714, 128]])
        guard = np.ones(len(mm))
        surface = finish.Surface(mm, guard)
        base, transport = hero_skin._profile(mm, guard)
        dry = base[:, 1:] + surface.dry[:, :2]
        wet = dry + surface.film[:, :2]
        self.assertTrue(np.all(wet[:4, 0] < dry[:4, 0]))
        self.assertTrue(np.all(wet[:4, 1] > dry[:4, 1]))
        self.assertGreater(wet[0, 1], wet[1, 1])
        self.assertLess(surface.tissue[0, 0], surface.tissue[2, 0])
        depth = transport[:, 2] + surface.tissue[:, 2]
        self.assertLess(depth[0], depth[1])
        self.assertGreater(depth.min(), 0.0008)
        gloss = transport[:, 1] + surface.dry[:, 2] + surface.film[:, 2]
        self.assertGreater(gloss.min(), 0.11)
        for values in (surface.dry, surface.film, surface.tissue):
            np.testing.assert_array_equal(values[-1], 0)

    def test_protection_and_repeated_pose(self):
        actor, detail = _fixture()
        slot = next(i for i, p in enumerate(actor.parts) if p.name == "Face")
        mask = finish._coverage(detail, slot)
        fields = finish.Surface(1000 * detail.evaluate(actor.vertices), mask)
        rest = np.zeros((4, 2))
        a = fields.sample(rest)
        b = fields.sample(np.ones_like(rest))
        self.assertGreater(np.count_nonzero(a[:, 1]), 120)
        self.assertGreater(np.max(a[:, 1] - b[:, 1]), 0.02)
        self.assertTrue(np.all(np.abs(b) <= np.abs(a)))
        self.assertTrue(np.all(np.abs(b) >= 0.71 * np.abs(a)))
        np.testing.assert_array_equal(fields.sample(rest), a)
        for values in (fields.dry, fields.tissue, a, b):
            self.assertEqual(values.shape, (detail.vertex_count, 3))
            self.assertTrue(values.flags.c_contiguous and values.dtype == np.float32)
            self.assertTrue(np.isfinite(values).all())
            for ids in (
                detail.cut, detail.faces[detail.slots != slot], detail.rings["mouth"],
                detail.rings["r-eye"][:5], detail.rings["l-eye"][:5],
            ):
                self.assertTrue((values[ids] == 0).all())

    def test_material_chain(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        import lip_film
        import perfusion
        import skin_folds

        mat = bpy.data.materials.new("Skin finish")
        image = bpy.data.images.new("Test perfusion", 4, 4, float_buffer=True, is_data=True)
        try:
            mat.use_nodes = True
            tree = mat.node_tree
            bs = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
            normal = tree.nodes.new("ShaderNodeNormalMap").outputs["Normal"]
            tree.links.new(tree.nodes.new("ShaderNodeRGB").outputs[0], bs.inputs["Base Color"])
            tree.links.new(tree.nodes.new("ShaderNodeValue").outputs[0], bs.inputs["Roughness"])
            hero_skin.finish(tree, bs, normal)
            skin_folds._shader(tree, [("RegionDistance", "RegionDepth")])
            perfusion._shader(tree, image)
            lip_film._shader(tree)

            def source(name):
                return bs.inputs[name].links[0].from_socket

            keep = {k: source(k) for k in ("Base Color", "Normal", "Coat Normal", "Roughness")}
            size = len(tree.nodes)
            finish._shader(tree)
            self.assertLessEqual(len(tree.nodes) - size, 18)
            self.assertEqual(source("Base Color"), keep["Base Color"])
            self.assertEqual(source("Normal"), keep["Normal"])
            coat = source("Coat Normal").node
            self.assertEqual(coat.inputs["Normal"].links[0].from_socket, keep["Coat Normal"])
            add = source("Roughness").node
            self.assertEqual(add.inputs[0].links[0].from_socket, keep["Roughness"])
            self.assertEqual(len([n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"]), 1)
            self.assertFalse(any(n.type == "EMISSION" for n in tree.nodes))
        finally:
            bpy.data.materials.remove(mat)
            bpy.data.images.remove(image)


if __name__ == "__main__":
    unittest.main(argv=["test_skin_finish"])
