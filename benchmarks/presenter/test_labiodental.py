"""No Blender, media, speech synthesis or external face model required."""
from types import SimpleNamespace
import unittest

import numpy as np

import labiodental as roll
from timing import string_keys


ORIGIN = [0, .66617, .14133]
IDLE = [(0, 0), (5, 0)]


def speech(*spans):
    return dict(
        sampleRate=48000, samples=240000,
        phones=[dict(phone=k, startSample=start, endSample=end) for k, start, end in spans],
    )


class Contact(unittest.TestCase):
    def test_display_starts_and_guard_frames(self):
        line = speech(("F", 54001, 60001), ("v", 62000, 65000))
        t = roll.plan(line, IDLE, ORIGIN)
        a = roll.pitch(t)
        self.assertEqual(np.flatnonzero(a).tolist(), [28, 29, 30, 31, 32])
        self.assertEqual(a[28], roll.PITCH["f"])
        self.assertEqual(a[31], roll.PITCH["v"])
        self.assertEqual(t["pitchFrames"][0], [0, 0])
        self.assertEqual(t["pitchFrames"][-1], [120, 0])
        # Both edges of a half-open, five-second performance.
        edges = roll.plan(speech(("f", 0, 1000), ("v", 238000, 240000)), IDLE, ORIGIN)
        self.assertEqual(np.flatnonzero(roll.pitch(edges)).tolist(), [0, 119])

    def test_protect_seals_including_subframes(self):
        seal = [(0, 0), (.49, 0), (.5, 1), (.51, 0), (5, 0)]
        self.assertIsNone(roll.plan(speech(("v", 24000, 25000)), seal, ORIGIN))
        mid = [(0, 0), (.5, 0), (.51, 1), (.52, 0), (5, 0)]
        self.assertIsNone(roll.plan(speech(("f", 24000, 27000)), mid, ORIGIN))
        for line in (speech(("uw", 100, 3010)), speech(("f", 21, 1080))):
            self.assertIsNone(roll.plan(line, IDLE, ORIGIN))

    def test_invalid_times(self):
        for line in (
            speech(("f", -1, 4)), speech(("v", 1, 0)), speech(("f", 1, 241000)),
            speech(("f", 0, 4400), ("v", 4370, 9000)),
            dict(speech(("f", 1, 4000)), sampleRate=44100),
        ):
            with self.assertRaises(ValueError):
                roll.plan(line, IDLE, ORIGIN)

    def test_skin_after_shape_and_shared_seam(self):
        # The seam and its UV copy must stay identical. Include a remote
        # socket, the upper vermilion and the neck as negative controls.
        rest = ORIGIN + np.array([
            [0, -.003, -.005], [0, .00015, -.0013], [0, .00015, -.0013],
            [.014, -.003, -.005], [0, .030, 0], [0, .0001, -.0004], [0, -.04, 0],
        ])
        posed = rest - [0, .001, .001]
        before = posed.copy()
        result = roll.apply(rest, posed, ORIGIN, roll.PITCH["f"])
        self.assertTrue(np.all(result[:3, 1] > posed[:3, 1]))
        self.assertTrue(np.all(result[:3, 2] < posed[:3, 2]))
        np.testing.assert_array_equal(result[1], result[2])
        np.testing.assert_array_equal(result[3:], posed[3:])
        np.testing.assert_array_equal(posed, before)
        np.testing.assert_array_equal(roll.apply(rest, posed, ORIGIN, 0), posed)
        # A rest vertex moved outside the weight band by any expression
        # must retain its original influence.
        shifted = posed.copy()
        shifted[0, 2] -= .012
        self.assertNotEqual(roll.apply(rest, shifted, ORIGIN, -10)[0, 2], shifted[0, 2])

    def test_generated_source_roundtrip(self):
        active = roll.plan(speech(("f", 54001, 60001)), IDLE, ORIGIN)
        src = "\n".join(roll.declarations(active, "[head]"))
        self.assertIn('jointKey(seconds(28, 24fps), "lip"', src)
        self.assertIn("miraTurns.concat(lipKeys)", src)
        self.assertEqual(roll.read(src, string_keys(src, "miraTurns")), active)
        for bad in (src.replace("28, 24fps", "27, 24fps"), src.replace("lipRise", "bad"),
                    src.replace("0.60)", "0.90)"), src.replace("-10.65", "-50")):
            with self.assertRaises(ValueError):
                roll.read(bad, "head")

    def test_only_fitted_face_rig_changes_with_or_without_timing_leads(self):
        from cues import LipTiming, cues
        from direct import direct
        from test_cues import alignment
        from timing import verify_lip

        line = alignment([("aa", 520, 770, 0), ("v", 770, 915, 0), ("uw", 915, 1300, 0)])
        neutral = alignment([("uw", 510, 1250, 0)])
        for timing in (None, LipTiming(18, -8)):
            curves = cues(line, independent_cheeks=True, jaw_inertia=True, lip_timing=timing)
            active = roll.plan(line, curves["seal"], ORIGIN)
            src = direct(curves, inhale=True, lip=active)
            normal = direct(curves, inhale=True)
            self.assertIsNotNone(active)
            self.assertNotIn('joint("lip"', normal)
            self.assertIn('joint("lip", lipPivot, parent = "head")', src)
            self.assertEqual(src.count('.withClip("line", faceMotion)'), 1)
            for name in ("Seal", "Smile", "Round", "Wide", "Open", "Cheek", "Blink", "Brow"):
                key = "mira" + name + "Keys"
                self.assertEqual(string_keys(normal, key), string_keys(src, key))
            self.assertEqual(string_keys(normal, "miraMotion"), string_keys(src, "miraTurns"))
            empty = roll.plan(neutral, curves["seal"], ORIGIN)
            self.assertEqual(normal, direct(curves, inhale=True, lip=empty))
            shot = SimpleNamespace(lip=active)
            perf = {"labiodental": active}
            verify_lip(src, shot, line, perf)
            with self.assertRaisesRegex(ValueError, "speech"):
                verify_lip(src, shot, neutral, perf)
            with self.assertRaisesRegex(ValueError, "Stale"):
                verify_lip(src, shot, line, {})

    def test_sdk_pitch_including_guard_frames(self):
        from timing import TIME
        from validate_portrait import check_weights

        track = roll.plan(speech(("f", 54001, 60001)), IDLE, ORIGIN)
        angle = np.deg2rad(roll.pitch(track)) / 2
        q = np.column_stack((np.sin(angle), np.zeros((120, 2)), np.cos(angle)))
        shot = SimpleNamespace(lip=track)
        sdk = SimpleNamespace(
            actors={"face": SimpleNamespace(joints={"lip": 7}, shapes=[])},
            tracks=[(dict(path="rotation", node=7), q)],
            grid=TIME.astype("<f4"),
        )
        self.assertEqual(check_weights(sdk, shot), 0)
        q[27] = q[28]
        with self.assertRaisesRegex(ValueError, "pitch"):
            check_weights(sdk, shot)
        sdk.tracks = []
        with self.assertRaisesRegex(ValueError, "one SDK lip rotation"):
            check_weights(sdk, shot)

    def test_one_pitch_for_the_hold_backs_off_to_clear_a_posed_tooth(self):
        # A small lip shelf and one incisor. Only the middle frame presents
        # the shelf high enough to hit the incisor at full target pitch.
        def part(name, points):
            return dict(name=name, positions=(ORIGIN + np.array(points) / 1000) * 10,
                        triangles=np.array([[0, 1, 2]]))

        lower = part("Mouth", [[-.4, -3, -5.5], [.4, -3, -5.5], [0, -3, -4.5]])
        lower["poses"] = {"open": lower["positions"] - [0, .005, 0]}
        skin = part("Face", [[30, 0, 0], [30, 1, 0], [31, 0, 0]])
        tooth = part("OralUpper", [[-4, -2.14, -10], [4, -2.14, -10], [0, -2.14, -3]])
        kits = dict(face=[skin, lower], oral=[tooth])
        proposal = roll.plan(speech(("f", 54001, 60001)), IDLE, ORIGIN)
        weights = dict(open=np.ones(120))
        self.assertEqual(roll.calibrate(proposal, kits, weights), proposal)
        # Even if every displayed pose clears the tooth, the jaw can
        # briefly close at an authored knot between frames 28 and 29.
        curves = {"open": [(0, 1), (28 / 24, 1), (28.5 / 24, 0), (29 / 24, 1), (5, 1)]}
        hidden = roll.calibrate(proposal, kits, weights, curves=curves)
        weights["open"][29] = 0
        adjusted = roll.calibrate(proposal, kits, weights)
        self.assertEqual(hidden, adjusted)
        a = roll.pitch(adjusted)
        self.assertEqual(np.flatnonzero(a).tolist(), [28, 29, 30])
        self.assertEqual(len(set(a[28:31])), 1)
        self.assertGreater(a[29], roll.PITCH["f"])
        self.assertEqual(roll.pitch(proposal)[29], roll.PITCH["f"])
        src = "\n".join(roll.declarations(adjusted, "[head]"))
        self.assertEqual(roll.read(src, "head"), adjusted)
        positions = lower["positions"] / 10
        posed = roll.apply(positions, positions, ORIGIN, a[29])
        self.assertGreater(tooth["positions"][0, 1] / 10 - posed[:, 1].max(), .00018)
        self.assertIsNone(roll.calibrate(None, kits, weights))

    def test_intersections_are_rejected_even_when_vertices_miss(self):
        shelf = np.array([[[-2., 0., -1.], [2., 0., -1.], [0., 0., 2.]]])
        tooth = np.array([[[-.2, -2., 0.], [.2, 2., 0.], [.2, -2., 0.]]])
        self.assertFalse(roll._separated(shelf, tooth))
        self.assertTrue(roll._separated(shelf, tooth + [0, 2.30, 0]))
        self.assertFalse(roll._separated(shelf, tooth + [0, 2.12, 0]))

    def test_lateral_shift_does_not_fold_the_outer_roll(self):
        # Reducing pitch can keep the arch clear but still invert this
        # corner if the weights separate on two adjacent lower rings.
        rest = ORIGIN + np.array([
            [-4.9067, 1.2842, .8522],
            [-4.9049, .6494, 1.4063],
            [.2487, -.2492, 2.1132],
        ]) / 1000

        def normal(t):
            return np.cross(t[1] - t[0], t[2] - t[0])

        for side in (-1, 1):
            p = rest * [side, 1, 1]
            q = roll.apply(p, p, ORIGIN, roll.PITCH["v"])
            self.assertGreater(normal(p) @ normal(q), .35 * (normal(p) @ normal(p)))
