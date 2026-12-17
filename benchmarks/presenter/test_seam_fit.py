"""Paired portrait fits. Neither lip contour nor reserved landmarks drive the opt-in."""
from copy import deepcopy
from pathlib import Path
import unittest
from unittest.mock import patch

import numpy as np

from head import SOURCE
from labiodental import shares
from portrait import seam, source
from portrait.diagnostics import _seam, _vermilion, geometry, lip_crossings
from portrait.fit import ANCHORS, _basis, _support, fit
from rig import template


class SeamFit(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.head, cls.poses = template(
            "mira", {}, refine=True, mandible=True, nasal_shape=True, alar_roll=True,
            smile_shape=True, sockets=True, chin_shape=True, incisor_contours=True,
            portrait_map=True, independent_cheeks=True,
        )
        cls.index = {i: j for j, i in enumerate(cls.head)}
        donor = np.asarray(list(cls.head.values())) * 100
        names, basis = _basis(donor, *_support(donor, list(cls.head), SOURCE))
        cls.lift = names.index("mouthLift")
        cls.field = basis[:, :, cls.lift]
        cls.pixels, cls.ann = cls.inputs("mara")
        cls.original = fit(cls.head, cls.poses, SOURCE, cls.ann)
        cls.details = {}
        cls.result = fit(
            cls.head, cls.poses, SOURCE, cls.ann, seam_pixels=cls.pixels, seam_report=cls.details
        )

    @staticmethod
    def inputs(name):
        path = Path(source.__file__).parent / "fixtures" / name
        pixels, _, ann = source.load(path / (name + ".png"), path / "landmarks.json")
        return pixels, ann

    def check_pair(self, old, new, ann, details):
        # Only one existing coefficient changes. Hold all other fit decisions fixed.
        col = 7 + self.lift
        np.testing.assert_array_equal(np.delete(old[5], col), np.delete(new[5], col))
        self.assertEqual(details["beforeMm"], old[5][col])
        self.assertEqual(details["afterMm"], new[5][col])
        self.assertLessEqual(abs(new[5][col]), 0.6)
        self.assertGreater(details.get("fraction", 0), 0)
        self.assertNotIn("skipped", details)
        change = self.field * (new[5][col] - old[5][col])
        for key, shape in (("neutral", self.head), *self.poses.items()):
            before, after = (r[0] if key == "neutral" else r[1][key] for r in (old, new))
            geometry((shape, after), SOURCE)
            delta = np.array([after[i] - before[i] for i in self.index]) * 100
            np.testing.assert_allclose(delta, change, atol=1e-10, rtol=0)

        def weights(result):
            mm = np.array([result[0][i] for i in self.index]) / 10
            pivot = mm[[self.index[i] for i in ANCHORS["seam"]]].mean(0) * [0, 1, 1]
            return shares(mm, pivot)

        np.testing.assert_allclose(weights(old), weights(new), atol=1e-10, rtol=0)
        a, b = [_seam(ann, SOURCE, list(self.index), *r[-1][-2:]) for r in (old, new)]
        self.assertEqual(b["matched"], 256)
        self.assertLess(b["meanAbsPx"], a["meanAbsPx"])
        self.assertLess(b["p95Px"], a["p95Px"])
        before, after = [
            _vermilion(ann, SOURCE, self.head, r[2], r[3], r[5])["fitted"] for r in (old, new)
        ]
        self.assertGreater(after["iou"], before["iou"])
        self.assertLess(after["meanPx"], before["meanPx"])
        for group in ("hold", "fit"):
            rows = [j for j, k in enumerate(ANCHORS) if ann["points"][k]["set"] == group]
            a, b = [np.linalg.norm(r[-1][1][rows], axis=1).mean() for r in (old, new)]
            self.assertLess(b, a if group == "hold" else a + 0.15)

    def test_cli_flag(self):
        import reconstruct

        for args in ([], ["--fit-seam"]):
            argv = ["reconstruct.py", "portrait.png", "landmarks.json", "identity", *args]
            with patch("sys.argv", argv), patch("builtins.print"), patch.object(
                reconstruct, "bake", return_value={}
            ) as bake:
                reconstruct.main()
            self.assertEqual(bake.call_args.kwargs["fit_seam"], bool(args))

    def test_boundary_report_is_independent_of_seam_fitting(self):
        from reconstruct import _fit_report

        for result, seam in ((self.original, None), (self.result, self.details)):
            report = _fit_report(self.ann, self.head, result, seam)
            self.assertEqual("seamFit" in report, seam is not None)
            self.assertEqual(report.get("seamFit"), seam)
            marks = report["lipCrossings"]
            self.assertEqual(set(marks), {"upperLip", "lowerLip"})
            self.assertEqual(marks, lip_crossings(self.ann, result[0], result[2]))
            for key in marks:
                donor = report["fitted"]["landmarks"][key]
                np.testing.assert_array_equal(donor["estimated"], result[-1][0][list(ANCHORS).index(key)])
                self.assertEqual(marks[key]["set"], "hold")

    def test_mara_and_held_coordinates(self):
        self.assertEqual(self.details["observation"], "paired-ridges")
        self.check_pair(self.original, self.result, self.ann, self.details)
        before = lip_crossings(self.ann, self.original[0], self.original[2])
        self.assertEqual(before["upperLip"]["set"], "hold")
        self.assertEqual(before["upperLip"]["donorVertices"], [363])
        self.assertEqual(before["upperLip"]["pigmentVertices"], [467, 456])
        self.assertLess(abs(before["upperLip"]["deltaPx"][1]), 1)
        self.assertGreater(abs(self.original[-1][1][list(ANCHORS).index("upperLip"), 1]), 10)
        changed = deepcopy(self.ann)
        for point in changed["points"].values():
            if point["set"] == "hold":
                point["xy"] = [100, 100]
        for key in ("seam", "lips"):
            changed["contours"][key] = [[x - 30, y + 60] for x, y in changed["contours"][key]]
        modified = fit(self.head, self.poses, SOURCE, changed, seam_pixels=self.pixels)
        np.testing.assert_array_equal(modified[5], self.result[5])
        np.testing.assert_array_equal(modified[-1][-2], self.result[-1][-2])

    def test_other_portraits(self):
        for name in ("simone", "nari"):
            with self.subTest(name=name):
                pixels, ann = self.inputs(name)
                old = fit(self.head, self.poses, SOURCE, ann)
                report = {}
                new = fit(self.head, self.poses, SOURCE, ann, seam_pixels=pixels, seam_report=report)
                self.check_pair(old, new, ann, report)

    def test_missing_evidence_and_unsafe_steps(self):
        camera = self.original[2]
        old = self.original[5][7 + self.lift]
        meshes = 100 * np.array([[head[i] for i in self.index] for head in
                                (self.original[0], *self.original[1].values())])
        mark = self.ann["points"]["seam"]

        def attempt(sample, pixels=self.pixels):
            trial = meshes.copy()
            info = seam.refine(trial, self.index, SOURCE, camera, pixels, sample, old, self.field)
            self.assertIn("skipped", info)
            self.assertEqual(info["beforeMm"], info["afterMm"])
            np.testing.assert_array_equal(trial, meshes)

        for update in (dict(visible=False), dict(confidence=0.2), dict(set="hold"), dict(xy=[0, 0])):
            attempt(dict(mark, **update))
        attempt(mark, self.pixels[:80])
        with patch.object(seam, "_fraction", return_value=0):
            attempt(mark)
