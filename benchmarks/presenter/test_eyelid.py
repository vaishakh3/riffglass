"""Validate the native eyelid contours separately from visible upper folds."""

from copy import deepcopy
from pathlib import Path
import unittest
from unittest.mock import patch

import numpy as np

from cast import MIRA, PHONE, STUDIO, lid_folds
from head import SOURCE
from lid_rings import SEAMS
from portrait.diagnostics import measure
from portrait.eyelid import fit_folds, refine_lids
from portrait.fit import fit, project
from portrait.source import load


def _chart(scale=5):
    # Dark lashes on both margins. Only the separate line above them
    # should be identified as a fold. Heights differ on the two eyes.
    top = 10 * scale
    h, w = 21 * scale, 100 * scale
    rgb = np.full((h, w, 3), [182, 150, 129], dtype=np.uint8)
    rgb[top - scale : top] = 36
    eyes, points = [], {}
    for x, mm, name in ((8, 3, "right"), (65, 4, "left")):
        a, b, low = x * scale, (x + 27) * scale, top + 8 * scale
        eyes.append([[a, top], [b, top], [b, low], [a, low]])
        points[name + "LidTop"] = dict(visible=True, confidence=1, set="fit")
        y = top - mm * scale
        rgb[y - 1 : y + 2, a:b] = 61
    return rgb, dict(contours=dict(eyes=eyes), points=points), dict(t=[0, 0, -800], f=800 * scale)


class UpperFold(unittest.TestCase):
    def test_known_ridges_and_fallback(self):
        for scale in (4, 6):
            rgb, ann, cam = _chart(scale)
            before = rgb.copy()
            folds = fit_folds(rgb, ann, cam)
            np.testing.assert_allclose(folds["heightMm"], [[3] * 3, [4] * 3], atol=0.125)
            self.assertEqual(lid_folds(dict(upperLidFold=folds)), folds)
            self.assertIsNone(lid_folds({}))
            for eye in ann["contours"]["eyes"]:
                eye.reverse()
            self.assertEqual(fit_folds(rgb, ann, cam), folds)
            np.testing.assert_array_equal(rgb, before)
            for change in (dict(visible=False), dict(set="hold"), dict(confidence=0.1)):
                missing = deepcopy(ann)
                missing["points"]["leftLidTop"].update(change)
                self.assertIsNone(fit_folds(rgb, missing, cam))
            # Preserve both lash lines but erase the second trough on just one side.
            rgb[: 8 * scale, : 50 * scale] = 120
            self.assertIsNone(fit_folds(rgb, ann, cam))
        self.assertIsNone(fit_folds(*_chart(2)))

    def test_three_portraits(self):
        # Approximate eye-plane scales in px/mm. The solver supplies these
        # during reconstruction. Do not use the reserved pupil landmarks.
        root = Path(__file__).resolve().parent / "portrait" / "fixtures"
        for name, scale in (("mara", 4.72), ("simone", 5.39), ("nari", 4.67)):
            rgb, _, ann = load(root / name / (name + ".png"), root / name / "landmarks.json")
            del ann["contours"]["iris"]
            folds = fit_folds(rgb, ann, dict(t=[0, 0, -800], f=800 * scale))
            if name == "nari":
                self.assertIsNone(folds)
                continue
            right, left = folds["heightMm"]
            self.assertGreater(min(folds["confidence"]), 0.7)
            if name == "mara":
                self.assertAlmostEqual(right[1], 2, delta=0.25)
                self.assertAlmostEqual(left[1], 2.6, delta=0.25)
            else:
                self.assertAlmostEqual(right[1], 4.45, delta=0.25)
                self.assertAlmostEqual(left[1], 3, delta=0.25)


