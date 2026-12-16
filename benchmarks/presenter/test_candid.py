"""Check the authored glance and the projected eye axes without building a project."""

import re
import unittest

import numpy as np

from cast import PHONE
from cues import MOUTH, cues, metrics, sample, thought_glance
from direct import direct
from eye_check import check_eyes
from eyes import _Cornea
from head import expressions, neutral
from lid_rings import SEAMS
from test_cues import OTHER, alignment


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

    def test_actual_eye_target_and_negative_controls(self):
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

        def probe(tracks, plan):
            return check_eyes(head, poses, tracks, kits, camera=PHONE.eye, glance=plan)["eyeGeometry"]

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


if __name__ == "__main__":
    unittest.main()
