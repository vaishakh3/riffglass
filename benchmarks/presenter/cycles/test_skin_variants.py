"""Test Cycles portrait material specialization with and without Blender."""

from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import skin_variants
from test_lip_film import _fixture


class SkinVariants(unittest.TestCase):
    def test_any_nonzero_corner_and_material_boundary(self):
        detail = SimpleNamespace(
            faces=np.array([[0, 1, 2], [2, 3, 4], [3, 4, 5], [5, 6, 7], [7, 8, 9], [10, 11, 12]]),
            slots=np.array([0, 0, 0, 0, 0, 1]),
        )
        active = np.zeros((13, 4), dtype=bool)
        active[2, 0] = True
        active[3, 1] = True
        active[5, 2] = True
        active[9, 3] = True
        variants = skin_variants._variants(detail, 0, active)
        self.assertEqual({k: rows.tolist() for k, rows in variants.items()}, {6: [2], 4: [3], 8: [4]})
        self.assertEqual(skin_variants._variants(detail, 1, active)[0].tolist(), [5])
        self.assertEqual(skin_variants._variants(detail, 3, active), {})

    def test_material_copies_in_blender(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        import ear_detail
        import hero_skin
        import lip_film
        import orbit
        import skin_finish
        import skin_folds
        import tear_trough

        actor, detail = _fixture()
        actor.shapes = ["blink"]
        actor.deltas = [(np.zeros_like(actor.vertices), None)]
        mesh = bpy.data.meshes.new("Variant test")
        material = bpy.data.materials.new("Variant test")
        rig = SimpleNamespace(
            objects={"face": SimpleNamespace(data=mesh)},
            source=SimpleNamespace(actors={"face": actor}),
            face_subdivision=detail,
        )
        image = None
        try:
            p = detail.evaluate(actor.vertices)
            mesh.from_pydata(p.tolist(), [], detail.faces.tolist())
            for _ in actor.parts:
                mesh.materials.append(material)
            mesh.polygons.foreach_set("material_index", detail.slots)
            material.use_nodes = True
            tree = material.node_tree
            bs = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
            normal = tree.nodes.new("ShaderNodeNormalMap").outputs["Normal"]
            tone = tree.nodes.new("ShaderNodeRGB").outputs[0]
            tree.links.new(tone, bs.inputs["Base Color"])
            tree.links.new(tree.nodes.new("ShaderNodeValue").outputs[0], bs.inputs["Roughness"])
            hero_skin.finish(tree, bs, normal, pigment=tone)
            hero_skin.bind(rig, seed=31)
            ear_detail.bind(rig)
            image = next(n.image for n in tree.nodes if n.type == "TEX_IMAGE")
            folds = skin_folds.Folds(rig)
            slot = folds.relief.slot
            lip = lip_film.LipFilm(rig, seed=31, portrait=True)
            finish = skin_finish.SkinFinish(rig, folds.relief, balanced=True)
            pigment = orbit._paint(detail, actor, slot)
            plate = orbit._plate(detail, actor, slot, None)
            orbit._adjust(mesh, slot, pigment, plate, (0.5, 0.5, 0.5, 1))
            lower = orbit._margins(detail, p * 1000)[1]
            trace = dict(belowMm=[[6.25] * 5, [5.25] * 5], contrast=[0.18, 0.25])
            tear_trough.TearTrough(mesh, slot, detail, p * 1000, lower, trace)

            # Every pose has the same allocation. Only the original material
            # can read changing lid and trough inputs.
            support = skin_variants._support(mesh, folds.relief, lip.film)
            skin_variants.bind(rig, folds.relief, lip.film)
            slots = np.empty_like(detail.slots)
            mesh.polygons.foreach_get("material_index", slots)
            protected = (detail.slots != slot) | support[detail.faces, 0].any(1)
            np.testing.assert_array_equal(slots[protected], detail.slots[protected])
            self.assertGreater(np.sum(~protected), len(slots) // 2)
            self.assertTrue((slots[~protected] >= len(actor.parts)).all())
            self.assertEqual(len(mesh.vertices), detail.vertex_count)
            self.assertEqual(len(mesh.polygons), len(detail.faces))
            for index in np.unique(slots[~protected]):
                nodes = mesh.materials[index].node_tree.nodes
                fields = {n.attribute_name: n.outputs["Vector"] for n in nodes if n.type == "ATTRIBUTE"}
                self.assertEqual(next(n.image for n in nodes if n.type == "TEX_IMAGE"), image)
                for name in ("OrbitalTint", "LidPlate", "TearTrough"):
                    self.assertFalse(fields[name].is_linked)
                used = support[detail.faces[slots == index]].any(axis=(0, 1))
                layers = (
                    "LipSurface", "FinishFilm", "PinnaChart", "ForeheadDepth", "CanthusDepth", "CheekDepth",
                )
                for name, enabled in zip(layers, used[1:]):
                    self.assertEqual(fields[name].is_linked, enabled)
                for name in ("SkinSurface", "SkinTransport"):
                    out = fields[name].links[0].to_node.outputs
                    self.assertEqual(out["X"].is_linked, used[2])
                    self.assertTrue(out["Y"].is_linked and out["Z"].is_linked)

            for scale, blink in ((1.0, 0), (0.96, 1), (1.0, 0)):
                pose = SimpleNamespace(vertices=actor.vertices * scale, weights={"blink": blink})
                shot = SimpleNamespace(poses={"face": pose})
                for layer in (folds, lip, finish):
                    layer.apply(shot)
                for col, name in ((1, "LipSurface"), (2, "FinishFilm"), (4, "ForeheadDepth"),
                                  (5, "CanthusDepth"), (6, "CheekDepth")):
                    data = np.empty((detail.vertex_count, 3), dtype="f")
                    mesh.attributes[name].data.foreach_get("vector", data.ravel())
                    self.assertFalse(data[~support[:, col]].any())
                after = np.empty_like(slots)
                mesh.polygons.foreach_get("material_index", after)
                np.testing.assert_array_equal(after, slots)
            with self.assertRaisesRegex(ValueError, "original"):
                skin_variants.bind(rig, folds.relief, lip.film)
        finally:
            copies = list(mesh.materials)[len(actor.parts):]
            bpy.data.meshes.remove(mesh)
            for mat in [material, *copies]:
                bpy.data.materials.remove(mat)
            if image:
                bpy.data.images.remove(image)


if __name__ == "__main__":
    unittest.main(argv=["test_skin_variants"])