class NativeLids(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from rig import template

        cls.head, cls.poses = template(
            "mira", {}, refine=True, mandible=True, nasal_shape=True, alar_roll=True,
            smile_shape=True, sockets=True, chin_shape=True, incisor_contours=True,
            portrait_map=True, independent_cheeks=True,
        )

    def test_visible_traces_fit_both_eyes_and_preserve_motion(self):
        root = Path(__file__).resolve().parent / "portrait" / "fixtures"
        for name in ("mara", "simone", "nari"):
            with self.subTest(name=name):
                _, _, ann = load(root / name / (name + ".png"), root / name / "landmarks.json")
                head, poses, *data = fit(self.head, self.poses, SOURCE, ann)
                report = measure(ann, SOURCE, self.head, *data)
                for eye in ("right", "left"):
                    scores = report["apertures"][eye]
                    self.assertTrue(scores["refined"])
                    for key in ("meanPx", "p95Px"):
                        self.assertLess(scores["fitted"][key], scores["broad"][key])
                    self.assertGreater(scores["fitted"]["iou"], scores["broad"]["iou"])
                # Diagnostics and the UV projection must describe the changed mesh.
                expected = project(100 * np.array(list(head.values())), data[0])[0]
                np.testing.assert_allclose(expected, data[-1][-2], atol=1e-9, rtol=0)
                self.check_motion(head, poses)

    def test_shallower_brow_keeps_the_rig_clear(self):
        from portrait.fit import ANCHORS
        from portrait.upper_plate import refine, support
        from portrait_brows import brows

        root = Path(__file__).resolve().parent / "portrait" / "fixtures"
        for name in ("mara", "simone", "nari"):
            rgb, _, ann = load(root / name / (name + ".png"), root / name / "landmarks.json")
            old, previous, cam, *_ = fit(self.head, self.poses, SOURCE, ann)
            amount = support(rgb, ann, cam)
            self.assertEqual(amount, 0 if name == "mara" else 2.4)
            if not amount:
                continue
            head, poses, *result = fit(self.head, self.poses, SOURCE, ann, orbital_pixels=rgb)
            projected = project(np.array(list(head.values())) * 100, cam)[0]
            np.testing.assert_allclose(projected, result[-1][-2], atol=1e-9, rtol=0)
            keys = list(head)
            index = {i: n for n, i in enumerate(keys)}
            pins = {v for row in ANCHORS.values() for v in row}
            pins.update(v for rows in SEAMS for row in rows for v in row)
            for tag in ("r-eye", "l-eye"):
                pins.update(i for row in SOURCE["rings"][tag][:5] for i in row)

            def stack(shape, targets):
                return np.array([[p[i] for i in keys] for p in (shape, *targets.values())]) * 100

            stock, new = stack(old, previous), stack(head, poses)
            locked = [index[i] for i in pins]
            np.testing.assert_array_equal(stock[:, locked], new[:, locked])
            np.testing.assert_array_equal(stock[..., :2], new[..., :2])
            np.testing.assert_allclose(new - new[:1], stock - stock[:1], atol=1e-10, rtol=0)
            self.assertGreater(np.max(stock - new), 2.0)
            self.assertLessEqual(np.max(abs(stock - new)), 2.400001)
            self.check_winding(stock, new, index)
            self.check_motion(head, poses)
            (part,) = brows(head, poses["brow"], cam, ann, rgb)
            self.assertTrue(np.isfinite(part["poses"]["brow"]).all())
            for bad in (-1.0, 2.41, float("nan")):
                with self.assertRaises(ValueError):
                    refine(stock, index, bad)

    def test_upper_support_requires_paired_evidence(self):
        from portrait.upper_plate import support

        root = Path(__file__).resolve().parent / "portrait" / "fixtures" / "nari"
        rgb, _, ann = load(root / "nari.png", root / "landmarks.json")
        cam = dict(t=[0, 0, -800], f=800 * 4.67)
        del ann["contours"]["iris"]
        for point in ann["points"].values():
            if point["set"] == "hold":
                del point["xy"]
        expected = support(rgb, ann, cam)
        self.assertGreater(expected, 1)
        for eye in ann["contours"]["eyes"]:
            eye.reverse()
        self.assertEqual(support(rgb, ann, cam), expected)
        for change in (dict(visible=False), dict(set="hold"), dict(confidence=0.1)):
            changed = deepcopy(ann)
            changed["points"]["rightLidBase"].update(change)
            self.assertEqual(support(rgb, changed, cam), 0.0)
        self.assertEqual(support(rgb, ann, dict(cam, f=1600)), 0.0)
        self.assertEqual(support(np.zeros_like(rgb), ann, cam), 0.0)
        self.assertEqual(support(rgb[:650], ann, cam), 0.0)
        ann["contours"]["eyes"].reverse()
        self.assertEqual(support(rgb, ann, cam), 0.0)

    def check_motion(self, head, poses):
        import handheld
        from complexion import face
        from cues import cues, thought_glance
        from eye_check import check_eyes
        from eyes import _Cornea, eyes, fit_eye_lifts
        from test_cues import OTHER
        from test_sockets import SocketsTest

        pivots = fit_eye_lifts(head)
        with patch("complexion.paint", return_value=(None, None, None)):
            skin = face(head, poses, actor=MIRA)
        for lens in (PHONE, STUDIO):
            plan = thought_glance(OTHER) if lens == PHONE else None
            tracks = cues(OTHER, conversational=bool(plan), glance=plan, independent_cheeks=True)
            camera = lens.eye
            if plan:
                path = handheld.path(tracks, MIRA.seed)
                tracks, camera = handheld.follow(tracks, path), handheld.lenses(path)
            with patch.object(_Cornea, "texture", return_value=None):
                globes = eyes(
                    head, poses["blink"], poses["cheek"], actor=MIRA, camera=lens.eye,
                    lift="cheek", sockets=True, pivots=pivots,
                )
            SocketsTest().check_coverage(head, poses, skin, globes)
            stats = check_eyes(
                head, poses, tracks, dict(face=skin, eyes=globes),
                camera=camera, glance=plan, pivots=pivots,
            )["eyeGeometry"]
            self.assertEqual(stats["frames"], 120)
            for eye in ("EyeR", "EyeL"):
                self.assertEqual(len(stats[eye]["blinks"]), 2)
                self.assertGreaterEqual(stats[eye]["minPupilClearanceMm"], 1.0)
                self.assertLessEqual(stats[eye]["maxGazeErrorDegrees"], 2)

    def test_abstention_and_locked_landmarks(self):
        folder = Path(__file__).resolve().parent / "portrait" / "fixtures" / "simone"
        _, _, ann = load(folder / "simone.png", folder / "landmarks.json")
        head, poses, *data = fit(self.head, self.poses, SOURCE, ann, stock_lids=True)
        scores = measure(ann, SOURCE, self.head, *data)["apertures"]
        self.assertFalse(any(eye["refined"] for eye in scores.values()))
        index = {i: k for k, i in enumerate(head)}
        stock = 100 * np.array([[pose[i] for i in head] for pose in (head, *poses.values())])

        def apply(changed):
            candidate = stock.copy()
            refine_lids(candidate, index, changed, data[0])
            return candidate

        candidate = apply(ann)
        pinned = [index[i] for i in SOURCE["neck"]]
        pinned.extend(index[i] for rows in SEAMS for i in (rows[0][0], rows[0][-1]))
        np.testing.assert_array_equal(candidate[:, pinned], stock[:, pinned])
        np.testing.assert_array_equal(candidate[:, :, 2], stock[:, :, 2])
        self.assertGreater(abs(candidate - stock).max(), 0.25)
        self.assertLessEqual(abs(candidate - stock).max(), 1.04)
        self.check_winding(stock, candidate, index)
        del ann["contours"]["iris"]
        for point in ann["points"].values():
            if point["set"] == "hold":
                del point["xy"]
        np.testing.assert_array_equal(apply(ann), candidate)
        for eye in ann["contours"]["eyes"]:
            eye.reverse()
        np.testing.assert_allclose(apply(ann), candidate, atol=1e-9, rtol=0)
        for change in (dict(visible=False), dict(confidence=0.3), dict(set="hold")):
            changed = deepcopy(ann)
            changed["points"]["rightLidTop"].update(change)
            changed["points"]["leftLidBase"].update(change)
            np.testing.assert_array_equal(apply(changed), stock)
        ann["contours"]["eyes"].reverse()
        np.testing.assert_array_equal(apply(ann), stock)

    def check_winding(self, stock, candidate, index):
        from test_sockets import _check_winding

        changed = np.any(stock != candidate, axis=(0, 2))
        quads = np.asarray([[index[i] for i, _ in q] for q in SOURCE["f"]])
        cells = quads[changed[quads].any(axis=1)]
        tri = cells[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
        blink, cheek = [1 + list(self.poses).index(k) for k in ("blink", "cheek")]
        for b in np.linspace(0, 1, 7):
            for c in np.linspace(0, 1, 7):
                before, after = [
                    m[0] + b * (m[blink] - m[0]) + c * (m[cheek] - m[0])
                    for m in (stock, candidate)
                ]
                cosine, low, high = _check_winding(before, after, tri)
                self.assertGreater(cosine, 0.87)
                self.assertGreater(low, 0.53)
                self.assertLess(high, 1.42)


if __name__ == "__main__":
    unittest.main()
