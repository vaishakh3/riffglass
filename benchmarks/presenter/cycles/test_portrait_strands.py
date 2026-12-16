"""Check Cycles portrait brow calibration without requiring a portrait."""

from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

import lashes
import portrait_strands
from test_brow_fibres import _fixture


class PortraitStrands(unittest.TestCase):
    def setUp(self):
        self.source, _, self.frame, _ = _fixture()
        self.model = self.source.actors["brows"]
        self.brow = lashes._Brows(self.model, np.random.default_rng(630528))

    def profile(self):
        return portrait_strands.profile(self.model, self.brow.rings, self.brow.tip)

    def test_authored_width_and_tone(self):
        radii, tone = self.profile()
        again, repeated = self.profile()
        np.testing.assert_array_equal(again, radii)
        np.testing.assert_array_equal(repeated, tone)
        self.assertTrue(np.all((0 < radii) & (radii <= 71e-6)))
        self.assertTrue(np.all(np.diff(radii[:, 1:], axis=1) < 0))
        self.assertTrue(np.all(radii[:, 0] < radii[:, 1]))
        self.assertGreater(np.std(radii[:, 1]), 5e-6)
        self.assertGreater(np.std(tone[:, 1]), 0.001)

        # Thinner, darker shafts on one side leave the other side intact.
        m = len(radii) // 2
        rings = self.brow.rings[:m, 2]
        vertices = self.model.vertices[rings]
        self.model.vertices[rings] = vertices * 0.6 + 0.4 * vertices.mean(axis=1, keepdims=True)
        self.model.colors[self.brow.rings[:m, 3]] *= 0.6
        thinner, darker = self.profile()
        self.assertLess(thinner[:m].mean(), 0.7 * radii[:m].mean())
        self.assertLess(darker[:m].mean(), 0.7 * tone[:m].mean())
        np.testing.assert_array_equal(thinner[m:], radii[m:])
        np.testing.assert_array_equal(darker[m:], tone[m:])

    def test_blender_attributes(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        brow = self.brow
        obj = lashes._fibres(
            bpy, SimpleNamespace(scene=bpy.context.scene), "Test", brow.radius, brow.pigment, 0.73
        )
        data = obj.data
        mat = data.materials[0]
        try:
            rig = SimpleNamespace(groom=SimpleNamespace(brows=brow), brows=obj)
            poses = [self.frame(k) for k in (0, 0.82, 0.2, 0)]
            paths = [brow.positions(pose) for pose in poses]
            radius, color = self.profile()
            portrait_strands.apply(rig, self.source)
            hair = next(n for n in mat.node_tree.nodes if n.bl_idname == "ShaderNodeBsdfHairPrincipled")
            self.assertEqual(hair.parametrization, "COLOR")
            name = hair.inputs["Color"].links[0].from_node.attribute_name
            self.assertEqual(data.attributes[name].domain, "CURVE")
            for pose, expected in zip(poses, paths):
                p = brow.positions(pose)
                np.testing.assert_array_equal(p, expected)
                lashes._place(obj, p)
                found = np.empty(radius.shape, dtype="f")
                data.attributes["radius"].data.foreach_get("value", found.ravel())
                np.testing.assert_array_equal(found, radius.astype("f"))
                rgba = np.empty((len(color), 4), dtype="f")
                data.attributes[name].data.foreach_get("color", rgba.ravel())
                np.testing.assert_array_equal(rgba[:, :3], color.astype("f"))
        finally:
            bpy.data.objects.remove(obj, do_unlink=True)
            bpy.data.hair_curves.remove(data)
            bpy.data.materials.remove(mat)


if __name__ == "__main__":
    unittest.main(argv=["test_portrait_strands"])
