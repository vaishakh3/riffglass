"""Pure CPU checks. The last test can also run inside Blender without rendering."""

from pathlib import Path
import sys
import unittest
from types import SimpleNamespace

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import hero_skin


class SkinTest(unittest.TestCase):
    def test_regional_response_and_boundaries(self):
        mm = np.array(
            [[0, 702, 159], [19, 703, 141], [39, 697, 122], [6, 763, 130], [0, 702, 159], [0, 632, 93]]
        )
        surface, transport = hero_skin._profile(mm, np.array([1, 1, 1, 1, 0, 1]))
        pore, roughness, coat = surface.T
        coverage, gloss, scale = transport.T
        self.assertGreater(pore[1], pore[3])
        self.assertLess(roughness[0], roughness[2])
        self.assertGreater(coat[0], coat[2])
        self.assertLess(gloss[0], gloss[2])
        self.assertLess(scale[0], scale[2])
        for i in [4, 5]:
            self.assertEqual(coverage[i], 0)
            self.assertEqual(pore[i], 0)
            self.assertEqual(roughness[i], 0)
            self.assertEqual(scale[i], 0.00222)

    def test_welded_rest_positions(self):
        rings = {name: np.arange(8)[:, None] for name in ("l-eye", "r-eye")}
        rings["mouth"] = np.arange(8, 16)[:, None]
        detail = SimpleNamespace(
            to_glb=np.arange(20),
            rings=rings,
            neck=np.array([16]),
            pair=np.array([[17, 18], [0, 1]]),
            quads=np.array([[16, 17, 18, 19]]),
            faces=np.array([[0, 1, 21], [17, 18, 20]]),
            slots=np.array([1, 0]),
            cut=np.array([16]),
            evaluate=lambda points: points.copy(),
        )
        points = np.tile([0.0, 0.706, 0.15], (23, 1))
        points[:, 0] = np.linspace(-0.03, 0.03, 23)
        actor = SimpleNamespace(parts=[SimpleNamespace(name="Face")], vertices=points)
        a = hero_skin.fields(detail, actor, seed=324)
        b = hero_skin.fields(detail, actor, seed=324)
        c = hero_skin.fields(detail, actor, seed=1489)
        for x, y in zip(a, b):
            self.assertTrue(np.array_equal(x, y))
            self.assertTrue(x.flags.c_contiguous and x.dtype == np.float32)
        position, surface, transport = a
        self.assertFalse(np.array_equal(position, c[0]))
        self.assertTrue(np.array_equal(surface, c[1]))
        np.testing.assert_allclose(np.diff(position, axis=0), 1000 * np.diff(points, axis=0), atol=1e-5)
        self.assertTrue((transport[:14, 0] == 0).all())
        self.assertEqual(transport[21, 0], 0)
        self.assertEqual(transport[20, 0], 1)
        before = position.copy()
        points[:, 0] += 0.004
        self.assertTrue(np.array_equal(position, before))

    def test_skin_pass_reads_the_moving_material(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        mat = bpy.data.materials.new("Check material pass")
        try:
            mat.use_nodes = True
            tree = mat.node_tree
            bs = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
            normal = tree.nodes.new("ShaderNodeNormalMap").outputs["Normal"]
            rough = tree.nodes.new("ShaderNodeValue").outputs[0]
            pigment = tree.nodes.new("ShaderNodeRGB").outputs[0]
            tree.links.new(rough, bs.inputs["Roughness"])
            hero_skin.finish(tree, bs, normal, pigment=pigment)
            aov, = [n for n in tree.nodes if n.type == "OUTPUT_AOV"]
            self.assertEqual(aov.aov_name, "SkinSignal")
            packed = aov.inputs["Color"].links[0].from_node
            self.assertTrue(packed.inputs[0].is_linked)
            self.assertEqual(packed.inputs[1].links[0].from_node.inputs[0].links[0].from_socket, pigment)
            self.assertEqual(packed.inputs[2].default_value, 1)
        finally:
            bpy.data.materials.remove(mat)

    def test_material_chain_in_blender(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        mat = bpy.data.materials.new("Check skin")
        try:
            mat.use_nodes = True
            tree = mat.node_tree
            bs = next(node for node in tree.nodes if node.type == "BSDF_PRINCIPLED")
            normal = tree.nodes.new("ShaderNodeNormalMap").outputs["Normal"]
            rough = tree.nodes.new("ShaderNodeValue").outputs[0]
            tree.links.new(rough, bs.inputs["Roughness"])
            hero_skin.finish(tree, bs, normal)
            bump = bs.inputs["Normal"].links[0].from_node
            self.assertEqual(bump.type, "BUMP")
            self.assertEqual(bump.inputs["Normal"].links[0].from_socket, normal)
            self.assertEqual(bs.inputs["Coat Normal"].links[0].from_node, bump)
            self.assertEqual(
                bs.inputs["Roughness"].links[0].from_node.inputs[0].links[0].from_socket, rough
            )
            from skin_folds import _shader

            _shader(tree, [("ExamplePhase", "ExampleDepth")])
            folds = bs.inputs["Normal"].links[0].from_node
            self.assertEqual(folds.inputs["Normal"].links[0].from_node, bump)
        finally:
            bpy.data.materials.remove(mat)


if __name__ == "__main__":
    unittest.main(argv=["test_hero_skin"])
