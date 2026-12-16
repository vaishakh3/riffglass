"""Exercise the optional cheek track against the actual bind head and blink probe."""

import unittest

import numpy as np

from affect import split_smile
from cast import CAST, PHONE
from cues import cues, metrics, sample, thought_glance
from direct import direct
from eye_check import check_eyes
from eyes import _Cornea, _lashes
from head import SOURCE, expressions, neutral
from lid_rings import SEAMS
from test_cues import OTHER


class CheekTests(unittest.TestCase):
    def test_existing_keys_and_controls_are_preserved(self):
        for conversational, plan in ((False, None), (True, None), (True, thought_glance(OTHER))):
            options = dict(conversational=conversational, glance=plan)
            regular = cues(OTHER, **options)
            split = cues(OTHER, independent_cheeks=True, **options)
            self.assertEqual(regular, {k: v for k, v in split.items() if k != "cheek"})
            self.assertNotIn("cheek", direct(regular))
            report = metrics(OTHER, split)
            self.assertEqual(report["closedLipFrames"], metrics(OTHER, regular)["closedLipFrames"])
            self.assertLessEqual(len(split["cheek"]), 128)
            for frame in report["closedLipFrames"]:
                self.assertEqual(sample(split["smile"], frame / 24), 0)
                self.assertGreater(sample(split["cheek"], frame / 24), 0)
            text = direct(split, inhale=True)
            self.assertEqual(text.count('.withShapeClip("line", "cheek", miraCheekKeys)'), 2)
            self.assertEqual(text.count('.withShapeClip("line", "smile", miraSmileKeys)'), 1)
            self.assertIn("const miraCheekKeys = [\n    miraSmile(", text)
            self.assertNotIn("cheek", text.split("fn miraMouth(")[1].split("}")[0])
            with self.assertRaisesRegex(ValueError, "cheek"):
                metrics(OTHER, dict(split, cheek=[[0, 0], [5, 1.1]]))

    def test_pinned_regions_and_actual_blinks(self):
        plan = thought_glance(OTHER)
        tracks = cues(OTHER, conversational=True, glance=plan, independent_cheeks=True)
        pinned = set(SOURCE["neck"]) | {558, 575, 592}
        pinned.update(i for row in SOURCE["rings"]["mouth"] for i in row)
        pinned.update(i for f in SOURCE["regions"]["mouth"] for i, _ in SOURCE["f"][f])
        seams = sorted({i for eye in SEAMS for row in eye for i in row})
        for actor in CAST.values():
            head = neutral(actor=actor)
            full = expressions(head)
            parts = split_smile(head, full, SOURCE)
            self.assertEqual(len(parts), 8)

            def rows(pose, ids):
                return np.array([pose[i] for i in ids])

            def lids(pose):
                return rows(pose, seams)

            self.assertTrue(np.array_equal(rows(parts["smile"], pinned), rows(full["smile"], pinned)))
            self.assertTrue(np.array_equal(rows(parts["cheek"], pinned), rows(head, pinned)))
            np.testing.assert_allclose(lids(parts["cheek"]), lids(full["smile"]), atol=1e-12, rtol=0)
            np.testing.assert_allclose(lids(parts["smile"]), lids(head), atol=1e-12, rtol=0)
            np.testing.assert_allclose(
                rows(parts["smile"], head) + rows(parts["cheek"], head) - rows(head, head),
                rows(full["smile"], head), atol=1e-12, rtol=0,
            )
            # Only the lid edges and iris centres are needed for this probe.
            skin = dict(name="Face", positions=lids(head), poses={k: lids(p) for k, p in parts.items()})
            eyes = []
            for side, eye, name in zip((-1, 1), SEAMS, ("EyeR", "EyeL")):
                rim = [rows(head, row) for row in eye[:2]]
                globe = _Cornea(*rim, side, camera=PHONE.eye)
                z = np.zeros(1)
                shapes = {k: globe.surface(z, z, k) for k in ("look", "up", "blink")}
                eyes.append(dict(name=name, uv=[[0.5, 0.5]], positions=globe.surface(z, z), poses=shapes))
                for n in (0, 1):
                    def lash(key, smile):
                        rng = np.random.default_rng(3913 + side)
                        edges = [(rows(p, eye[n]), rows(p, eye[n + 2])) for p in (head, full["blink"], smile)]
                        return _lashes(name, n == 0, edges, side, rng, key)["poses"]

                    old = lash("smile", full["smile"])
                    new = lash("cheek", parts["cheek"])
                    self.assertEqual(set(new), {"blink", "cheek"})
                    np.testing.assert_allclose(old["smile"], new["cheek"], atol=1e-12, rtol=0)
            report = check_eyes(head, parts, tracks, dict(face=[skin], eyes=eyes), camera=PHONE.eye, glance=plan)
            for name in ("EyeR", "EyeL"):
                self.assertEqual(len(report["eyeGeometry"][name]["blinks"]), 2)


if __name__ == "__main__":
    unittest.main()
