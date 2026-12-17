"""Numerical tests of the two fitted eyelid envelopes without Blender or actor assets."""

from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bridge import Frame, Pose
from lid_follow import LidFollow
from tearfilm_soft import _front


def _fixture():
    # Both lids use the same vertices at the inner and outer corners.
    edge = np.r_[0:15, 13:0:-1]
    seams = np.stack([np.arange(15), np.r_[0, 27:14:-1, 14]])
    medial = np.linspace(0.015, 0.042, 15)[edge]
    y = 0.0042 * (1 - ((medial - 0.0285) / 0.0135) ** 2)
    y[15:] *= -1
    half = np.c_[medial, y, 0.130 - y * y / 0.027]
    face = np.concatenate((half * [-1, 1, 1], half))
    u, v = np.meshgrid(np.linspace(-0.0162, 0.0162, 49), np.linspace(-0.0095, 0.0095, 21))
    grid = np.stack((u, v, 0.129 - v * v / 0.027 - u * u / 0.10), axis=2).reshape(-1, 3)
    eyes = np.concatenate([grid + [x, 0, 0] for x in (-0.0285, 0.0285)])
    joints = dict(head=np.eye(4))
    actors = dict(
        face=SimpleNamespace(vertices=face, inverse=[np.eye(4)], joints=joints),
        eyes=SimpleNamespace(vertices=eyes),
    )
    detail = SimpleNamespace(
        canonical=np.arange(len(face)), quads=np.zeros((0, 4), int), brow_quads=np.zeros(0, bool)
    )
    rims = SimpleNamespace(
        seams=np.stack((seams, seams + len(half))),
        grids=np.arange(len(eyes)).reshape(2, 21, 49),
    )

    def frame(cheek=0.2, blink=0.0, look=0.0):
        a = Pose(face.copy(), None, dict(cheek=cheek, blink=blink), joints)
        b = Pose(eyes.copy(), None, dict(look=look), joints)
        return Frame(dict(face=a, eyes=b), np.eye(4), {})

    return SimpleNamespace(actors=actors), rims, detail, frame


