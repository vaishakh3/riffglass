"""Run under CPython for the donor and relief checks, or Blender for the material."""

from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ear_detail
from test_lip_film import _fixture


class EarTest(unittest.TestCase):
    def setUp(self):
        self.actor, self.detail = _fixture()

    def test_chart_tracks_landmarks_on_both_sides(self):
        actor, d = self.actor, self.detail
        # Deliberately offset only one ear on the actual, shuffled donor.
        actor.vertices[actor.vertices[:, 0] < 0, 1] += 0.0015
        before = actor.vertices.copy()
        coords = ear_detail.chart(d, actor)
        self.assertEqual(coords.shape, (d.vertex_count, 3))
        self.assertTrue(np.isfinite(coords).all())
        self.assertTrue(coords.flags.c_contiguous and coords.dtype == np.float32)
        self.assertTrue((coords[:, 2] >= 0).all() and (coords[:, 2] <= 1).all())
        visible = coords[coords[:, 2] > 0, :2]
        self.assertGreater(len(visible), 1000)
        self.assertTrue((visible >= 0).all() and (visible <= 1).all())
        slot = next(i for i, p in enumerate(actor.parts) if p.name == "Face")
        for ids in (d.cut, d.faces[d.slots != slot], *d.rings.values()):
            self.assertTrue((coords[ids, 2] == 0).all())
        for _, anchors in ear_detail._ANCHORS:
            rim, lobe, ridge, joint = np.searchsorted(d.ids, anchors)
            np.testing.assert_allclose(
                coords[[rim, lobe], 1] * ear_detail._SIZE[1], [61, 11], atol=1e-5
            )
            np.testing.assert_allclose(
                coords[[ridge, joint], 0] * ear_detail._SIZE[0], [18, 40.5], atol=1e-5
            )
            self.assertEqual(coords[ridge, 2], 1)
        np.testing.assert_array_equal(before, actor.vertices)
        np.testing.assert_array_equal(coords, ear_detail.chart(d, actor))

    def test_collapsed_and_missing_landmarks(self):
        with self.assertRaisesRegex(ValueError, "Degenerate"):
            ear_detail.chart(self.detail, SimpleNamespace(vertices=np.zeros_like(self.actor.vertices)))
        self.detail.ids[self.detail.ids == 5414] = 5413
        with self.assertRaisesRegex(ValueError, "landmarks"):
            ear_detail.chart(self.detail, self.actor)

    def test_relief_is_smooth_and_bounded(self):
        rgba = ear_detail.image()
        self.assertEqual(rgba.shape, (*[i * ear_detail._PX for i in ear_detail._SIZE[::-1]], 4))
        np.testing.assert_array_equal(rgba, ear_detail.image())
        self.assertTrue((rgba > 0).all() and (rgba < 1.15).all())
        height = rgba[:, :, 3]
        for axis in (0, 1):
            self.assertLess(abs(np.diff(height, axis=axis)).max(), 0.04)

        def at(u, v):
            return rgba[int(v * ear_detail._PX), int(u * ear_detail._PX)]

        # A projecting tragus, recessed canal and a second notch below it.
        tragus, canal = at(33.6, 33.6), at(29.5, 34.8)
        self.assertGreater(tragus[3], canal[3] + 0.25)
        self.assertGreater(tragus[1], canal[1])
        self.assertGreater(canal[0], canal[2])
        self.assertGreater(at(25, 29)[3], at(29, 27)[3] + 0.2)
        self.assertGreater(at(16, 38)[3], at(24, 35)[3] + 0.1)

    def test_welded_material_in_blender(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        import hero_skin

        actor, d = self.actor, self.detail
        mesh = bpy.data.meshes.new("Ear test")
        mat = bpy.data.materials.new("Ear test")
        image = None
        try:
            mesh.vertices.add(d.vertex_count)
            positions = np.ascontiguousarray(d.evaluate(actor.vertices), dtype="f")
            mesh.vertices.foreach_set("co", positions.ravel())
            for _ in actor.parts:
                mesh.materials.append(mat)
            mat.use_nodes = True
            tree = mat.node_tree
            bs = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
            normal = tree.nodes.new("ShaderNodeNormalMap").outputs["Normal"]
            tone = tree.nodes.new("ShaderNodeRGB").outputs[0]
            tree.links.new(tone, bs.inputs["Base Color"])
            tree.links.new(tree.nodes.new("ShaderNodeValue").outputs[0], bs.inputs["Roughness"])
            hero_skin.finish(tree, bs, normal, pigment=tone)
            pore = bs.inputs["Normal"].links[0].from_socket
            rig = SimpleNamespace(
                objects={"face": SimpleNamespace(data=mesh)},
                source=SimpleNamespace(actors={"face": actor}),
                face_subdivision=d,
            )
            hero_skin.bind(rig, seed=324)

            def read(name):
                a = np.empty_like(positions)
                mesh.attributes[name].data.foreach_get("vector", a.ravel())
                return a

            before = read("SkinSurface"), read("SkinTransport")
            ear_detail.bind(rig)
            bump = bs.inputs["Normal"].links[0].from_node
            self.assertEqual(bs.inputs["Coat Normal"].links[0].from_node, bump)
            self.assertEqual(bump.inputs["Normal"].links[0].from_socket, pore)
            relief = bump.inputs["Height"].links[0]
            image = relief.from_node.image
            self.assertEqual(image.alpha_mode, "CHANNEL_PACKED")
            self.assertEqual(relief.from_socket.name, "Alpha")
            tint = bs.inputs["Base Color"].links[0].from_node
            self.assertEqual(tint.inputs[1].links[0].from_socket, tone)
            self.assertEqual(tint.inputs[2].links[0].from_node.image, image)
            coords = read(ear_detail._NAME)
            here = coords[:, 2] == 1
            away = coords[:, 2] == 0
            self.assertTrue(np.all(read("SkinSurface")[here, 0] > before[0][here, 0]))
            self.assertTrue(np.all(read("SkinTransport")[here, 2] < before[1][here, 2]))
            for name, original in zip(("SkinSurface", "SkinTransport"), before):
                np.testing.assert_array_equal(read(name)[away], original[away])
            moved = np.empty_like(positions)
            mesh.vertices.foreach_get("co", moved.ravel())
            np.testing.assert_array_equal(moved, positions)
            mesh.vertices.foreach_set("co", (positions + np.float32(0.03)).ravel())
            np.testing.assert_array_equal(read(ear_detail._NAME), coords)
            with self.assertRaises(ValueError):
                ear_detail.bind(rig)
        finally:
            bpy.data.meshes.remove(mesh)
            bpy.data.materials.remove(mat)
            if image is not None:
                bpy.data.images.remove(image)


if __name__ == "__main__":
    unittest.main(argv=["test_ear_detail"])
