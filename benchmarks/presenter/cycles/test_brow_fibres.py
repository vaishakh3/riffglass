"""Check shaped brow fibres on a patch with a known nonuniform lift."""

from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]

from brow_fibres import BrowFibres
from cast import INES, MIRA
import lashes


def _fixture(actor=MIRA):
    # The same 5 square sections and a point as the native actor. Start
    # with mirrored halves so asymmetric combing is easy to detect.
    t = np.tile(np.linspace(0, 1, 174), 2)
    side = np.repeat([-1, 1], 174)
    row = np.sin(t * 315)
    u = np.array([0, 0.12, 0.34, 0.61, 0.84, 1])
    fan = np.exp(-((t / 0.126) ** 2))
    x = (11.2 + 40.5 * t[:, None] + (6 - 4.5 * fan[:, None]) * u) * side[:, None]
    y = 743.3 + 3 * np.sin(3 * t) + 2.6 * row
    y = y[:, None] + (4.3 * fan - 1.68 * row + 0.8 - 2 * t)[:, None] * u
    z = np.broadcast_to([111.915, 112.2, 112.46, 112.52, 112.47, 112.31], x.shape)
    centers = 0.001 * np.stack((x, y, z), axis=-1)
    axes = 0.000052 * np.array([[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]])
    rings = centers[:, :-1, None] + axes
    points = np.concatenate((rings.reshape(len(t), 20, 3), centers[:, -1:]), axis=1).reshape(-1, 3)
    tris = [(0, 2, 1), (0, 3, 2)]
    for k in range(4):
        for j in range(0, 16, 4):
            a, b = j + k, j + (k + 1) % 4
            tris.extend([(a, b, b + 4), (a, b + 4, a + 4)])
        tris.append((16 + k, 16 + (k + 1) % 4, 20))
    faces = (np.array(tris) + 21 * np.arange(len(t))[:, None, None]).reshape(-1, 3)
    colors = np.full_like(points, 0.0437 if actor == MIRA else 0.0252)
    brows = SimpleNamespace(
        vertices=points, colors=colors, parts=[SimpleNamespace(name="Brows", faces=faces)]
    )
    skin = 0.001 * np.array([[-64, 730, 112], [64, 730, 112], [64, 758, 112], [-64, 758, 112]])
    face = SimpleNamespace(vertices=skin, parts=[SimpleNamespace(name="Face")])
    detail = SimpleNamespace(
        to_glb=np.arange(4),
        quads=np.array([[0, 1, 2, 3]]),
        brow_quads=np.array([True]),
        evaluate=lambda v: v,
        faces=np.array([[0, 1, 2], [0, 2, 3]]),
        slots=np.zeros(2),
    )
    src = SimpleNamespace(actors=dict(face=face, brows=brows))

    def frame(lift=0, turn=np.eye(3)):
        def move(v):
            p = v.copy()
            p[:, 1] += lift * (0.003 - 0.016 * p[:, 0])
            return p @ turn.T

        normal = np.broadcast_to(turn[:, 2], skin.shape)
        f = SimpleNamespace(vertices=move(skin), normals=normal)
        b = SimpleNamespace(vertices=move(points))
        return SimpleNamespace(poses=dict(face=f, brows=b))

    return src, detail, frame, centers


