"""Shader controls for the optional fitted crew. The final test runs in Blender."""

from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import neck_drape as neck
from test_lip_film import _fixture


class NeckFinishTest(unittest.TestCase):
    def test_upper_limit_and_signed_flank(self):
        xx, yy = np.meshgrid(np.arange(-65, 66), np.arange(550, 661))
        mm = np.column_stack((xx.ravel(), yy.ravel(), np.full(xx.size, 54)))
        for shadow in (0, 0.5, 1):
            gain = neck._pigment(mm, shadow)
            self.assertTrue(np.all((gain > 0.8) & (gain < 1.5)))
            np.testing.assert_array_equal(gain[mm[:, 1] >= 646], 1)
        center = np.array([[0, 600, 72], [0, 615, 72]])
        lift = neck._pigment(center, 1) - neck._pigment(center, 0)
        self.assertTrue(np.all(lift[1] > lift[0]))
        shoulder = np.array([[-46., 604, 52], [46., 604, 52], [46., 627, 52], [46., 604, 15]])
        bias = neck._flank(shoulder, 1)
        np.testing.assert_array_equal(bias[2:], 0)
        self.assertGreater(bias[1, 0], 0)
        self.assertLess(bias[1, 1], 0)
        self.assertGreater(bias[1, 2], 0)
        np.testing.assert_array_equal(neck._flank(shoulder, 0)[:, 2], 0)
        np.testing.assert_allclose(bias[0], bias[1] * [-1, 1, 1])

    def test_cut_is_linear_in_colour_and_relief(self):
        # Use the real pinned ring and reversed actor order. A nonlinear
        # field evaluated separately on the extra cut points will diverge.
        actor, detail = _fixture()
        mm = detail.evaluate(actor.vertices) * 1000
        border = detail.cut[len(detail.neck):]
        self.assertEqual(len(border), 46)
        ends = detail.pair[~detail.inside]
        balanced = neck._balance(mm, neck._pigment(mm), np.array([0.4, 0.16, 0.08]),
                                 np.array([0.44, 0.22, 0.13]), 0.47 * neck._field(mm))
        for data in (neck._pigment(mm), neck._flank(mm, 0.5), neck._field(mm), balanced):
            desired = data[ends].mean(axis=1)
            self.assertGreater(np.linalg.norm(data[border] - desired), 1e-5)
            rest = data.copy()
            result = neck._pin(data, detail).reshape(data.shape)
            np.testing.assert_allclose(result[border], desired, atol=1e-7)
            rest[border] = desired
            np.testing.assert_allclose(result, rest, atol=1e-7)
            self.assertTrue(result.flags.c_contiguous and result.dtype == np.float32)

    def test_cylindrical_swatch(self):
        pixels = np.zeros((128, 384, 4), dtype="f")
        pixels[59:68, 115:269, :3] = [0.7, 0.5, 0.2]
        pixels[61:63] = 0.01
        pixels[94:108, 115:269, :3] = [0.68, 0.42, 0.01]
        image = SimpleNamespace(size=(384, 128), pixels=SimpleNamespace(
            foreach_get=lambda out: np.copyto(out, pixels.ravel())))
        rig = SimpleNamespace(images={(7, "sRGB"): image},
                              source=SimpleNamespace(gltf={"textures": [{"source": 7}]}))
        part = SimpleNamespace(info={"pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}})
        expected = ((np.array([0.7, 0.5, 0.2]) + 0.055) / 1.055) ** 2.4
        np.testing.assert_allclose(neck._swatch(rig, part), expected, rtol=1e-6)
        raw = ((np.array([0.68, 0.42, 0.01]) + 0.055) / 1.055) ** 2.4
        raw[2] = 0.01 / 12.92
        np.testing.assert_allclose(neck._swatch(rig, part, original=True), raw, rtol=1e-6)
        image.size = (128, 384)
        with self.assertRaisesRegex(ValueError, "cylindrical"):
            neck._swatch(rig, part)

    def test_window_gain_tracks_the_two_lifts(self):
        # The upper band already contains the fitted colour. Undo just
        # the residual mix there. The lower band carries both lifts.
        mm = np.array([[38., 611, 63], [38, 627, 67], [38, 650, 64], [0, 566, 61], [0, 606, -12]])
        for original, tint, dark in (
            ([0.46, 0.16, 0.07], [0.47, 0.22, 0.12], 0),
            ([0.18, 0.07, 0.025], [0.25, 0.10, 0.043], 1),
        ):
            swatch, mixed = np.array(original), np.array(tint)
            old = neck._pigment(mm, dark)
            amount = (0.47 - 0.13 * dark) * neck._field(mm)
            gain = neck._balance(mm, old, swatch, mixed, amount)
            self.assertTrue(np.all((gain <= old) & (gain >= 0.5)))
            np.testing.assert_allclose(gain[0] * mixed, swatch)
            under_jaw = swatch + amount[1] * (mixed - swatch)
            np.testing.assert_allclose(gain[1] * under_jaw, swatch)
            np.testing.assert_array_equal(gain[2:], old[2:])
            np.testing.assert_array_equal(neck._pigment(mm, dark), old)
        black = np.zeros(3)
        result = neck._balance(mm, old, black, black, amount)
        self.assertTrue(np.isfinite(result).all())

    def test_tint_and_direction_are_shader_inputs_only(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("Run inside Blender to check shader connections")
        mat = bpy.data.materials.new("Throat")
        try:
            mat.use_nodes = True
            tree = mat.node_tree
            shader = tree.nodes["Principled BSDF"]
            rgb = tree.nodes.new("ShaderNodeRGB")
            bump = tree.nodes.new("ShaderNodeNormalMap")
            tree.links.new(rgb.outputs[0], shader.inputs["Base Color"])
            tree.links.new(bump.outputs[0], shader.inputs["Normal"])
            neck._finish(tree, (0.4, 0.2, 0.1), 0.5)
            inputs = shader.inputs
            blend = inputs["Base Color"].links[0].from_node.inputs[0].links[0].from_node
            self.assertEqual(blend.inputs[1].links[0].from_node, rgb)
            self.assertEqual(blend.inputs[0].links[0].from_node.attribute_name, "ThroatDiffuse")
            normal = inputs["Normal"].links[0].from_node.inputs["Normal"].links[0].from_node
            self.assertEqual(normal.operation, "NORMALIZE")
            bias = normal.inputs[0].links[0].from_node
            self.assertEqual(bias.inputs[0].links[0].from_node, bump)
            self.assertEqual(bias.inputs[1].links[0].from_node.attribute_name, "ThroatFlank")
            self.assertFalse(tree.nodes["Material Output"].inputs["Displacement"].is_linked)
        finally:
            bpy.data.materials.remove(mat)


if __name__ == "__main__":
    unittest.main(argv=["test_neck_finish"])
