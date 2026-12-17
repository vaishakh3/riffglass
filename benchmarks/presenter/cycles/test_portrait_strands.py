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
        self.source, self.detail, self.frame, _ = _fixture()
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

    def test_dense_shafts_spread_toward_free_space(self):
        # One pair of close parallel guides and one well outside the kernel.
        path = np.zeros((3, 6, 3))
        path[:, :, 0] = np.linspace(0, 5, 6)
        path[:, :, 1] = np.array([0.0, 0.4, 9])[:, None]
        across = np.zeros_like(path)
        across[:, :, 1] = 1
        density, offset = portrait_strands._crowding(path, np.full(3, 0.12), across)
        self.assertGreater(density[0], 1.5 * density[2])
        self.assertLess(offset[0], -0.05)
        self.assertAlmostEqual(offset[1], -offset[0])
        self.assertAlmostEqual(offset[2], 0.0)

    def test_offset_tracks_the_animated_cross_section(self):
        original = lashes._Brows(self.model, np.random.default_rng(630528))
        neutral = self.frame()
        turn = np.array([[0, 0, 1], [0, 1, 0], [-1, 0, 0]])
        portrait_strands.fit(self.brow, self.model)
        start = self.brow.positions(neutral)
        delta = start - original.positions(neutral)
        self.assertGreater(np.linalg.norm(delta[:, -1], axis=1).mean(), 0.0002)
        self.assertLess(np.linalg.norm(delta, axis=2).max(), 0.0023)
        for lift in (0.9, 0.2, 1.0):
            pose = self.frame(lift, turn)
            live = self.brow.positions(pose)
            old = original.positions(pose)
            np.testing.assert_array_equal(live[:, 0], old[:, 0])
            # Rotation of the full cross sections must rotate every free
            # offset as well. No component stays fixed in world space.
            raised = self.frame(lift)
            local = self.brow.positions(raised) - original.positions(raised)
            np.testing.assert_allclose(live - old, local @ turn.T, atol=1e-13, rtol=0)
        np.testing.assert_array_equal(self.brow.positions(neutral), start)

    def test_fine_layer_follows_skin_independently(self):
        fit = portrait_strands.PortraitBrows(self.brow, self.source, self.detail)
        n = len(self.brow.rings)
        pose = self.frame()
        base = fit.positions(pose)
        self.assertEqual(len(base), 2 * n)
        np.testing.assert_array_equal(base[:n], self.brow.positions(pose))
        self.assertGreater(np.linalg.norm(base[n:, 0] - base[:n, 0], axis=1).min(), 1e-6)
        self.assertLess(fit.radius[n:, 1].mean(), fit.radius[:n, 1].mean())
        self.assertTrue(np.all(base[n:, 0, 2] + fit.radius[n:, 0] < 0.112))
        self.assertTrue(np.all(base[n:, 1:, 2] - fit.radius[n:, 1:] > 0.112))
        np.testing.assert_allclose(fit.weights.sum(axis=1), 1)
        self.assertGreaterEqual(fit.weights.min(), -1e-12)
        self.assertTrue(np.all(np.diff(fit.radius[:, 1:], axis=1) < 0))

        turn = np.array([[0, 0, 1], [0, 1, 0], [-1, 0, 0]])
        for lift in (1.0, 0.1, 0.65):
            moving = self.frame(lift, turn)
            want = base[n:].copy()
            want[:, :, 1] += lift * (0.003 - 0.016 * want[:, :, 0])
            np.testing.assert_allclose(fit.positions(moving)[n:], want @ turn.T, rtol=0, atol=1e-14)
        np.testing.assert_array_equal(fit.positions(pose), base)

    def test_fine_guide_must_stay_on_the_forehead(self):
        # The last station's half millimetre margin crosses the edge.
        points = np.array([[[15.0, 740.0], [16.0, 742.0]], [[61.0, 742.0], [63.75, 742.0]]])
        _, _, keep = portrait_strands._attach(self.source.actors["face"].vertices, self.detail, points)
        np.testing.assert_array_equal(keep, [True, False])
        with self.assertRaisesRegex(ValueError, "protected brow"):
            portrait_strands._attach(self.source.actors["face"].vertices, self.detail, points[1:])

    def test_cool_studio_correction_tracks_the_original_arch(self):
        fit = portrait_strands.PortraitBrows(self.brow, self.source, self.detail)
        n = len(self.brow.rings)
        np.testing.assert_array_equal(fit.guides[:n], np.arange(n))
        self.assertTrue(np.all(np.diff(fit.guides[n:]) > 0))
        guide = self.model.colors[self.brow.rings[:, 3, 0], :3].copy()
        guide[: n // 2] *= [1.5, 0.8, 0.55]
        color, pigment = portrait_strands._reflectance(fit.tone, guide[fit.guides])
        y = np.array([0.2126, 0.7152, 0.0722])
        np.testing.assert_allclose(color @ y, fit.tone @ y, atol=1e-12, rtol=0)
        self.assertTrue(np.all((0 < color) & (color < 1)))
        self.assertTrue(np.all(np.abs(pigment) <= 0.095))
        self.assertGreater(pigment.std(), 0.01)
        self.assertLess(np.corrcoef(np.log(color @ y), pigment)[0, 1], -0.90)
        warm = fit.guides < n // 2
        self.assertTrue((color[warm, 0] > color[warm, 2]).all())
        # The other half stays independent of the modified guide tint.
        guide[: n // 2] = 0
        changed, _ = portrait_strands._reflectance(fit.tone, guide[fit.guides])
        np.testing.assert_array_equal(changed[~warm], color[~warm])
        self.assertTrue(np.isfinite(changed).all())

    def test_moving_tangents_match_each_raised_and_turned_shaft(self):
        # Record the exact positions and guide buffers sent to Cycles.
        written = {}

        def attribute(name):
            def record(key, values):
                self.assertEqual(key, "vector")
                written[name] = values.copy().reshape(-1, 6, 3)

            return SimpleNamespace(data=SimpleNamespace(foreach_set=record))

        attrs = {key: attribute(key) for key in ("position", "Hairstroke")}
        obj = SimpleNamespace(data=SimpleNamespace(attributes=attrs, update_tag=lambda: None))
        fit = portrait_strands.PortraitBrows(self.brow, self.source, self.detail)
        turn = np.array([[0, 0, 1], [0, 1, 0], [-1, 0, 0]])
        for lift, rotation in [(0, np.eye(3)), (1, turn), (0.34, turn), (0, np.eye(3))]:
            pose = self.frame(lift, rotation)
            curves = fit.positions(pose)
            lashes._place(obj, curves)
            points = curves[:, :, [0, 2, 1]] * [1, -1, 1]
            np.testing.assert_array_equal(written["position"], points.astype("f"))
            expected = lashes._unit(np.gradient(points, axis=1))
            np.testing.assert_array_equal(written["Hairstroke"], expected.astype("f"))
        del attrs["Hairstroke"]
        written.clear()
        lashes._place(obj, curves)
        self.assertEqual(set(written), {"position"})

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
            rig = SimpleNamespace(groom=SimpleNamespace(brows=brow, detail=self.detail), brows=obj)
            poses = [self.frame(k) for k in (0, 0.82, 0.2, 0)]
            roots = [brow.positions(pose)[:, 0] for pose in poses]
            reference = lashes._Brows(self.model, np.random.default_rng(630528))
            reference = portrait_strands.PortraitBrows(reference, self.source, self.detail)
            radius, color = reference.radius, reference.tone
            portrait_strands.apply(rig, self.source)
            groom = rig.groom.brows
            self.assertEqual(len(data.curves), len(radius))
            self.assertGreater(len(data.curves), len(brow.rings))
            hair = next(n for n in mat.node_tree.nodes if n.bl_idname == "ShaderNodeBsdfHairPrincipled")
            self.assertEqual(hair.parametrization, "COLOR")
            name = hair.inputs["Color"].links[0].from_node.attribute_name
            self.assertEqual(data.attributes[name].domain, "CURVE")
            for pose, expected in zip(poses, roots):
                p = groom.positions(pose)
                np.testing.assert_array_equal(p[: len(expected), 0], expected)
                np.testing.assert_array_equal(p, reference.positions(pose))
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
