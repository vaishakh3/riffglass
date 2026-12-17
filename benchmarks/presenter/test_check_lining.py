"""Checks for generated, additive speech and the jaw lining after skinning."""

from types import SimpleNamespace
import unittest

import numpy as np

import check_lining as lining
import direct
import validate_portrait as validator


def fixture():
    frames = 120
    tracks = {
        k: [(0, 0), (5, 0)]
        for k in (*lining.KEYS, *direct.HEAD, "look", "up", "brow", "blink", "breath", "cheek")
    }
    return tracks, SimpleNamespace(
        w={k: np.zeros(frames) for k in tracks},
        face_curves=tracks,
        lip=None,
        blade=None,
        lift=np.zeros(frames),
        R=np.tile(np.eye(3), (frames, 1, 1)),
        shift=np.zeros((frames, 3)),
    )


class LiningTests(unittest.TestCase):
    def test_common_clock_includes_the_end_key_and_short_events(self):
        keys, _ = fixture()
        keys["open"] = [(0, 0), (1, 1), (5, 0)]
        keys["seal"] = [(0, 0), (0.001, 1), (0.002, 0), (5, 0)]
        keys["smile"] = [(0, 0), (5, 1.2)]
        times, weights = lining.timeline(keys)
        np.testing.assert_equal(times, [0, 0.001, 0.002, 1, 5])
        np.testing.assert_allclose(weights[:, 0], [0, 0.001, 0.002, 1, 0])
        np.testing.assert_allclose(weights[:, 3], [0, 1, 0, 0, 0])
        self.assertEqual(weights[-1, -1], 1.2)

    def test_reject_bad_times_and_weights(self):
        keys, _ = fixture()
        for curve in (
            [],
            [(0, 0)],
            [(0, 0.1), (5, 0.7), (5, 1)],
            [(0, 1), (4.9, 1)],
            [(0, 0), (5, 1.01)],
            [(0, -0.01), (5, 0)],
            [(0, 0), (5, np.nan)],
            [(0, 0), (np.inf, 0.5), (5, 1)],
            [(t, 0) for t in np.linspace(0, 5, 129)],
        ):
            with self.subTest(length=len(curve)), self.assertRaises(ValueError):
                lining.timeline(dict(keys, open=curve))

    def test_additive_collapse_missed_by_endpoint_and_display_checks(self):
        # Both target shears preserve area independently. Together their off-diagonal
        # terms can reverse a triangle within a 2ms gap between display frames.
        tri = np.array([[0, 1, 2]])
        model = np.zeros((6, 3, 3))
        model[0, 1, 0] = model[0, 2, 1] = 1
        fitted = model.copy()
        fitted[1, 1, 1] = fitted[2, 2, 0] = 3
        keys, _ = fixture()
        keys["open"] = [(0, 0), (0.001, 1), (0.003, 0), (5, 0)]
        keys["wide"] = [(0, 0), (0.001, 0), (0.003, 1), (0.004, 0), (5, 0)]
        times, weights = lining.timeline(keys)
        before, after = (lining.deform(x, weights) for x in (model, fitted))
        self.assertEqual(lining.sampled(before, after, tri)["minRatio"], 1)
        with self.assertRaisesRegex(ValueError, "0.001000s and 0.003000s"):
            lining.prove(times, before, after, tri)
        folded = lining.deform(fitted, weights[1:3].mean(axis=0, keepdims=True))
        with self.assertRaisesRegex(ValueError, "Unsafe sampled"):
            lining.sampled(before[:1], folded, tri)
        with self.assertRaisesRegex(ValueError, "Invalid donor"):
            lining.sampled(before * 0, after, tri)

    def test_world_samples_blend_the_neck_and_keep_the_lip_joint(self):
        _, shot = fixture()
        shot.shift[:, 0] = 0.004
        model = np.zeros((6, 3, 3))
        model[0] = [[0, 0.626, 0], [0, 0.6425, 0], [0, 0.665, 0.142]]
        model[1, :, 1] = -0.002
        shot.w["open"][1] = 0.5
        first = lining.world_samples(model, shot, validator.world)
        np.testing.assert_allclose(first[0, :, 0], [0, 0.002, 0.004])
        np.testing.assert_allclose(first[1, :, 1], model[0, :, 1] - 0.001)
        shot.lip = dict(origin=[0, 0.668, 0.14], pitchFrames=[(0, 0), (1, 6), (2, 0), (120, 0)])
        full = lining.world_samples(model, shot, validator.world)
        np.testing.assert_equal(full[[0, 2, 119]], first[[0, 2, 119]])
        np.testing.assert_equal(full[:, :2], first[:, :2])
        self.assertGreater(np.linalg.norm(full[1, 2] - first[1, 2]), 1e-4)

    def test_sdk_corner_order_and_a_bad_frame_between_seek_events(self):
        _, shot = fixture()
        vertices = np.array([[0, 0.7, 0.1], [0.1, 0.7, 0.1], [0, 0.8, 0.2]])
        tri = np.array([[0, 1, 2]])
        faces = np.array([[2, 0, 1]])
        part = vertices, tri, {}

        class Stream:
            actors = {"face": "rig", "hair": "unused"}
            frames = 120
            broken = None

            def at(self, i):
                if list(self.actors) != ["face"]:
                    raise AssertionError("Expected a face-only decode")
                p = vertices[[1, 2, 0]]
                if i == self.broken:
                    p[0, 2] += 0.000002
                return SimpleNamespace(poses={"face": SimpleNamespace(vertices=p)})

        sdk = Stream()
        result = validator.check_lining_stream(sdk, faces, part, shot)
        self.assertEqual(result, dict(frames=120, maxSdkAxisErrorMm=0))
        self.assertIn("hair", sdk.actors)
        sdk.broken = 81
        with self.assertRaisesRegex(ValueError, "Mouth, frame 81"):
            validator.check_lining_stream(sdk, faces, part, shot)

    def test_generated_actor_and_changed_bindings(self):
        keys, shot = fixture()
        src = direct.direct(keys)
        tri, template = lining.reference()
        part = (template[0], tri, dict(zip(lining.KEYS, template[1:], strict=True)))
        proof = lining.check(src, shot, part, validator.world)
        self.assertEqual(proof["preSkinIntervals"], 1)
        self.assertEqual(proof["displaySamples"], 120)
        self.assertEqual(proof["afterSkin"]["minRatio"], 1)
        for old, new in [
            ('playing("line")', 'playing("line", from = 1s)'),
            ("0.076, 0.114", "0.078, 0.114"),
            ("amount * smileAmount", "amount + smileAmount"),
            ('"open", miraOpenKeys', '"open", miraSealKeys'),
            ("shapeKey(0ms, 0)", 'shapeKey(0ms, 0, "ease")'),
        ]:
            self.assertIn(old, src)
            with self.assertRaises(ValueError):
                lining.bindings(src.replace(old, new, 1), shot)
        with self.assertRaisesRegex(ValueError, "topology"):
            lining.check(src, shot, (template[0], tri[::-1], part[2]), validator.world)


if __name__ == "__main__":
    unittest.main()