class LidTest(unittest.TestCase):
    def setUp(self):
        source, self.rims, detail, self.frame = _fixture()
        self.portrait = LidFollow(source, self.rims, detail, fit="portrait")
        self.follow = LidFollow(source, self.rims, detail)
        self.fit = LidFollow(source, self.rims, detail, fit="mira")
        self.second = LidFollow(source, self.rims, detail, fit="ines")

    def delta(self, form, **kwargs):
        f = self.frame(**kwargs)
        d = form(f).poses["face"].vertices - self.follow(f).poses["face"].vertices
        return d[self.rims.seams, 1] * 1000

    def test_portrait_keeps_the_fitted_opening_and_blink(self):
        rest = self.frame()
        seams = self.rims.seams
        raw = rest.poses["face"].vertices
        moved = self.portrait(rest).poses["face"].vertices
        shift = (moved - raw)[seams, 1] * 1000
        self.assertLess(abs(shift[:, 0, 7] - shift[:, 1, 7]).max(), 0.5)
        self.assertTrue((shift[:, 0, 5] > 0.5).all())
        self.assertTrue((shift[:, 0, 11] < -0.1).all())
        self.assertTrue((shift[:, 1, 11] > 0.3).all())
        smile = self.portrait(self.frame(cheek=0.9)).poses["face"].vertices
        self.assertTrue((smile[seams[:, 1, 11], 1] > moved[seams[:, 1, 11], 1]).all())
        full = self.frame(blink=1)
        self.assertIs(self.portrait(full), full)
        np.testing.assert_array_equal(moved, self.portrait(rest).poses["face"].vertices)
        np.testing.assert_array_equal(moved[seams[:, :, [0, -1]]], raw[seams[:, :, [0, -1]]])

    def test_rounded_margin_retains_contact_anchors_and_clearance(self):
        source, rims, detail, frame = _fixture()
        with self.assertRaises(ValueError):
            LidFollow(source, rims, detail, fit="mira", round_rim=True)
        fitted = LidFollow(source, rims, detail, fit="portrait")
        smooth = LidFollow(source, rims, detail, fit="portrait", round_rim=True)
        full = frame(blink=1)
        self.assertIs(smooth(full), full)
        original = frame(cheek=0.62, look=-0.5)
        face = original.poses["face"].vertices
        face[rims.seams[:, 1, 6], 1] -= 0.00045
        before = fitted(original).poses["face"].vertices
        after = smooth(original).poses["face"].vertices
        self.assertLessEqual(np.max(abs(after[:, 1] - before[:, 1])), 0.000180001)
        for rim, indices in zip(rims.seams, rims.grids):
            fixed = np.r_[rim[0], rim[1, :2], rim[1, 10:]]
            np.testing.assert_array_equal(after[fixed], before[fixed])
            grid = original.poses["eyes"].vertices[indices]

            def clearance(p):
                return p[:, 2] - _front(grid, p[:, 0], p[:, 1])

            a, b = before[rim[1]], after[rim[1]]
            np.testing.assert_allclose(clearance(a), clearance(b), atol=1e-12)
            self.assertLess(abs(np.diff(b[:, 1], n=2)[5]), abs(np.diff(a[:, 1], n=2)[5]))
        smooth(frame(cheek=0.2, look=0.4, blink=0.4))
        np.testing.assert_array_equal(smooth(original).poses["face"].vertices, after)

    def test_lateral_shape_and_muscle_control(self):
        resting = self.delta(self.fit)
        self.assertTrue(np.all(resting[:, 0, 5] > 0.45))
        self.assertTrue(np.all(resting[:, 0, 11] < -0.45))
        smile = self.delta(self.fit, cheek=0.82)
        self.assertTrue(np.all(smile[:, 1, 9] - resting[:, 1, 9] > 0.4))
        self.assertFalse(np.allclose(resting, self.delta(self.second)))
        self.assertLess(np.max(np.abs(smile)), 1.0)

    def test_lateral_glance_and_seek(self):
        left = self.delta(self.fit, look=-1)
        right = self.delta(self.fit, look=1)
        self.assertGreater((right - left)[0, 0, 4], 0.01)
        self.assertLess((right - left)[1, 0, 4], -0.01)
        np.testing.assert_array_equal(left, self.delta(self.fit, look=-1))

    def test_unchanged_pins_and_blink_taper(self):
        full = self.frame(blink=1.0)
        self.assertIs(self.fit(full), full)
        np.testing.assert_allclose(self.delta(self.fit, blink=0.5), self.delta(self.fit) * 0.25)
        for step in np.linspace(0.0, 1.0, 5):
            f = self.frame(blink=step, cheek=0.66, look=-0.75)
            original = f.poses["face"].vertices.copy()
            moved = self.fit(f)
            self.assertIs(moved.poses["eyes"], f.poses["eyes"])
            np.testing.assert_array_equal(original, f.poses["face"].vertices)
            for rim, grid in zip(self.rims.seams, self.rims.grids):
                before = original[rim]
                after = moved.poses["face"].vertices[rim]
                np.testing.assert_array_equal(before[:, [0, -1]], after[:, [0, -1]])

                def depth(points):
                    p = f.poses["eyes"].vertices[grid]
                    return points[..., 2] - _front(p, points[..., 0], points[..., 1])

                np.testing.assert_allclose(depth(before), depth(after), atol=1e-12)

    def test_fitted_lens_limits_the_extrapolated_sclera_after_lid_follow(self):
        source, rims, detail, frame = _fixture()
        inspect = LidFollow(source, rims, detail, fit="portrait", source_fixate=True)
        f = frame(look=-0.6)
        eye = f.poses["eyes"]
        # Bulge both temporal corners at a deep downward gaze, and add a
        # separate displacement on the optical axis that must survive.
        edges = np.array([rims.grids[0, 13, 11], rims.grids[1, 13, 37]])
        apex = rims.grids[:, 10, 24]
        vertices = eye.vertices.copy()
        vertices[np.r_[edges, apex], 2] += 0.0008
        normals = np.zeros_like(vertices)
        normals[:, 2] = 1
        g = eye._replace(vertices=vertices, normals=normals, weights=dict(look=-0.6, up=-1.0))
        down = f._replace(poses=dict(f.poses, eyes=g))
        base = self.portrait(down)
        self.assertIs(base.poses["eyes"], g)
        moved = inspect(down)
        np.testing.assert_array_equal(moved.poses["face"].vertices, base.poses["face"].vertices)
        posed = moved.poses["eyes"]
        np.testing.assert_array_equal(posed.vertices[apex], vertices[apex])
        np.testing.assert_array_equal(posed.vertices[:, :2], vertices[:, :2])
        np.testing.assert_allclose(posed.vertices[edges], eye.vertices[edges], atol=1e-12)
        np.testing.assert_allclose(np.linalg.norm(posed.normals, axis=1), 1, atol=1e-12)
        self.assertGreater(abs(posed.normals - normals).max(), 0.1)
        self.assertTrue(np.all(vertices[edges, 2] > posed.vertices[edges, 2]))

        # Corrections follow the actor's axes through turns and remain
        # independent of request order, including ordinary near-level gaze.
        self.assertIs(inspect(f).poses["eyes"], eye)
        np.testing.assert_array_equal(inspect(down).poses["eyes"].vertices, posed.vertices)
        turn = np.array([[0, 0, 1], [0, 1, 0], [-1, 0, 0]], dtype=float)
        head = np.eye(4)
        head[:3, :3] = turn
        rotated = {
            k: p._replace(
                vertices=p.vertices @ turn.T,
                normals=None if p.normals is None else p.normals @ turn.T,
                joints=dict(head=head),
            )
            for k, p in down.poses.items()
        }
        result = inspect(down._replace(poses=rotated)).poses["eyes"]
        np.testing.assert_allclose(result.vertices, posed.vertices @ turn.T, atol=1e-12)
        np.testing.assert_allclose(result.normals, posed.normals @ turn.T, atol=1e-12)

    def test_head_space_not_camera_space(self):
        original = self.frame(cheek=0.7, look=0.36)
        reference = self.fit(original).poses["face"].vertices
        head = np.array([[0, 0, 1, 0.7], [0, 1, 0, 0.9], [-1, 0, 0, -0.4], [0, 0, 0, 1]])

        def turn(v):
            return v @ head[:3, :3].T + head[:3, 3]

        poses = {
            k: p._replace(vertices=turn(p.vertices), joints=dict(head=head))
            for k, p in original.poses.items()
        }
        turned = original._replace(poses=poses, camera=np.linalg.inv(head))
        np.testing.assert_allclose(self.fit(turned).poses["face"].vertices, turn(reference), atol=1e-12)


if __name__ == "__main__":
    unittest.main(argv=["test_lid_follow"])