class BrowTest(unittest.TestCase):
    def test_normal_split_only_when_the_entire_station_moves_together(self):
        src, _, _, _ = _fixture()
        obj = src.actors["brows"]
        rings, tips = lashes._rings(obj)
        faces = obj.parts[0].faces
        old = faces[2, 0]
        faces[2, 0] = len(obj.vertices)
        obj.vertices = np.vstack([obj.vertices, obj.vertices[old]])
        obj.colors = np.vstack([obj.colors, obj.colors[old]])
        obj.shares = [np.ones((len(obj.vertices), 1))]
        obj.deltas = [(np.zeros_like(obj.vertices), np.zeros_like(obj.vertices))]
        obj.deltas[0][1][-1, 0] = 0.5  # shading only
        new_rings, new_tips = lashes._rings(obj)
        np.testing.assert_array_equal(new_rings, rings)
        np.testing.assert_array_equal(new_tips, tips)
        for arr in (obj.vertices, obj.colors, obj.shares[0], obj.deltas[0][0]):
            value = arr[-1, 0]
            arr[-1, 0] += 0.000001
            with self.assertRaisesRegex(ValueError, "corner motion"):
                lashes._rings(obj)
            arr[-1, 0] = value

    def test_opt_in_and_taper(self):
        src, detail, frame, centers = _fixture()
        rig = SimpleNamespace(source=src, face_subdivision=detail)
        eyes = SimpleNamespace(seams=[], bind=np.eye(4))
        self.assertIsInstance(lashes._Groom(rig, eyes).brows, lashes._Brows)
        groom = lashes._Groom(rig, eyes, brow_fit=MIRA).brows
        self.assertIsInstance(groom, BrowFibres)
        p = groom.positions(frame())
        np.testing.assert_array_equal(p, BrowFibres(src, detail, MIRA).positions(frame()))
        self.assertEqual(p.shape, centers.shape)
        self.assertTrue(np.all(p[:, 0, 2] + groom.radius[:, 0] < 0.112))
        self.assertTrue(np.all(p[:, 1:, 2] - groom.radius[:, 1:] > 0.112))
        self.assertTrue(np.all((groom.radius > 0) & (groom.radius < 70e-6)))
        self.assertTrue(np.all(np.diff(groom.radius[:, 1:], axis=1) < 0))
        self.assertGreater(np.std(groom.radius[:, 1]), 10e-6)
        self.assertGreater(np.std(groom.pigment), 0.04)
        other, face, _, _ = _fixture(INES)
        self.assertGreater(BrowFibres(other, face, INES).pigment.mean(), groom.pigment.mean())
        left, right = np.split(p, 2)
        self.assertGreater(np.abs(left[:, -1, 1] - right[:, -1, 1]).mean(), 0.0004)
        x = abs(p[:, 0, 0])
        growth = p[:, -1] - p[:, 0]
        self.assertGreater(growth[x < 0.014, 1].mean(), 0.003)
        self.assertLess(growth[x > 0.048, 1].mean(), -0.0004)

    def test_nonuniform_lift_turn_and_seek(self):
        src, detail, frame, centers = _fixture()
        fit = BrowFibres(src, detail, MIRA)
        original = fit.positions(frame())
        np.testing.assert_allclose(original[:, 0], centers[:, 0], atol=1e-14)
        turn = np.array([[0, 0, 1], [0, 1, 0], [-1, 0, 0]])
        for level in (0.5, 1.0, 0.2):
            pose = frame(level, turn)
            expected = original.copy()
            expected[:, :, 1] += level * (0.003 - 0.016 * original[:, :, 0])
            actual = fit.positions(pose)
            np.testing.assert_allclose(actual, expected @ turn.T, atol=1e-14, rtol=0)
            roots = pose.poses["brows"].vertices[fit.roots].mean(1)
            np.testing.assert_array_equal(actual[:, 0], roots)
        np.testing.assert_array_equal(fit.positions(frame()), original)

    def test_missed_support(self):
        src, detail, _, _ = _fixture()
        src.actors["face"].vertices[:, 2] = 0.09
        with self.assertRaisesRegex(ValueError, "skin patch"):
            BrowFibres(src, detail, MIRA)

    def test_blender_attributes(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        src, detail, frame, _ = _fixture()
        fit = BrowFibres(src, detail, MIRA)
        rig = SimpleNamespace(scene=bpy.context.scene)
        obj = lashes._fibres(bpy, rig, "BrowTest", fit.radius, fit.pigment, 0.73)
        data, material = obj.data, obj.data.materials[0]
        try:
            p = fit.positions(frame(0.82))
            lashes._place(obj, p)
            self.assertEqual(len(data.curves), len(p))
            xyz = np.empty(p.shape, dtype="f")
            data.attributes["position"].data.foreach_get("vector", xyz.ravel())
            np.testing.assert_allclose(xyz, p[..., [0, 2, 1]] * [1, -1, 1])
            for key, values in (("MiraTone", fit.pigment - 0.73), ("radius", fit.radius)):
                found = np.empty(values.shape, dtype="f")
                data.attributes[key].data.foreach_get("value", found.ravel())
                np.testing.assert_array_equal(found, values.astype("f"))
        finally:
            bpy.data.objects.remove(obj, do_unlink=True)
            bpy.data.hair_curves.remove(data)
            bpy.data.materials.remove(material)


if __name__ == "__main__":
    unittest.main(argv=["test_brow_fibres"])
