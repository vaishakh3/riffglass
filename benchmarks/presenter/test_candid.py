"""Check the authored glance and the projected eye axes without building a project."""

from pathlib import Path
import re
import unittest

import numpy as np

import handheld
import refocus
from cast import CAST, PHONE
from cues import MOUTH, cues, metrics, sample, thought_glance
from direct import direct
from eye_check import check_eyes
from eyes import _Cornea
from head import expressions, neutral
from lid_rings import SEAMS
from test_cues import OTHER, alignment
from timing import Shot


class CandidTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.plan = thought_glance(OTHER)
        cls.tracks = cues(OTHER, conversational=True, glance=cls.plan)

    def test_saccade_and_recovery(self):
        casual = cues(OTHER, conversational=True)
        for name in MOUTH:
            self.assertEqual(self.tracks[name], casual[name])
        report = metrics(OTHER, self.tracks)
        self.assertEqual(report["blinkFramesInSpeech"], [])
        self.assertEqual(report["closedLipFrames"], metrics(OTHER, casual)["closedLipFrames"])
        self.assertEqual(self.plan["afterWord"], 0)
        leave, arrive, back, lock = [t / 1000 for t in self.plan["timesMs"]]

        def yaw(t):
            return sample(self.tracks["yaw"], t)

        def aim(t):
            return yaw(t) + 8 * sample(self.tracks["look"], t)

        self.assertLess(abs(aim(leave)), 1)
        self.assertLess(abs(yaw(arrive) - yaw(leave)), 0.10)
        self.assertAlmostEqual(aim(arrive), self.plan["xDegrees"], delta=0.15)
        self.assertAlmostEqual(aim(back), self.plan["xDegrees"], delta=0.15)
        self.assertGreater(yaw(arrive) - yaw(lock), 1.5)
        self.assertLess(abs(aim(lock)), 1)
        for frame in range(120):
            if leave <= frame / 24 <= lock:
                self.assertEqual(sample(self.tracks["blink"], frame / 24), 0)

    def test_another_break_and_uninterrupted_read(self):
        line = alignment([("aa", 400, 1490, 0), ("iy", 1600, 2070, 1)])
        self.assertGreater(thought_glance(line)["xDegrees"], 0)
        for uninterrupted in (
            alignment([("aa", 400, 1490, 0), ("iy", 1490, 2070, 1)]),
            alignment([("aa", 400, 1490, 0), ("iy", 1600, 2070, 0)]),
        ):
            self.assertIsNone(thought_glance(uninterrupted))

    def test_editable_native_gaze(self):
        source = direct(self.tracks, inhale=True)
        turns = [float(ms) / 1000 for ms in re.findall(r"miraTurn\(([\d.]+)ms,", source)]
        times = sorted({t for k in ("yaw", "pitch", "roll") for t, _ in self.tracks[k]})
        self.assertEqual(turns, times)
        self.assertLessEqual(len(turns), 256)
        for name, head, unit in (("look", "yaw", -8), ("up", "pitch", 6)):
            block = source.split("const mira" + name.title() + "Keys = [")[1].split("]")[0]
            rows = re.findall(r"miraGaze\(([\d.]+)ms, ([-\d.]+), ([-\d.]+)\)", block)
            times = sorted({t for k in (name, head) for t, _ in self.tracks[k]})
            self.assertEqual([float(ms) / 1000 for ms, _, _ in rows], times)
            self.assertLessEqual(len(rows), 256)
            for t, (_, value, correction) in zip(times, rows):
                self.assertAlmostEqual(float(value), sample(self.tracks[name], t), places=6)
                self.assertAlmostEqual(float(correction), sample(self.tracks[head], t) / unit, places=6)
                # Endpoints of eyeContact * headSway bound all intermediate settings.
                for factor in (0, 1.25):
                    self.assertLessEqual(abs(float(value) + (factor - 1) * float(correction)), 1)

    def test_moving_phone_timing(self):
        studio = Path(__file__).with_name("studio.rg").read_text()
        seeds = [actor.seed for actor in CAST.values()]
        normal = Shot(direct(self.tracks, inhale=True) + studio.replace("// CAMERA", PHONE.source()))
        for seed in seeds:
            keys = handheld.path(self.tracks, seed)
            np.testing.assert_array_equal(keys, handheld.path(self.tracks, seed))
            self.assertFalse(np.array_equal(keys, handheld.path(self.tracks, seed + 1)))
            np.testing.assert_array_equal(keys[:, 0], np.arange(0, 5001, 125))
            tracks = handheld.follow(self.tracks, keys)
            metrics(OTHER, tracks)
            for name in tracks.keys() - {"look", "up"}:
                self.assertEqual(tracks[name], self.tracks[name])
            for name, axis, unit in (("look", "yaw", -8), ("up", "pitch", 6)):
                for t, value in tracks[name]:
                    correction = sample(tracks[axis], t) / unit
                    for factor in (0, 1.25):
                        self.assertLessEqual(abs(value + (factor - 1) * correction), 1)
            scene = handheld.stage(studio, keys).replace("// CAMERA", PHONE.source())
            shot = Shot(direct(tracks, inhale=True) + scene)
            np.testing.assert_allclose(shot.eye[::3], keys[:-1, 1:4], atol=1e-10)
            np.testing.assert_allclose(shot.eye, handheld.lenses(keys), atol=1e-10)
            np.testing.assert_array_equal(shot.R, normal.R)
            np.testing.assert_array_equal(shot.shift, normal.shift)
            # Isolate the hand from the actor's movement at 540 × 960.
            near = shot.project([0, 0.727, 0.124])[0] * [540, 960]
            far = shot.project([0, 0.727, -1.5])[0] * [540, 960]
            self.assertGreater(np.ptp(near[:, 0]), 5)
            self.assertLess(np.linalg.norm(np.diff(near, axis=0), axis=1).max(), 2.5)
            self.assertGreater(np.ptp((far - near)[:, 0]), 10)

    def _probe(self):
        # Evaluate just the two moving lid seams and iris centres used by the
        # probe. This avoids allocating the texture atlases or a renderer.
        head = neutral()
        poses = expressions(head)
        ids = sorted({i for eye in SEAMS for row in eye[:2] for i in row})

        def lids(pose):
            return np.array([pose[i] for i in ids])

        face = dict(name="Face", positions=lids(head), poses={k: lids(p) for k, p in poses.items()})
        kits = dict(face=[face], eyes=[])
        for side, rows, name in zip((-1, 1), SEAMS, ("EyeR", "EyeL")):
            rims = [np.array([head[i] for i in row]) for row in rows[:2]]
            globe = _Cornea(*rims, side, camera=PHONE.eye)
            zero = np.zeros(1)
            shapes = {key: globe.surface(zero, zero, key) for key in ("look", "up", "blink")}
            kits["eyes"].append(
                dict(name=name, uv=[[0.5, 0.5]], positions=globe.surface(zero, zero), poses=shapes)
            )

        def probe(tracks, plan, camera=PHONE.eye, screen=None):
            checked = check_eyes(head, poses, tracks, kits, camera=camera, glance=plan, screen=screen)
            return checked["eyeGeometry"]

        return probe

    def test_refocus_follows_speech_and_respects_the_eye_controls(self):
        line = alignment(
            [
                ("b", 400, 465, 0),
                ("ay", 465, 883, 0),
                ("ah", 1130, 2100, 1),
                ("m", 2460, 2630, 2),
                ("ow", 2630, 3530, 2),
            ]
        )
        glance = thought_glance(line)
        base = cues(line, conversational=True, glance=glance, independent_cheeks=True)
        original = metrics(line, base)
        probe = self._probe()
        for actor in CAST.values():
            direction = refocus.plan(line, base, actor.seed)
            self.assertEqual(direction, refocus.plan(line, base, actor.seed))
            screen = direction["screen"]
            self.assertLess(screen["timesMs"][1], 400)
            for move in direction["corrections"]:
                a, b, c, d = move["timesMs"]
                self.assertTrue(screen["timesMs"][1] < a < b < c < d < 5000)
                self.assertTrue(d < glance["timesMs"][0] or a > glance["timesMs"][-1])
                self.assertTrue(all(sample(base["blink"], t / 1000) == 0 for t in range(a, d, 5)))
            for path in (None, handheld.path(base, actor.seed)):
                camera = PHONE.eye if path is None else handheld.lenses(path)
                take = handheld.follow(base, path, refocus=direction)
                for name in base.keys() - {"look", "up"}:
                    self.assertEqual(take[name], base[name])
                report = metrics(line, take)
                self.assertEqual(report["fullBlinkFrames"], original["fullBlinkFrames"])
                self.assertEqual(report["closedLipFrames"], original["closedLipFrames"])
                for name, axis, unit in (("look", "yaw", -8), ("up", "pitch", 6)):
                    self.assertLessEqual(len(take[name]), 128)
                    for t, value in take[name]:
                        correction = sample(take[axis], t) / unit
                        for factor in (0, 1.25):
                            self.assertLessEqual(abs(value + (factor - 1) * correction), 1)
                eyes = probe(take, glance, camera, screen)
                for key in ("EyeL", "EyeR"):
                    self.assertGreaterEqual(len(eyes[key]["screen"]["frames"]), 3)
                    self.assertGreater(eyes[key]["screen"]["minLensOffsetDegrees"], 4)
                    self.assertLess(eyes[key]["screen"]["maxAimErrorDegrees"], 0.5)
                    self.assertLess(eyes[key]["maxGazeErrorDegrees"], 2)
                    self.assertGreaterEqual(len(eyes[key]["glance"]), 3)
                with self.assertRaisesRegex(ValueError, "misses the lens"):
                    probe(take, glance, camera)
                with self.assertRaisesRegex(ValueError, "misses the phone screen"):
                    old = handheld.follow(base, path) if path is not None else base
                    probe(old, glance, camera, screen)

    def test_fixation_keeps_targets_controls_and_contact(self):
        import fixation

        line = alignment(
            [
                ("b", 400, 465, 0),
                ("ay", 465, 883, 0),
                ("ah", 1130, 2100, 1),
                ("m", 2460, 2630, 2),
                ("ow", 2630, 3530, 2),
            ]
        )
        glance = thought_glance(line)
        base = cues(line, conversational=True, glance=glance, independent_cheeks=True)
        clean = metrics(line, base)
        probe = self._probe()
        for actor in CAST.values():
            direction = refocus.plan(line, base, actor.seed)
            for path in (None, handheld.path(base, actor.seed)):
                prepared, plan = fixation.prepare(line, base)
                take = handheld.follow(prepared, path, refocus=direction, fixation=plan)
                self.assertTrue(plan["corrections"])
                self.assertNotEqual(take["blink"], base["blink"])
                self.assertEqual([v for _, v in take["blink"]], [v for _, v in base["blink"]])
                for k in base.keys() - {"blink", "look", "up"}:
                    self.assertEqual(take[k], base[k])
                result = metrics(line, take)
                for key in ("fullBlinkFrames", "closedLipFrames"):
                    self.assertEqual(result[key], clean[key])
                for name, axis, unit in (("look", "yaw", -8), ("up", "pitch", 6)):
                    times = {t for k in (name, axis) for t, _ in take[k]}
                    self.assertLessEqual(len(times), 128)
                    for t in times:
                        correction = sample(take[axis], t) / unit
                        for gain in (0, 1.25):
                            weight = sample(take[name], t) + (gain - 1) * correction
                            self.assertLessEqual(abs(weight), 1)
                lens = PHONE.eye if path is None else handheld.lenses(path)
                report = probe(take, glance, lens, direction["screen"])
                for eye in ("EyeL", "EyeR"):
                    self.assertLess(report[eye]["maxGazeErrorDegrees"], 2)
                    self.assertLess(report[eye]["screen"]["maxAimErrorDegrees"], 0.5)
                    self.assertGreaterEqual(len(report[eye]["glance"]), 3)

    def test_fixation_drift_follows_a_turn_and_recovers(self):
        import fixation

        ms = np.arange(0, 5001, 5)
        base = dict(yaw=[[0, 0], [5, 5]], pitch=[[0, 0], [5, 0]])
        # Only the middle interval looks toward the lens. One candidate
        # lands in a blink. The last span is too brief to interrupt.
        aim = np.zeros((len(ms), 2))
        aim[(ms < 500) | (ms > 3000), 0] = 4.6
        aim[ms > 4800] = 0
        base["blink"] = [[0, 0], [0.99, 0], [1.05, 1], [1.15, 0], [5, 0]]
        plan = dict(vowelsMs=[2170])
        drift = fixation.motion(ms, base, aim, plan)
        self.assertEqual(len(plan["corrections"]), 2)
        self.assertEqual(plan["corrections"][-1]["timesMs"][1], 2105)
        self.assertGreater(drift[:, 0].max(), 0.1)
        self.assertLessEqual(np.linalg.norm(drift, axis=1).max(), 0.28)
        self.assertFalse(drift[:, 1].any())
        self.assertFalse(drift[(ms <= 500) | (ms >= 3000) | ((ms >= 990) & (ms <= 1150))].any())
        np.testing.assert_array_equal(drift, fixation.motion(ms, base, aim, plan))
        base["yaw"] = [[0, 0], [5, 0]]
        self.assertFalse(fixation.motion(ms, base, aim, plan).any())

    def test_no_screen_glance_under_a_blink_or_immediate_speech(self):
        # The existing candid direction moves a blink into the lead-in.
        immediate = alignment([("uw", 0, 3000, 0)])
        for line, tracks in ((OTHER, self.tracks), (immediate, cues(immediate))):
            direction = refocus.plan(line, tracks, 324)
            self.assertIsNone(direction["screen"])
            self.assertTrue(direction["corrections"])
            take = handheld.follow(tracks, None, refocus=direction)
            control = tracks
            for move in direction["corrections"]:
                a, b, c, d = move["timesMs"]
                t = (b + c) / 2000
                self.assertGreater(abs(sample(take["up"], t) - sample(control["up"], t)), 0.05)
                self.assertLess(abs(sample(take["up"], a / 1000) - sample(control["up"], a / 1000)), 0.02)
                self.assertLess(abs(sample(take["up"], d / 1000) - sample(control["up"], d / 1000)), 0.02)

    def test_actual_eye_target_and_negative_controls(self):
        probe = self._probe()
        result = probe(self.tracks, self.plan)
        for key in ("EyeL", "EyeR"):
            self.assertLessEqual(result[key]["maxGazeErrorDegrees"], 2)
            self.assertGreater(result[key]["maxLensOffsetDegrees"], 4)
            self.assertGreaterEqual(len(result[key]["glance"]), 3)
        with self.assertRaisesRegex(ValueError, "misses the lens"):
            probe(self.tracks, None)
        # Deliberately force horizontal fixation back to the lens for the whole shot.
        forced = [[t, -yaw / 8] for t, yaw in self.tracks["yaw"]]
        with self.assertRaisesRegex(ValueError, "misses the glance target"):
            probe(dict(self.tracks, look=forced), self.plan)

        for actor in CAST.values():
            path = handheld.path(self.tracks, actor.seed)
            tracks = handheld.follow(self.tracks, path)
            camera = handheld.lenses(path)
            moving = probe(tracks, self.plan, camera)
            for key in ("EyeL", "EyeR"):
                self.assertLessEqual(moving[key]["maxGazeErrorDegrees"], 2)
                self.assertGreater(moving[key]["maxLensOffsetDegrees"], 4)
            with self.assertRaisesRegex(ValueError, "misses"):
                probe(tracks, self.plan, camera + [0.06, 0, 0])


if __name__ == "__main__":
    unittest.main()
