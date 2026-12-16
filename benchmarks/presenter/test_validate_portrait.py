"""Run with python3 -m unittest discover -s benchmarks/presenter -p test_validate_portrait.py."""

from types import SimpleNamespace
import unittest

import numpy as np

import validate_portrait as check


class TargetTests(unittest.TestCase):
    def test_normal_only_and_stationary_are_not_motion(self):
        base = np.zeros((5, 3))
        z = {"POSITION": base, "NORMAL": base}
        self.assertEqual(check.inspect_targets("OutfitNeck", base, dict(inhale=z)), {})
        for name, key in [("Brows", "brow"), ("OutfitJersey", "inhale")]:
            with self.assertRaisesRegex(ValueError, "Inert"):
                check.inspect_targets(name, base, {key: dict(z, NORMAL=base + 1)})
        socket = {}
        for i, key in enumerate(check.expected("Socket")):
            dp = base.copy()
            if key != "blink":
                dp[i, 0] = 1e-4
            socket[key] = dict(POSITION=dp, NORMAL=base + 1)
        self.assertNotIn("blink", check.inspect_targets("Socket", base, socket))
        socket["blink"] = z
        with self.assertRaisesRegex(ValueError, "socket normal"):
            check.inspect_targets("Socket", base, socket)

    def test_scaled_duplicate_missing_and_nan(self):
        p = np.eye(3)
        sample = dict(POSITION=p, NORMAL=p)
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            check.inspect_targets("OralLower", p, dict(open=sample, smile=dict(sample, POSITION=p * 3)))
        with self.assertRaisesRegex(ValueError, "Wrong target list"):
            check.inspect_targets("OralLower", p, dict(open=sample))
        sample["NORMAL"] = p + np.nan
        with self.assertRaisesRegex(ValueError, "Bad vectors"):
            check.inspect_targets("Brows", p, dict(brow=sample))

    def test_wrong_region_and_direction(self):
        ids = {k: i for i, k in enumerate((521, 524, 424, 436, 7184, 7196))}
        seams = np.arange(6, 10).reshape(2, 2, 1)
        p = np.array([[0, 667, 142]] * 6 + [[0, 727, 130]] * 4)
        p[2:, 0] = [-26, -25, 26, 25, -34, -34, 34, 34]
        d = np.zeros_like(p)
        d[[6, 8], 1] = -4
        self.assertEqual(check.inspect_face(p, dict(blink=d), ids, seams)["blink"], 1)
        with self.assertRaisesRegex(ValueError, "Wrong facial region"):
            check.inspect_face(p, dict(open=d), ids, seams)
        with self.assertRaisesRegex(ValueError, "direction"):
            check.inspect_face(p, dict(blink=-d), ids, seams)


