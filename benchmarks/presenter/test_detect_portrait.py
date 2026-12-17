"""Model-free portrait draft checks. Synthetic image-space curves, no real face data."""

from contextlib import nullcontext
from hashlib import sha256
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import numpy as np
from PIL import Image

import detect_portrait as detector
from portrait import source


OPTIONS = dict(identity="study", focal_pixels=720, groom="knot")


def fixture(ipd=100):
    """Draw concentric arcs in eye-distance units. Unused indices stay at the origin."""
    image = np.full((round(3.8 * ipd), round(3.4 * ipd), 3), 180, np.uint8)
    p = np.zeros((478, 2))

    def arc(indices, x, y, rx, ry, start=np.pi, end=3 * np.pi, closed=True):
        t = np.linspace(start, end, len(indices), endpoint=not closed)
        p[list(indices)] = np.column_stack((x + rx * np.cos(t), y + ry * np.sin(t)))

    for k, x in enumerate((-0.5, 0.5)):
        arc(detector.EYES[k], x, 0, 0.24, 0.09)
        arc(detector.BROWS[k], x, -0.22, 0.28, 0.05)
    arc(detector.FOREHEAD, 0, 0, 1.05, 1.10, np.pi, 2 * np.pi, False)
    arc(detector.JAW, 0, 0.08, 1.05, 1.42, 0, np.pi, False)
    arc(detector.LIPS, 0, 0.70, 0.42, 0.12)
    for indices, y in ((detector.INNER_TOP, 0.69), (detector.INNER_BASE, 0.71)):
        p[list(indices), 0] = np.linspace(-0.37, 0.37, len(indices))
        p[list(indices), 1] = y
    for sign, ids in ((-1, [468, 130, 102, 239, 20]), (1, [473, 359, 331, 459, 250])):
        p[ids] = np.array([[0.5, 0], [0.78, 0], [0.25, 0.45], [0.16, 0.49], [0.09, 0.50]]) * [sign, 1]
    p[[168, 6, 197, 4, 2], 1] = [-0.04, 0.06, 0.18, 0.38, 0.53]
    return image, (p + [1.7, 1.6]) * ipd


def draft(rgb, points, **changes):
    h, w = rgb.shape[:2]
    info = dict(width=w, height=h, sha256="1" * 64)
    return detector.draft(rgb, info, [points], "test", **{**OPTIONS, **changes})


