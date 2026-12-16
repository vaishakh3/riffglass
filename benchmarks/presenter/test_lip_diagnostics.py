"""Checks on the geometric lip contour, separate from texture transfer."""

from copy import deepcopy
from pathlib import Path
import unittest

import numpy as np

from head import SOURCE
from portrait import source
from portrait.diagnostics import _boundary, _seam, _vermilion
from portrait.fit import fit, project
from rig import template


class LipDiagnostics(unittest.TestCase):
    def test_equal_boundaries_with_extra_points_and_reverse_order(self):
        points = np.array([[0, 0], [0, 10], [10, 10], [10, 0]])
        other = np.insert(points, 1, [0, 4], axis=0)[::-1]
        stats = _boundary(points, other)
        self.assertEqual(stats["iou"], 1)
        self.assertAlmostEqual(stats["p95Px"], 0)
        self.assertAlmostEqual(stats["meanPx"], 0)

    def test_disjoint_large_boundaries_keep_a_bounded_mask(self):
        points = np.array([[0, 0], [0, 10], [10, 10], [10, 0]])
        stats = _boundary(points, points + [5000, 0])
        self.assertEqual(stats["iou"], 0)
        self.assertLessEqual(stats["rasterScale"] * 5011, 2048)
        self.assertGreater(stats["meanPx"], 4989)

    @classmethod
    def setUpClass(cls):
        fixture = Path(__file__).resolve().parent / "portrait" / "fixtures" / "mara"
        _, _, ann = source.load(fixture / "mara.png", fixture / "landmarks.json")
        head, poses = template(
            "mira",
            {},
            refine=True,
            mandible=True,
            nasal_shape=True,
            alar_roll=True,
            smile_shape=True,
            sockets=True,
            chin_shape=True,
            incisor_contours=True,
            portrait_map=True,
            independent_cheeks=True,
        )
        cls.head = head
        cls.ann = ann
        cls.fitted = fit(head, {"open": poses["open"]}, SOURCE, ann)

    def test_fitted_contour_and_known_trace_offset(self):
        _, _, camera, names, _, p2, *_ = self.fitted
        head, ann = self.head, self.ann
        before = p2.copy()
        report = _vermilion(ann, SOURCE, head, camera, names, p2)
        self.assertEqual(report["lowerSource"], "adult prior")
        self.assertFalse(report["atLimit"])
        self.assertLess(report["fitted"]["meanPx"], report["broad"]["meanPx"])
        self.assertGreater(report["fitted"]["iou"], report["broad"]["iou"])
        altered = deepcopy(ann)
        altered["contours"]["lips"] = (np.asarray(ann["contours"]["lips"]) + [300, 0]).tolist()
        displaced = _vermilion(altered, SOURCE, head, camera, names, p2)
        self.assertEqual(displaced["fitted"]["iou"], 0)
        self.assertGreater(displaced["fitted"]["meanPx"], 60)
        np.testing.assert_array_equal(before, p2)

    def test_visible_seam_tracks_the_occluding_surface_and_keeps_its_grid(self):
        _, poses, camera, *_, final = self.fitted
        keys = list(self.head)
        xy, depth = final[-2:]

        def measure(ann):
            return _seam(ann, SOURCE, keys, xy, depth)

        neutral = measure(self.ann)
        self.assertEqual(neutral["matched"], neutral["columns"])
        self.assertGreater(neutral["meanAbsPx"], 0)
        altered = deepcopy(self.ann)
        trace = altered["contours"]["seam"]
        trace.reverse()
        self.assertEqual(measure(altered), neutral)
        for point in trace:
            point[1] += 12
        offset = measure(altered)
        self.assertAlmostEqual(offset["biasDownPx"], neutral["biasDownPx"] - 12)
        self.assertAlmostEqual(offset["centredMeanAbsPx"], neutral["centredMeanAbsPx"])
        trace[1][0] = trace[0][0]
        self.assertIn("reason", measure(altered))

        opened = 100 * np.array([poses["open"][i] for i in keys])
        absent = _seam(self.ann, SOURCE, keys, *project(opened, camera))
        self.assertIn("reason", absent)
        self.assertNotIn("meanAbsPx", absent)