class ProbeTests(unittest.TestCase):
    def test_uv_splits_and_donor_order(self):
        source = dict(
            f=[[[0, 3], [2, 1], [1, 2], [0, 4]]],
            regions={r: [0] for regions in check.REGIONS.values() for r in regions},
            v=[[2], [0], [1]],
        )
        p = np.eye(3)[[0, 2, 1, 0]]
        tri = np.array([[0, 1, 2], [0, 2, 3]])
        # Two eye regions use the same chart in this minimal fixture.
        parts = {("face", name): (p, np.tile(tri, (len(regions), 1)), {})
                 for name, regions in check.REGIONS.items()}
        self.assertEqual(check.head_digest(parts, source), check.sha256(np.eye(3, dtype="<f4")).hexdigest())
        p[3, 2] = 1
        with self.assertRaisesRegex(ValueError, "Split neutral"):
            check.head_digest(parts, source)
        p[3, 2] = 0
        parts["face", "Face"][2]["open"] = p
        with self.assertRaisesRegex(ValueError, "Split pose"):
            check.head_digest(parts, source)
        parts["face", "Face"][2].clear()
        parts["face", "Neck"][1][0, 0] = 1
        with self.assertRaisesRegex(ValueError, "split order"):
            check.head_digest(parts, source)

    def test_skin_pose_respects_root_and_neck(self):
        shot = SimpleNamespace(
            R=np.eye(3)[None], shift=np.array([[1, 0.01, 0]]),
            lift=[0.01], w={"open": [0.5]},
        )
        p = np.array([[0, 0.626, 0], [0, 0.6425, 0], [0, 0.659, 0], [0, 0.5, 0.114]])
        delta = np.tile([0, -0.002, 0], (len(p), 1))
        expected = p + [0, 0.009, 0]
        for rig, offset in (("face", [0, 0.5, 1, 1]), ("oral", [1] * 4), ("outfit", [0] * 4)):
            posed = check.world(p, {"open": delta}, rig, shot, 0)
            wanted = expected.copy()
            wanted[:, 0] += offset
            np.testing.assert_allclose(posed, wanted)

    def test_absent_seal_and_random_access(self):
        events = dict(vowelFrame=21, blinks=[5, 54], seals=[10, 14])
        calls = []

        def evaluate(frame):
            calls.append(frame)
            return str(frame)

        result = check.seek(events, evaluate)
        self.assertEqual(result["probes"], [0, 21, 5, 10, 119, 0])
        self.assertEqual(calls[-10:-5], [119, 21, 10, 5, 0])
        self.assertCountEqual(result["shuffle"], [0, 5, 10, 21, 119])
        self.assertEqual(len(calls), 21)
        events["seals"] = []
        self.assertEqual(check.seek(events, evaluate)["probes"], [0, 21, 5, 119, 0])
        with self.assertRaisesRegex(ValueError, "Seek-dependent"):
            check.seek(events, lambda i: str(len(calls)) + evaluate(i))

    def test_identity_stays_fixed_while_speech_changes(self):
        a = dict(identity="a", performer="mira", camera="phone", models={"face": "x"},
                 guidesSha256="g", geometry={}, line="one", take="1", alignmentSha256="a",
                 stereoPcmSha256="a", performance=dict(mouthTrackSha256="1"))
        b = dict(a, line="two", take="2", alignmentSha256="b", stereoPcmSha256="b",
                 performance=dict(mouthTrackSha256="2"))
        check.compare(a, b)
        for changes in [dict(geometry={"moved": True}), dict(models={"face": "y"}),
                        dict(performance=a["performance"]), dict(stereoPcmSha256="a")]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                check.compare(a, dict(b, **changes))

    def test_contacts_have_to_match_both_ways(self):
        check.aligned_contacts([], [])
        phones = [dict(alignedMs=[119.5, 170]), dict(alignedMs=[316, 320])]
        check.aligned_contacts(phones, [3, 4, 8])
        with self.assertRaisesRegex(ValueError, "Missing"):
            check.aligned_contacts(phones, [3, 4, 11])
        with self.assertRaisesRegex(ValueError, "Spurious"):
            check.aligned_contacts(phones, [3, 4, 8, 10])

    def test_auxiliary_direction_and_laterality(self):
        p = np.array([[0.03, 0.73, 0.12]])
        dp = np.array([[0.001, 0, 0]])
        check.inspect_part("EyeL", "look", p, dp)
        for name, motion in (("EyeR", "look"), ("EyeL", "up"), ("Mouth", "open")):
            with self.assertRaisesRegex(ValueError, "Misplaced"):
                check.inspect_part(name, motion, p, dp)

    def test_all_sdk_tracks_even_between_probe_frames(self):
        channels = [
            (dict(node=i, path="weights"), np.zeros((120, 1))) for i in (2, 7)
        ]
        actors = {rig: SimpleNamespace(index=i, shapes=["blink"]) for i, rig in ((2, "face"), (7, "eyes"))}
        shot = SimpleNamespace(w=dict(blink=np.zeros(120)))
        sdk = SimpleNamespace(actors=actors, tracks=channels, grid=check.timing.TIME.astype("<f4"))
        self.assertEqual(check.check_weights(sdk, shot), 0)
        channels[1][1][73, 0] = 0.01
        with self.assertRaisesRegex(ValueError, "Wrong SDK"):
            check.check_weights(sdk, shot)
        channels.pop()
        with self.assertRaisesRegex(ValueError, "Missing SDK"):
            check.check_weights(sdk, shot)
