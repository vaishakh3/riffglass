"""Check tongue motion without synthesis, external meshes or rendering."""
from types import SimpleNamespace
import unittest

import numpy as np

from cues import cues
from direct import direct
from labiodental import pitch, plan as lip_plan
from test_cues import alignment
from timing import TIME, string_keys, verify_lip
import tongue
from validate_portrait import check_weights, world


CENTRE = [.000502043, .666169822, .141331978]
JAW = np.full(120, .25)
FREE = np.zeros(120)


def speech(key, start=41000, end=47000):
    return dict(sampleRate=48000, samples=240000, phones=[
        dict(phone=key, startSample=start, endSample=end)
    ])


class Tongue(unittest.TestCase):
    def test_anticipation_release_guard_and_held_end(self):
        for key in ("L", "el", "t", "D", "n", "en"):
            track = tongue.plan(speech(key), JAW, FREE, CENTRE)
            y = -pitch(track)
            self.assertEqual(np.flatnonzero(y).tolist(), [20, 21, 22, 23, 24])
            self.assertEqual(np.argmax(y), 22)
            self.assertGreater(y[21], y[20])
            self.assertGreater(y[23], y[24])
            self.assertLessEqual(y.max(), 23.5)
            self.assertEqual(track["pitchFrames"][-1], [120, 0])
            self.assertEqual(tongue.read(tongue.declaration(track)), track)
        for span, index in (((0, 1), 0), ((239998, 240000), 119)):
            track = tongue.plan(speech("t", *span), JAW, FREE, CENTRE)
            self.assertEqual(np.argmax(-pitch(track)), index)

    def test_following_a_seal_and_near_closed_jaw(self):
        seal = FREE.copy()
        seal[20:23] = [1, 1, .45]
        y = -pitch(tongue.plan(speech("l"), JAW, seal, CENTRE))
        self.assertFalse(y[:22].any())
        self.assertGreater(y[22], 0)
        self.assertEqual(y.argmax(), 23)
        self.assertLess(y[24], y[23])
        closed = tongue.plan(speech("l"), FREE, FREE, CENTRE)
        self.assertLess(-pitch(closed).min(), y.max())
        self.assertEqual(pitch(closed).min(), -19.25)
        self.assertIsNone(tongue.plan(speech("l"), FREE, np.ones(120), CENTRE))
        self.assertIsNone(tongue.plan(speech("th"), JAW, FREE, CENTRE))

    def test_invalid_inputs_and_stale_bindings(self):
        for line in (speech("l", -1, 3), speech("d", 1, 1), speech("l", 1, 240001),
                     dict(speech("t"), sampleRate=44100), speech("d", 3.5, 5)):
            with self.assertRaises(ValueError):
                tongue.plan(line, JAW, FREE, CENTRE)
        for values in (JAW[:-1], JAW * np.nan, JAW * 9):
            with self.assertRaises(ValueError):
                tongue.plan(speech("l"), values, FREE, CENTRE)
        track = tongue.plan(speech("l"), JAW, FREE, CENTRE)
        src = tongue.declaration(track)
        for bad in (src.replace("0.022", "0.032"), src.replace("OralTongue", "OralUpper"),
                    src.replace("22, 24fps", "21, 24fps"), src.replace("120, 24fps", "119, 24fps")):
            with self.assertRaises(ValueError):
                tongue.read(bad)

    def test_only_tongue_moves_after_jaw(self):
        rest = CENTRE + np.array([[0, -.006, -.021], [0, -.012, -.060], [.023, -.005, -.028]])
        delta = {"open": np.tile([0, -.006, -.002], (3, 1))}
        track = tongue.plan(speech("l"), JAW, FREE, CENTRE)
        shot = SimpleNamespace(w=dict(open=JAW), lift=FREE, blade=track,
                               R=np.repeat(np.eye(3)[None], 120, 0), shift=np.zeros((120, 3)))
        before = rest + .25 * delta["open"]
        for part in ("OralUpper", "OralLower"):
            np.testing.assert_array_equal(world(rest, delta, "oral", shot, 22, part), before)
        np.testing.assert_array_equal(world(rest, delta, "oral", shot, 19, "OralTongue"), before)
        after = world(rest, delta, "oral", shot, 22, "OralTongue")
        np.testing.assert_array_equal(before[1:], after[1:])
        self.assertGreater(after[0, 1] - before[0, 1], .010)
        self.assertGreater(after[0, 2], before[0, 2])
        pivot = np.array(CENTRE) + [0, .020, -.050]
        self.assertAlmostEqual(np.linalg.norm(after[0] - pivot), np.linalg.norm(before[0] - pivot))

    def test_source_preserves_shape_and_head_tracks(self):
        line = alignment([("aa", 500, 780, 0), ("f", 780, 912, 0), ("l", 912, 1010, 0)])
        curves = cues(line, independent_cheeks=True, jaw_inertia=True)
        baseline = direct(curves, inhale=True)
        track = tongue.plan(line, JAW, FREE, CENTRE)
        for lip in (None, lip_plan(line, curves["seal"], CENTRE)):
            text = direct(curves, inhale=True, blade=track, lip=lip)
            self.assertEqual(tongue.read(text), track)
            self.assertEqual(string_keys(text, "miraTurns"), string_keys(baseline, "miraMotion"))
            self.assertEqual(text.count('part = "OralTongue"'), 1)
            for key in ("Seal", "Open", "Wide", "Round", "Smile", "Blink", "Cheek", "Brow"):
                name = "mira" + key + "Keys"
                self.assertEqual(string_keys(text, name), string_keys(baseline, name))
        self.assertNotIn("bladePivot", baseline)
        shot = SimpleNamespace(lip=None, blade=track, w=dict(open=JAW, seal=FREE))
        verify_lip(text, shot, line, dict(tongueLift=track))
        with self.assertRaisesRegex(ValueError, "speech"):
            verify_lip(text, shot, speech("p"), dict(tongueLift=track))
        with self.assertRaisesRegex(ValueError, "Stale"):
            verify_lip(text, shot, line, {})

    def test_sdk_checks_both_joint_tracks_and_every_guard(self):
        lip = lip_plan(speech("f"), [(0, 0), (5, 0)], CENTRE)
        blade = tongue.plan(speech("l", 74000, 76500), JAW, FREE, CENTRE)
        shot = SimpleNamespace(lip=lip, blade=blade)
        sdk = SimpleNamespace(actors={}, tracks=[], grid=TIME.astype("<f4"))
        for actor, joint, node, track in (("face", "lip", 7, lip), ("oral", "tongue", 8, blade)):
            sdk.actors[actor] = SimpleNamespace(joints={joint: node}, shapes=[])
            angle = np.deg2rad(pitch(track)) / 2
            q = np.column_stack((np.sin(angle), np.zeros((120, 2)), np.cos(angle)))
            sdk.tracks.append((dict(path="rotation", node=node), q))
        self.assertEqual(check_weights(sdk, shot), 0)
        q[10] = q[38]
        with self.assertRaisesRegex(ValueError, "tongue pitch"):
            check_weights(sdk, shot)
        sdk.tracks.pop()
        with self.assertRaisesRegex(ValueError, "one SDK tongue rotation"):
            check_weights(sdk, shot)
