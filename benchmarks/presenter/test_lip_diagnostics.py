"""Checks on the geometric lip contour, separate from texture transfer."""

from copy import deepcopy
from pathlib import Path
import unittest

import numpy as np

from head import SOURCE
from portrait import source
from portrait.diagnostics import _boundary, _vermilion
from portrait.fit import fit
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

    def test_fitted_contour_and_known_trace_offset(self):
        fixture = Path(__file__).resolve().parent / "portrait" / "fixtures" / "mara"
        _, _, ann = source.load(fixture / "mara.png", fixture / "landmarks.json")
        head, _ = template(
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
        _, _, camera, names, _, p2, *_ = fit(head, {}, SOURCE, ann)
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
