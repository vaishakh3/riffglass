"""Fit a narrow upper fold on the project topology and relax it during a blink."""

from pathlib import Path
import sys
import unittest

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import orbit
import tear_trough
from test_lip_film import _fixture


class OrbitTest(unittest.TestCase):
    def setUp(self):
        self.actor, self.detail = _fixture()
        self.slot = next(i for i, part in enumerate(self.actor.parts) if part.name == "Face")
        self.actor.shapes = ["blink"]
        delta = np.zeros_like(self.actor.vertices)
        for eye in ("r-eye", "l-eye"):
            delta[self.detail.to_glb[self.detail.rings[eye][4]], 1] = -0.005
        self.actor.deltas = [(delta, None)]
        self.folds = dict(heightMm=[[2.0] * 3, [3.0] * 3], confidence=[0.65, 0.9])

    def test_waterline_uses_lower_roll_outside_both_lash_margins(self):
        d, a = self.detail, self.actor
        before = a.vertices.copy()
        lower = orbit._lower_skin(d, a)
        p = d.evaluate(a.vertices) * 1000
        depth = orbit._margins(d, p)[1] - p[:, 1]
        for name in ("l-eye", "r-eye"):
            self.assertTrue(np.isin(lower, d.rings[name][6:8]).any())
            self.assertFalse(np.isin(lower, d.rings[name][:6]).any())
        self.assertTrue(np.all((2.5 < depth[lower]) & (depth[lower] < 7.5)))
        np.testing.assert_array_equal(before, a.vertices)

    def test_waterline_is_bounded_and_retains_a_fluid_edge(self):
        levels = np.linspace(0.0, 1.0, 100)[:, None]
        root, crest = orbit._waterline_gain(levels * [0.48, 0.20, 0.09])
        self.assertTrue(np.all((0.24 <= root) & (root <= crest) & (crest <= 1)))
        self.assertTrue(np.all(np.diff(root, axis=0) >= 0))
        np.testing.assert_array_equal(root[-1], 1)
        self.assertTrue(np.all(root[25] < crest[25]))

    def test_waterline_keeps_reflection_and_fluid(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        import eye_glint
        import tearfilm_soft

        mat = tearfilm_soft._material(portrait=True)
        try:
            tree = mat.node_tree
            eye_glint._water_shader(tree, portrait=True)
            bs = tree.nodes["Principled BSDF"]
            tint = bs.inputs["Base Color"].links[0].from_node
            old = np.array([tuple(tint.inputs[i].default_value) for i in (1, 2)])
            links = [(link.from_socket, link.to_socket) for link in tree.links]
            orbit._tint_waterline(mat, np.array([0.11, 0.047, 0.024]))
            self.assertEqual(links, [(link.from_socket, link.to_socket) for link in tree.links])
            for i, gain in enumerate((0.5, 0.59), 1):
                now = tint.inputs[i].default_value
                np.testing.assert_allclose(now[:3], old[i - 1, :3] * gain, rtol=1e-6)
                self.assertEqual(now[3], 1)
        finally:
            bpy.data.materials.remove(mat)

    def test_corner_keeps_diffuse_luminance_through_wet_dry_mix(self):
        rgb = np.array([[0.105, 0.036, 0.024], [0.169, 0.051, 0.039]])
        luma = np.array([0.2126, 0.7152, 0.0722])
        unchanged = orbit._duct_colors(rgb, [0.09, 0.03, 0.02])
        np.testing.assert_array_equal(unchanged, rgb)
        t = np.linspace(0, 1, 13)
        blend = np.column_stack((1 - t, t))
        before = blend @ rgb
        for amount, gain in ((1, 1), (1.5, 0.96), (2, 0.92), (4, 0.92)):
            lid = amount * rgb.mean(0)
            after = blend @ orbit._duct_colors(rgb, lid)
            np.testing.assert_allclose(after @ luma, before @ luma)
            np.testing.assert_allclose(after[:, 0] - after[:, 1], gain * (before[:, 0] - before[:, 1]))

    def test_corner_material_keeps_fluid_and_camera_reflection(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        import eye_glint
        import tearfilm_soft

        mat = tearfilm_soft._material(duct=True, portrait=True)
        try:
            tree = mat.node_tree
            eye_glint._water_shader(tree, portrait=True, duct=True)
            links = [(link.from_socket, link.to_socket) for link in tree.links]
            tint = orbit._fluid_mix(mat)
            old = np.array([tuple(tint.inputs[i].default_value) for i in (1, 2)])
            lid = np.array([0.22, 0.13, 0.08])
            orbit._tint_duct(mat, lid)
            new = np.array([tuple(tint.inputs[i].default_value) for i in (1, 2)])
            self.assertEqual(links, [(link.from_socket, link.to_socket) for link in tree.links])
            np.testing.assert_allclose(new[:, :3], orbit._duct_colors(old[:, :3], lid), rtol=1e-6)
            np.testing.assert_array_equal(new[:, 3], old[:, 3])
        finally:
            bpy.data.materials.remove(mat)

    def test_registration_and_closed_layout(self):
        d, a = self.detail, self.actor
        before = a.vertices.copy()
        (mask, distance, confidence), coords = self.fields(self.folds)
        for ids in (d.faces[d.slots != self.slot], d.cut, d.rings["l-eye"][:4], d.rings["r-eye"][:4]):
            self.assertFalse(mask[ids].any())
            self.assertFalse(confidence[ids].any())
        p = d.evaluate(before) * 1000
        height = p[:, 1] - orbit._margins(d, p)[0]
        for side, target, strength in ((-1, 2, 0.65), (1, 3, 0.9)):
            ids = (mask > 0.5) & (side * p[:, 0] > 0)
            self.assertGreater(np.count_nonzero(ids), 20)
            # Skin starts feathering inward while the measured crease keeps its full contrast.
            self.assertTrue(np.all(confidence[ids] <= strength + 1e-7))
            self.assertGreater(np.count_nonzero(confidence[ids] > mask[ids] * strength + 0.04), 4)
            core = ids & (mask == 1.0)
            self.assertTrue(core.any())
            np.testing.assert_allclose(confidence[core], strength, atol=1e-7)
            np.testing.assert_allclose(distance[ids], height[ids] - target, atol=1e-6)
        closed = d.evaluate(before + a.deltas[0][0]) * 1000
        np.testing.assert_allclose(coords[:, 1], (closed[:, 1] - 730) * 1.65, atol=2e-5)
        np.testing.assert_array_equal(before, a.vertices)

    def fields(self, folds):
        fields, coords = orbit._plate(self.detail, self.actor, self.slot, folds)
        return fields.T, coords

    def test_abstain_and_seek(self):
        (mask, _, strength), coords = self.fields(None)
        self.assertFalse(strength.any())
        measured, same = self.fields(self.folds)
        np.testing.assert_array_equal(mask, measured[0])
        np.testing.assert_array_equal(coords, same)
        exposure = [orbit._closure(dict(blink=k)) for k in (0, 0.49, 1, 0.49, 0)]
        np.testing.assert_allclose(exposure, [0, 0.5, 1, 0.5, 0])

    def test_tear_trough_stays_off_lashes_and_upper_lid(self):
        d, a = self.detail, self.actor
        p = d.evaluate(a.vertices) * 1000
        lower = orbit._margins(d, p)[1]
        trace = dict(belowMm=[[6.25] * 5, [5.25] * 5], contrast=[0.18, 0.25])
        previous = p.copy()
        distance, weight, depth = tear_trough.fields(d, p, lower, self.slot, trace).T
        np.testing.assert_allclose(depth, (lower - p[:, 1]).clip(-12, 12), atol=1e-5)
        # Guard all interpolated points on triangles touching the free margin.
        active = d.faces[(weight[d.faces] > 0).any(axis=1)]
        self.assertGreater(depth[active].min(), 1.5)
        self.assertLessEqual(weight.max() * tear_trough.pressure(dict(blink=1, cheek=1)), 1.36)
        weak = tear_trough.fields(d, p, lower, self.slot, dict(trace, contrast=[0.09, 0.09]))
        strong = tear_trough.fields(d, p, lower, self.slot, dict(trace, contrast=[0.32, 0.32]))
        self.assertGreater(np.count_nonzero(strong[:, 1]), np.count_nonzero(weak[:, 1]))
        np.testing.assert_array_equal(strong[:, 0], weak[:, 0])
        for eye in ("r-eye", "l-eye"):
            np.testing.assert_array_equal(weight[d.rings[eye][:5]], 0)
        np.testing.assert_array_equal(weight[d.faces[d.slots != self.slot]], 0)
        np.testing.assert_array_equal(weight[lower - p[:, 1] <= 2.45], 0)
        for side, feature in zip((-1, 1), trace["belowMm"]):
            used = (side * p[:, 0] > 0) & (weight > 0.15)
            self.assertGreater(used.sum(), 32)
            self.assertLess(distance[used].min(), -0.5)
            self.assertGreater(distance[used].max(), 0.5)
            height = lower[used] - p[used, 1] - distance[used]
            np.testing.assert_allclose(height, feature[0], atol=1e-4)
        np.testing.assert_array_equal(previous, p)
        poses = [dict(), dict(blink=1), dict(smile=1), dict(cheek=1, blink=1), dict()]
        order = [3, 0, 1, 2, 0, 4]
        np.testing.assert_allclose(
            [tear_trough.pressure(poses[i]) for i in order], [1.36, 1, 1.09, 1.27, 1, 1]
        )

    def test_only_recovered_shallow_folds_share_the_shoulder(self):
        from types import SimpleNamespace

        signal = SimpleNamespace(type="OUTPUT_AOV", aov_name="SkinSignal")
        other = SimpleNamespace(type="OUTPUT_AOV", aov_name="HairSignal")
        shallow = [0.08, 0.19]
        self.assertEqual(tear_trough._softness([other], shallow), 0)
        self.assertEqual(tear_trough._softness([other, signal], shallow), 1)
        self.assertAlmostEqual(tear_trough._softness([signal], [0.15, 0.275]), 0.5)
        for pair in ([0.15, 0.35], [0.35, 0.15]):
            self.assertEqual(tear_trough._softness([signal], pair), 0)

    def test_balance_affects_only_duplicate_tint_and_compression(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        from skin_folds import Relief

        d, a = self.detail, self.actor
        relief = Relief(d, a)
        points = d.evaluate(a.vertices) * 1000
        margin = orbit._margins(d, points)[1]
        signal = SimpleNamespace(type="OUTPUT_AOV", aov_name="SkinSignal")
        mat = SimpleNamespace(node_tree=SimpleNamespace(nodes=[signal]))
        mesh = SimpleNamespace(materials={self.slot: mat})
        face = SimpleNamespace(vertices=a.vertices * [1, 0.97, 1], weights={"blink": 0.4})
        base = relief.heights(face)
        self.assertTrue(np.all(np.abs(base[6:8]).max(1) > 0))
        for enabled, contrast, amount in ((False, 0.19, 0), (True, 0.19, 1), (True, 0.35, 0)):
            trace = dict(belowMm=[[6.25] * 5, [5.25] * 5], contrast=[0.18, contrast])
            with patch.object(tear_trough, "bind") as bind:
                tear_trough.TearTrough(
                    mesh, self.slot, d, points, margin, trace, relief=relief if enabled else None
                )
            kwargs = bind.call_args.kwargs
            self.assertEqual(kwargs["balance"], amount)
            old = tear_trough._tint_weights(kwargs["soft"], 0.0)
            np.testing.assert_allclose(tear_trough._tint_weights(**kwargs), np.array(old) * (1 - 0.54 * amount))
            expected = base.copy()
            expected[6] *= 1 - 0.45 * amount
            expected[7] *= 1 - 0.65 * amount
            np.testing.assert_array_equal(relief.heights(face), expected)
            relief.heights(SimpleNamespace(vertices=a.vertices, weights={}))
            np.testing.assert_array_equal(relief.heights(face), expected)

    def test_bump_preserves_input_normals(self):
        self._check_bump(False)

    def test_skin_signal_preserves_bump_and_softens_crease(self):
        self._check_bump(True)

    def _check_bump(self, signal):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        mesh = bpy.data.meshes.new("Lid")
        mat = bpy.data.materials.new("Skin")
        try:
            mesh.vertices.add(self.detail.vertex_count)
            mat.use_nodes = True
            mesh.materials.append(mat)
            tree = mat.node_tree
            bs = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
            base = tree.nodes.new("ShaderNodeRGB").outputs[0]
            tree.links.new(base, bs.inputs["Base Color"])
            names = ("Normal", "Coat Normal")
            normal = [tree.nodes.new("ShaderNodeNormalMap").outputs[0] for _ in names]
            for key, socket in zip(names, normal):
                tree.links.new(socket, bs.inputs[key])
            plate = orbit._plate(self.detail, self.actor, self.slot, self.folds)
            opening = orbit._adjust(mesh, 0, np.zeros_like(plate[0]), plate, (0.2, 0.1, 0.1, 1))
            self.assertTrue(opening.is_linked)
            for key, socket in zip(names, normal):
                bump = bs.inputs[key].links[0].from_node
                self.assertEqual(bump.type, "BUMP")
                self.assertEqual(bump.inputs["Normal"].links[0].from_socket, socket)
            points = self.detail.evaluate(self.actor.vertices) * 1000
            if signal:
                tree.nodes.new("ShaderNodeOutputAOV").aov_name = "SkinSignal"
            trace = dict(belowMm=[[6.25] * 5, [5.25] * 5], contrast=[0.18, 0.19])
            trough = tear_trough.TearTrough(
                mesh, 0, self.detail, points, orbit._margins(self.detail, points)[1], trace
            )
            self.assertTrue(trough.control.is_linked)
            tint = bs.inputs["Base Color"].links[0].from_node
            pigment = tint.inputs["Scale"].links[0].from_node
            self.assertAlmostEqual(pigment.inputs[1].default_value, -0.26 if signal else -0.64)
            groove = pigment.inputs[0].links[0].from_socket
            trough.apply(dict(blink=1))
            self.assertAlmostEqual(trough.control.default_value, 1.09, places=5)
            trough.apply({})
            self.assertAlmostEqual(trough.control.default_value, 1.0)
            for name in names:
                bump = bs.inputs[name].links[0].from_node
                self.assertEqual(bump.type, "BUMP")
                self.assertEqual(bump.inputs["Normal"].links[0].from_node.type, "BUMP")
                self.assertEqual(bump.inputs["Height"].links[0].from_socket, groove)
                self.assertAlmostEqual(bump.inputs["Distance"].default_value, 0.000060)
        finally:
            bpy.data.meshes.remove(mesh)
            bpy.data.materials.remove(mat)


if __name__ == "__main__":
    unittest.main(argv=["test_orbit"])
