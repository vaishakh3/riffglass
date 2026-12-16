"""Checks for the optional fitted cloth. The last test runs in Blender without rendering."""

from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fabric


def grid(ids):
    a, b, c, d = ids[:-1, :-1], ids[1:, :-1], ids[1:, 1:], ids[:-1, 1:]
    return np.stack((a, b, c, a, c, d), axis=2).reshape(-1, 3)


class FabricTest(unittest.TestCase):
    def test_folds_follow_the_signed_shape_and_preserve_seams(self):
        p = (
            np.array(
                [[0, 608, 44], [1, 605, 44], [-1, 605, 44], [-67, 494, 65], [35, 475, 101], [0, 553, 79]],
                dtype="f",
            )
            * 0.001
        )
        v = np.vstack((p, p[3:]))
        n = np.tile(np.array([0, 0, 1], dtype="f"), (len(v), 1))
        parts = [
            SimpleNamespace(name=name, faces=np.arange(i * 3, i * 3 + 3)[None])
            for i, name in enumerate(("OutfitNeck", "OutfitYoke", "OutfitLock0"), start=0)
        ]
        dp = np.zeros_like(v)
        dp[3:5, 2] = dp[6:8, 2] = 0.0041
        a = SimpleNamespace(vertices=v, normals=n, parts=parts, deltas=[(dp, n * 0)], shapes=["inhale"])
        source = SimpleNamespace(actors={"outfit": a, "face": object()})
        before = [x.copy() for x in (v, n, *a.deltas[0])]
        shot = fabric.tailor(source)
        self.assertIs(shot.actors["face"], source.actors["face"])
        b = shot.actors["outfit"]
        for x, y, z in zip(before, (v, n, *a.deltas[0]), (b.vertices, b.normals, *b.deltas[0])):
            np.testing.assert_array_equal(x, y)
            np.testing.assert_array_equal(x[:3], z[:3])
            np.testing.assert_array_equal(z[3:6], z[6:])
            self.assertFalse(np.shares_memory(y, z))
        # The extension of the garment remains positive but is less at the
        # top of the slack fold than on the original fully taut panel.
        self.assertGreater(b.vertices[3, 2] - v[3, 2], 0.002)
        self.assertGreater(b.deltas[0][0][3, 2], 0)
        self.assertLess(b.deltas[0][0][3, 2], dp[3, 2])
        a.shapes = ["other"]
        with self.assertRaises(ValueError):
            fabric.tailor(source)

    def test_transport_follows_oblique_surface(self):
        tangent = np.array([[1, 0.4, -0.12], [-0.22, 1, 0.19]])
        normal = np.cross(*tangent)
        normal /= np.linalg.norm(normal)
        for layer, xyz in (
            ("merino", [-69, 498, 64]),
            ("jersey", [9, 521, 77]),
            ("denim", [61, 586, -3]),
        ):
            for w in (0, 1):
                origin = np.array(xyz, dtype=float)[None]
                _, n = fabric._fit(origin, normal[None], layer, w)
                self.assertAlmostEqual(np.linalg.norm(n), 1)
                self.assertGreater(np.linalg.norm(n - normal), 0.008)

                # Derive surface tangents independently on each side of the
                # fold. The transported normal must be perpendicular to both.
                def offset(d):
                    p = origin + d
                    return p + fabric._offset(p, layer, w)

                step = tangent * 0.002
                actual = (offset(step) - offset(-step)) / 0.004
                np.testing.assert_allclose(actual @ n.T, 0, atol=2e-6)

    def test_rib_carries_over_shoulders_without_closing_the_neck(self):
        # Two side sections in rest millimetres. The outer shell must still
        # clear the rib after the shoulder and standing collar are eased.
        stand = np.array([[-65, 589.2, 24], [64.9, 589.5, 24]])
        band = np.array([[-53.4, 585, 24], [54.7, 585, 24]])
        for w in (0, 1):
            coat = stand + fabric._offset(stand, "denim", w)
            rib = band + fabric._offset(band, "jersey", w)
            gap = abs(coat[:, 0]) - abs(rib[:, 0])
            self.assertTrue(np.all((gap > 0.5) & (gap < 4.0)))
            # A little fullness under the turn, with the front opening and
            # the buried return fixed in their original positions.
            q = np.array([[-52, 571, 40], [52, 571, 40], [0, 571, 72], [42, 583, 31]], float)
            move = fabric._offset(q, "jersey", w)
            self.assertLess(move[0, 0], -2)
            self.assertGreater(move[1, 0], 2)
            np.testing.assert_array_equal(move[2:], 0)

    def test_indigo_facing_meets_pale_weft_at_the_nape(self):
        # Follow the material from the back of the neck to the open front.
        vertices = np.array([[50, 590, z] for z in (-14, 20, 33, 44, 60, 74)]) * 0.001
        part = SimpleNamespace(name="OutfitStandL", faces=np.arange(6).reshape(2, 3))
        _, distance = fabric.fields(SimpleNamespace(vertices=vertices, parts=[part]))
        t = fabric._ease(distance[:, 2] / 33)
        np.testing.assert_array_equal(t[:2], 0)
        self.assertTrue(0 < t[2] < t[3] < 1)
        np.testing.assert_array_equal(t[-2:], 1)

    def test_stitch_spacing_in_both_charts(self):
        # Nonuniform triangles and shuffled indices emulate exported UV charts.
        row, col = np.mgrid[:18, :74]
        mm = np.stack((0.6 * col**1.3, 2.7 * row, 0 * row), axis=2)
        for side in ("L", "R"):
            ids = np.random.default_rng(3).permutation(row.size).reshape(row.shape)
            vertices = np.zeros((row.size, 3))
            vertices[ids] = mm * 0.001
            faces = grid(ids if side == "R" else ids[:, ::-1])
            part = SimpleNamespace(name="OutfitPoint" + side, faces=faces)
            a = SimpleNamespace(vertices=vertices, parts=[part])
            rest, cut = fabric.fields(a)
            self.assertTrue(rest.flags.c_contiguous and cut.dtype == np.float32)
            np.testing.assert_allclose(rest[ids], mm, atol=1e-5)
            for i, j in ((14, 3), (12, 6)):
                np.testing.assert_array_equal(cut[ids[: i + 1, j], 0], 0)
                np.testing.assert_array_equal(cut[ids[i, j:], 0], 0)
            np.testing.assert_array_equal(cut[ids[:, 0], 1], 0)
            np.testing.assert_array_equal(cut[ids[-1], 1], 0)
            self.assertAlmostEqual(cut[ids[13, 38], 0], 2.7, places=5)
            self.assertAlmostEqual(cut[ids[-2, 38], 1], 2.7, places=5)
            self.assertGreater(cut[ids[-1, 0], 0], 8.1)
            faces[0, 2] = faces[0, 1]
            with self.assertRaises(ValueError):
                fabric.fields(a)

    def test_collar_fold_turns_and_notch_stays_fixed(self):
        parts, shared = {}, []
        mm = np.zeros((192, 3))
        n = np.zeros_like(mm)
        for side, sign, start in (("L", -1, 0), ("R", 1, 96)):
            stand = np.arange(start, start + 24).reshape(6, 4)
            blade = np.arange(start + 24, start + 96).reshape(18, 4)
            mm[stand, 0] = 60 * sign
            mm[stand, 1] = np.arange(585, 591)[:, None]
            mm[blade, 0] = (60 + np.arange(18)[:, None]) * sign
            mm[blade, 1] = 590
            mm[stand, 2] = mm[blade, 2] = [80, 43, 25, 0]
            n[stand, 0], n[blade, 1] = sign, 1
            parts["OutfitStand" + side] = grid(stand[:, ::-sign])
            parts["OutfitPoint" + side] = grid(blade[:, ::sign])
            shared.append((stand[-1], blade[0]))
        before = mm.copy()
        fabric._round_edge(mm, n, parts)
        for a, b in shared:
            np.testing.assert_array_equal(mm[a], mm[b])
            np.testing.assert_array_equal(mm[a[0]], before[a[0]])
            np.testing.assert_allclose(n[a[2:]], -n[b[2:]])
            self.assertGreater(abs(mm[a[-1], 0]), abs(before[a[-1], 0]))
            self.assertLess(mm[a[-1], 1], before[a[-1], 1])

    def test_blender_materials(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        mesh = bpy.data.meshes.new("Fabric check")
        materials = []
        try:
            parts = []
            for name in ("OutfitStandL", "OutfitJersey", "OutfitBrass", "OutfitNeck"):
                mat = bpy.data.materials.new(name)
                materials.append(mat)
                mat.use_nodes = True
                tree = mat.node_tree
                bs = tree.nodes["Principled BSDF"]
                for key, kind in (("Normal", "NormalMap"), ("Base Color", "RGB"), ("Roughness", "Value")):
                    node = tree.nodes.new("ShaderNode" + kind)
                    tree.links.new(node.outputs[0], bs.inputs[key])
                mesh.materials.append(mat)
                parts.append(SimpleNamespace(name=name, faces=np.array([[0, 1, 2]])))
            mesh.vertices.add(3)
            actor = SimpleNamespace(parts=parts, vertices=np.eye(3) * 0.1)
            rig = SimpleNamespace(
                source=SimpleNamespace(actors={"outfit": actor}),
                objects={"outfit": SimpleNamespace(data=mesh)},
            )
            fabric.bind(rig)
            result = np.empty((3, 3), dtype="f")
            mesh.attributes[fabric._REST].data.foreach_get("vector", result.ravel())
            np.testing.assert_allclose(result, 100 * np.eye(3))
            for i, mat in enumerate(materials):
                tree = mat.node_tree
                inputs = tree.nodes["Principled BSDF"].inputs
                normal = inputs["Normal"].links[0].from_node
                self.assertEqual(inputs["Roughness"].links[0].from_node.type, "VALUE")
                if i >= 2:
                    self.assertEqual(normal.type, "NORMAL_MAP")
                    self.assertEqual(inputs["Base Color"].links[0].from_node.type, "RGB")
                    continue
                self.assertEqual(normal.type, "BUMP")
                self.assertEqual(normal.inputs["Normal"].links[0].from_node.type, "NORMAL_MAP")
                self.assertEqual(inputs["Base Color"].links[0].from_node.type, "MIX_RGB")
                self.assertEqual(any(n.type == "NEW_GEOMETRY" for n in tree.nodes), i == 0)
                self.assertFalse(any(n.type == "EMISSION" for n in tree.nodes))
                if i == 0:
                    dye = inputs["Base Color"].links[0].from_node
                    weft = dye.inputs[1].links[0].from_node
                    factor = weft.inputs[0].links[0].from_node
                    self.assertEqual(factor.inputs[0].links[0].from_socket.name, "Backfacing")
                    lining = factor.inputs[1].links[0].from_node
                    ramp = lining.inputs[0].links[0].from_node
                    self.assertEqual(ramp.interpolation_type, "SMOOTHSTEP")
                    self.assertEqual(ramp.inputs["Value"].links[0].from_socket.name, "Z")
                    self.assertAlmostEqual(ramp.inputs["From Max"].default_value, 33)
            with self.assertRaises(ValueError):
                fabric.bind(rig)
        finally:
            bpy.data.meshes.remove(mesh)
            for mat in materials:
                bpy.data.materials.remove(mat)


if __name__ == "__main__":
    unittest.main(argv=["test_fabric"])