class DetectorTests(unittest.TestCase):
    def test_sparse_curves_scale_and_keep_held_iris_out_of_lid_fit(self):
        for ipd in (90, 120):
            rgb, p = fixture(ipd)
            ann = draft(rgb, p)
            pts, c = ann["points"], ann["contours"]
            self.assertEqual(c["outline"][: len(c["hairline"])], c["hairline"])
            self.assertEqual(c["iris"], [pts[k]["xy"] for k in ("rightIris", "leftIris")])
            self.assertEqual(pts["rightOuterEye"]["xy"], c["eyes"][0][0])
            self.assertEqual(pts["leftOuterEye"]["xy"], c["eyes"][1][8])
            np.testing.assert_allclose(pts["seam"]["xy"], np.array([1.7, 2.3]) * ipd)
            self.assertEqual(c["seam"][0], pts["rightCorner"]["xy"])
            self.assertEqual(c["seam"][-1], pts["leftCorner"]["xy"])
            self.assertEqual(pts["rightIris"]["set"], "hold")
            self.assertEqual(pts["rightLidTop"]["set"], "fit")
            for key in ("leftEar", "rightEar", "leftLobe", "rightLobe"):
                self.assertFalse(pts[key]["visible"])
                self.assertEqual(pts[key]["confidence"], 0)
            p[[468, 473], 0] += 3
            moved = draft(rgb, p)["points"]
            self.assertNotEqual(moved["rightIris"]["xy"], pts["rightIris"]["xy"])
            for k in ("rightLidTop", "rightLidBase", "leftLidTop", "leftLidBase"):
                self.assertEqual(moved[k]["xy"], pts[k]["xy"])

    def test_pixel_evidence_changes_hair_lip_and_nostril_estimates(self):
        rgb, p = fixture()
        before = draft(rgb, p)
        rgb[:30] = 25
        rgb[232, 130:210] = 15
        rgb[209:214, 152:156] = 10
        after = draft(rgb, p)
        self.assertGreater(
            min(y for x, y in after["contours"]["hairline"]),
            min(y for x, y in before["contours"]["hairline"]),
        )
        self.assertGreater(after["points"]["seam"]["xy"][1], before["points"]["seam"]["xy"][1])
        self.assertGreater(
            after["points"]["rightNostril"]["xy"][0], before["points"]["rightNostril"]["xy"][0]
        )
        self.assertEqual(after["points"]["leftNostril"]["xy"], before["points"]["leftNostril"]["xy"])

    def test_alar_folds_need_a_trough_not_a_lighting_gradient(self):
        rgb, p = fixture()
        rgb[:] = np.linspace(80, 210, rgb.shape[1]).astype(np.uint8)[None, :, None]
        flat = draft(rgb, p)["points"]
        rgb[198:212, 140:143] = 25
        rgb[198:212, 198:201] = 25
        folds = draft(rgb, p)["points"]
        for side, index, sign in (("rightWing", 102, -1), ("leftWing", 331, 1)):
            np.testing.assert_allclose(flat[side]["xy"], p[index])
            self.assertGreater(sign * (folds[side]["xy"][0] - p[index, 0]), 1)
        p[263] = p[33]
        with self.assertRaises(ValueError):
            draft(rgb, p)

    def test_reject_zero_length_forehead_ray(self):
        rgb, p = fixture()
        p[10] = np.mean(p[[468, 473]], axis=0)
        with self.assertRaisesRegex(ValueError, "forehead"):
            draft(rgb, p)

    def test_reject_ambiguous_incomplete_and_nonfrontal_inputs(self):
        rgb, p = fixture()
        for faces in ([], [p, p], [p[:468]], [np.zeros((478, 3))]):
            with self.assertRaises(ValueError):
                detector._frontal(faces, rgb.shape)
        for index, axis, value, why in (
            (1, 0, np.nan, "finite"),
            (1, 1, np.inf, "finite"),
            (1, 0, -0.01, "entire"),
            (1, 1, len(rgb), "entire"),
            (473, 0, 199, "upright"),
            (473, 0, 80, "upright"),
            (473, 1, 179, "upright"),
            (4, 0, 188, "frontal"),
            (145, 1, 152, "open"),
            (386, 1, 167, "open"),
            (14, 1, 236, "closed"),
        ):
            points = p.copy()
            points[index, axis] = value
            with self.subTest(index=index, value=value), self.assertRaisesRegex(ValueError, why):
                draft(rgb, points)
        p[list(detector.FOREHEAD), 1] -= 25
        with self.assertRaisesRegex(ValueError, "forehead"):
            draft(rgb, p)

    def test_final_trace_still_requires_valid_identity_lens_groom_and_contours(self):
        rgb, p = fixture()
        for change in (dict(identity="../escape"), dict(focal_pixels=10), dict(groom="unknown")):
            with self.subTest(change=change), self.assertRaises(ValueError):
                draft(rgb, p, **change)
        p[list(detector.BROWS[1])] = [175, 140]
        with self.assertRaisesRegex(ValueError, "brows"):
            draft(rgb, p)

    def test_model_pin_precedes_import_and_detector_uses_oriented_pixel_centers(self):
        rgb, _ = fixture()
        payload = b"stub"
        fake_bytes = patch.object(source, "read_bytes", return_value=payload)
        with fake_bytes, patch.dict(sys.modules, mediapipe=None):
            with self.assertRaisesRegex(ValueError, "digest"):
                detector.detect(rgb, None)
            with patch.object(detector, "MODEL", sha256(payload).hexdigest()):
                with self.assertRaisesRegex(ValueError, "optional MediaPipe"):
                    detector.detect(rgb, None)
                mp = Mock(__version__="test")
                landmarker = Mock()
                landmarker.detect.return_value.face_landmarks = [[SimpleNamespace(x=0.25, y=0.75)]]
                mp.tasks.vision.FaceLandmarker.create_from_options.return_value = nullcontext(landmarker)
                sys.modules["mediapipe"] = mp
                faces, _ = detector.detect(rgb, None)
                np.testing.assert_array_equal(faces[0], [[84.5, 284.5]])
                self.assertEqual(mp.tasks.vision.FaceLandmarkerOptions.call_args.kwargs["num_faces"], 2)

    def test_exclusive_json_and_manual_loader_without_mediapipe(self):
        rgb, points = fixture()
        with tempfile.TemporaryDirectory() as folder, patch.dict(sys.modules, mediapipe=None):
            photo, out = Path(folder, "input.png"), Path(folder, "trace.json")
            Image.fromarray(rgb).save(photo)
            with patch.object(detector, "detect", return_value=([points], "test")) as detect:
                with self.assertRaises(ValueError):
                    detector.write_trace(photo, None, photo, **OPTIONS)
                ann = detector.write_trace(photo, None, out, **OPTIONS)
                with self.assertRaises(FileExistsError):
                    detector.write_trace(photo, None, out, **OPTIONS)
                detect.assert_called_once()
            saved = json.loads(out.read_bytes())
            self.assertEqual(saved, ann)
            self.assertEqual(saved["image"]["sha256"], sha256(photo.read_bytes()).hexdigest())
            self.assertTrue(saved["draft"]["review"])
            self.assertTrue(all(isinstance(s, str) for s in saved["draft"]["review"]))
            self.assertEqual(source.load(photo, out)[2], saved)
            saved.pop("draft")
            out.write_text(json.dumps(saved), encoding="utf-8")
            self.assertEqual(source.load(photo, out)[2], saved)
