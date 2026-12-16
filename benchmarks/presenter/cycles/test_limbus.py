"""Radial mixing on an analytic surface. The last check needs Blender."""

from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import limbus


def _sample(uv, pigment):
    r = np.linalg.norm((uv - 0.5) * limbus.SIZE[:2], axis=-1)

    def ramp(lo, hi, a, b):
        x = np.clip((r - lo) / (hi - lo), 0, 1)
        return a + (b - a) * x * x * (3 - 2 * x)

    def tap(k):
        scale, offset = limbus._mapping(k)
        return pigment(uv * scale[:2] + offset[:2])

    a = ramp(*limbus.INNER) * ramp(*limbus.OUTER)
    near = (tap(-1) + tap(1)) / 2
    far = (tap(-2) + tap(2)) / 2
    return pigment(uv) * (1 - a) + a * ((1 - limbus.FAR) * near + limbus.FAR * far)


class LimbusTest(unittest.TestCase):
    def setUp(self):
        self.r = np.linspace(0, 8, 401)
        angle = np.arange(20) * np.pi / 10
        unit = np.column_stack((np.cos(angle), np.sin(angle)))
        self.uv = 0.5 + unit[:, None, :] * self.r[None, :, None] / limbus.SIZE[:2]

    def test_uniform_and_linear_fields(self):
        for f in (lambda p: p[..., 0] * 0 + 0.39, lambda p: p[..., 1] * 0.47 + p[..., 0] * 0.52):
            np.testing.assert_allclose(_sample(self.uv, f), f(self.uv), rtol=1e-13)

    def test_radial_transition_keeps_pupil_and_periphery(self):
        def pigment(p):
            d = np.linalg.norm((p - 0.5) * limbus.SIZE[:2], axis=-1)
            return 0.014 + 0.27 / (1 + np.exp((6.1 - d) / 0.095))

        before, after = pigment(self.uv), _sample(self.uv, pigment)
        np.testing.assert_allclose(after, np.broadcast_to(after[0], after.shape), atol=1e-12)
        pinned = (self.r < 5.0) | (self.r > 7.2)
        np.testing.assert_array_equal(before[:, pinned], after[:, pinned])
        self.assertTrue((np.diff(after) >= -1e-13).all())
        self.assertLess(np.diff(after).max(), 0.65 * np.diff(before).max())
        mid = np.abs(self.r - 6.1).argmin()
        np.testing.assert_allclose(before[:, mid], after[:, mid], atol=1e-12)

    def test_taps_follow_each_sector_without_uv_repeat(self):
        center = self.uv[:, self.r <= 7.1, :]
        for k in (-2, -1, 1, 2):
            scale, offset = limbus._mapping(k)
            tap = center * scale[:2] + offset[:2]
            self.assertTrue((tap > 0.0).all() and (tap < 1.0).all())
            np.testing.assert_allclose(tap - 0.5, (center - 0.5) * (1.0 + k * limbus.STEP), atol=1e-14)

    def test_blender_shared_image_and_binding(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        mat = bpy.data.materials.new("Limbus")
        image = bpy.data.images.new("Pigment", width=4, height=4)
        try:
            mat.use_nodes = True
            tree = mat.node_tree
            base = tree.nodes.new("ShaderNodeTexImage")
            base.image = image
            result = limbus.scatter(tree, base)
            self.assertEqual(result.node.inputs[1].links[0].from_node, base)
            taps = [n for n in tree.nodes if n.type == "TEX_IMAGE" and n != base]
            self.assertEqual(len(taps), 4)
            for tex in taps:
                self.assertEqual(tex.image, image)
                self.assertEqual(tex.extension, "EXTEND")
                self.assertEqual(tex.inputs["Vector"].links[0].from_node.type, "MAPPING")
            self.assertTrue(all(n.outputs[0].is_linked for n in taps))
        finally:
            bpy.data.materials.remove(mat)
            bpy.data.images.remove(image)


if __name__ == "__main__":
    unittest.main(argv=["test_limbus"])
