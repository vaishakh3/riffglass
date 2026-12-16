"""Headless tests on the pinned ring topology. The last test also checks Blender."""

import gzip
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import face_subdivision
import lip_film


def _fixture():
    # Use the actual quads and their shared mouth boundary. Reverse the
    # vertex order so a mistaken display-to-actor index is detectable.
    archive = Path(face_subdivision.__file__).resolve().parents[1] / "source" / "portrait.json.gz"
    head = json.loads(gzip.decompress(archive.read_bytes()))["head"]
    ids = [i for i, *_ in head["v"]]
    p = np.asarray([xyz for i, *xyz in reversed(head["v"])]) * 0.1
    quads = np.asarray(head["f"])[:, :, 0]
    parts = []
    for name, regions in (
        ("Mouth", ("mouth",)),
        ("Neck", ("neck",)),
        ("Face", ("skin",)),
        ("Socket", ("r-eye", "l-eye")),
    ):
        rows = [i for region in regions for i in head["regions"][region]]
        q = len(ids) - 1 - np.searchsorted(ids, quads[rows])
        parts.append(SimpleNamespace(name=name, faces=q[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)))
    actor = SimpleNamespace(
        name="face",
        parts=parts,
        vertices=p,
        colors=None,
        normals=np.zeros_like(p),
        uvs=np.zeros_like(p[:, :2]),
        shares=[],
        deltas=[],
    )
    return actor, face_subdivision.FaceSubdivision(actor, archive)


class LipTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.actor, cls.detail = _fixture()
        cls.film = lip_film.Film(cls.detail, cls.actor, 324)

    def test_bind_space_and_boundary(self):
        film, d = self.film, self.detail
        p = self.actor.vertices
        before = p.copy()
        fields = film.sample(p)
        self.assertEqual(fields.shape, (d.vertex_count, 3))
        for data in (film.coordinates, fields):
            self.assertTrue(data.flags.c_contiguous and data.dtype == np.float32)
            self.assertTrue(np.isfinite(data).all())
        inside = np.zeros(len(d.to_glb), bool)
        inside[film.rings[2:7]] = True
        allowed = np.r_[inside, inside[d.pair].any(1), inside[d.quads].any(1)]
        corners = film.rings[:, [0, 14]]
        for protected in (~allowed, d.cut, d.faces[d.slots != film.slot], corners):
            self.assertTrue((fields[protected] == 0).all())
        self.assertGreater(fields[film.rings[3, 7], 1], fields[film.rings[3, 26], 1])
        self.assertGreater(fields[film.rings[3, 7], 1], fields[film.rings[6, 7], 1])
        n, e = len(d.to_glb), len(d.pair)
        np.testing.assert_allclose(fields[n : n + e], fields[d.pair].mean(1))
        np.testing.assert_allclose(fields[n + e :], fields[d.quads].mean(1))
        np.testing.assert_array_equal(p, before)

    def test_invalid_landmarks(self):
        p = self.actor.vertices.copy()
        p[self.film.source[:, 5:10]] = 0
        with self.assertRaisesRegex(ValueError, "Degenerate"):
            lip_film.Film(self.detail, SimpleNamespace(parts=self.actor.parts, vertices=p), 324)

    def test_seed_rigid_motion_and_seek(self):
        film, p = self.film, self.actor.vertices
        coords = film.coordinates.copy()
        same = lip_film.Film(self.detail, self.actor, 324)
        other = lip_film.Film(self.detail, self.actor, 1489)
        np.testing.assert_array_equal(coords, same.coordinates)
        self.assertFalse(np.array_equal(coords, other.coordinates))
        neutral = film.sample(p)
        np.testing.assert_array_equal(neutral, other.sample(p))
        rot = np.array([[0, 1, 0], [0, 0, -1], [-1, 0, 0]])
        np.testing.assert_allclose(film.sample(p @ rot + [2, -1, -7]), neutral, atol=1e-6)
        film.sample(p * [1.12, 1.04, 0.96])
        np.testing.assert_array_equal(film.sample(p), neutral)
        np.testing.assert_array_equal(coords, film.coordinates)

    def test_local_strain(self):
        film, p = self.film, self.actor.vertices
        q = p.copy()
        q[:, 0] *= np.where(q[:, 0] < 0, 0.84, 1.16)
        left, right = film.rings[4, [6, 8]]
        neutral, moved = film.sample(p), film.sample(q)
        self.assertGreater(moved[left, 0], neutral[left, 0])
        self.assertLess(moved[right, 0], neutral[right, 0])

    def test_press_then_release(self):
        film, p = self.film, self.actor.vertices
        # Drop only the centre of the lower lip, from a pressed seal to an
        # open vowel. No global pose label or previous-frame state is used.
        index = film.rings[4, 7]
        side = film.rings[4, 5]
        neutral = film.sample(p)
        samples, profiles = [], []
        for mm in np.linspace(-1.2, 8.0, 93):
            q = p.copy()
            q[film.source[:, 7], 1] -= mm / 1000
            state = film.sample(q)
            samples.append(state[index])
            profiles.append(state[film.rings[:, 7], 1])
            self.assertEqual(state[side, 1], neutral[side, 1])
        _, wet, roll = np.asarray(samples).T
        # The strongest wet band moves towards the opening. The dry
        # edge changes much less, even though these points move together.
        self.assertGreater(profiles[0].argmax(), profiles[-1].argmax())
        change = profiles[-1] - profiles[0]
        self.assertLess(change[6], 0.05 * change[3])
        self.assertLess(wet[0], neutral[index, 1])
        self.assertGreater(wet[-1], neutral[index, 1])
        self.assertGreater(roll[0], roll[-1])
        self.assertGreaterEqual(np.diff(wet).min(), -1e-6)
        self.assertLess(np.diff(wet).max(), 0.07)

    def test_blender_layers(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        import hero_skin
        import pores
        import skin_folds

        for skin in (pores, hero_skin):
            mat = bpy.data.materials.new("Lip test")
            mesh = bpy.data.meshes.new("Lip test")
            try:
                mesh.vertices.add(self.detail.vertex_count)
                for _ in self.actor.parts:
                    mesh.materials.append(mat)
                mat.use_nodes = True
                tree = mat.node_tree
                bs = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
                normal = tree.nodes.new("ShaderNodeNormalMap").outputs["Normal"]
                rough = tree.nodes.new("ShaderNodeValue").outputs[0]
                tree.links.new(rough, bs.inputs["Roughness"])
                skin.finish(tree, bs, normal)
                skin_folds._shader(tree, [("ExamplePhase", "ExampleDepth")])
                previous = bs.inputs["Normal"].links[0].from_socket
                untouched = bs.inputs["Base Color"].default_value[:]
                before = np.full((len(mesh.vertices), 3), 0.25, dtype="f")
                mesh.vertices.foreach_set("co", before.ravel())
                rig = SimpleNamespace(
                    objects={"face": SimpleNamespace(data=mesh)},
                    source=SimpleNamespace(actors={"face": self.actor}),
                    face_subdivision=self.detail,
                )
                lips = lip_film.LipFilm(rig, seed=324)
                lips.apply(SimpleNamespace(poses={"face": self.actor}))
                bump = bs.inputs["Normal"].links[0].from_node
                self.assertEqual(bump.inputs["Normal"].links[0].from_socket, previous)
                self.assertEqual(bs.inputs["Coat Normal"].links[0].from_node, bump)
                for key in ("Roughness", "Coat Weight", "Coat Roughness"):
                    self.assertEqual(bs.inputs[key].links[0].from_node.operation, "MULTIPLY_ADD")
                self.assertFalse(bs.inputs["Base Color"].is_linked)
                self.assertEqual(bs.inputs["Base Color"].default_value[:], untouched)
                values = np.empty_like(self.film.coordinates)
                mesh.vertices.foreach_get("co", values.ravel())
                np.testing.assert_array_equal(values, before)
                mesh.attributes["LipSurface"].data.foreach_get("vector", values.ravel())
                np.testing.assert_array_equal(values, self.film.sample(self.actor.vertices))
                with self.assertRaises(ValueError):
                    lip_film.LipFilm(rig, seed=324)
            finally:
                bpy.data.meshes.remove(mesh)
                bpy.data.materials.remove(mat)


if __name__ == "__main__":
    unittest.main(argv=["test_lip_film"])
