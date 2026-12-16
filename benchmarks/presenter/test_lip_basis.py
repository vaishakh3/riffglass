"""The portrait adds lip corrections to neutral geometry only."""

from copy import deepcopy
from pathlib import Path
import unittest

import numpy as np

from head import SOURCE
from portrait import source
from portrait.fit import ANCHORS, _basis, _support, fit
from rig import template


class LipBasis(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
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
        cls.index = {i: k for k, i in enumerate(head)}
        cls.q = 100 * np.array(list(head.values()))
        cls.poses = poses
        cls.weights, cls.seam = _support(cls.q, list(head), SOURCE)
        cls.names, cls.modes = _basis(cls.q, cls.weights, cls.seam)

    def test_exposed_vermilion_and_arch(self):
        upper = self.modes[:, :, self.names.index("upperRoll")]
        lower = self.modes[:, :, self.names.index("lowerRoll")]
        height = upper + lower
        np.testing.assert_array_equal(upper * lower, 0)
        arch = self.modes[:, :, self.names.index("bowWidth")]
        self.assertLess(lower[self.index[493], 1], -1)
        self.assertGreater(upper[self.index[363], 1], 1)
        self.assertLess(arch[self.index[461], 0], -0.5)
        self.assertGreater(arch[self.index[7220], 0], 0.5)
        for name in ("rightCorner", "leftCorner"):
            for i in ANCHORS[name]:
                np.testing.assert_array_equal(arch[self.index[i]], 0)
        np.testing.assert_array_equal(height[:, (0, 2)], 0)
        np.testing.assert_array_equal(arch[:, (1, 2)], 0)

    def test_contacts_and_lining_move_as_a_unit(self):
        shared = {i for j in SOURCE["regions"]["mouth"] for i, _ in SOURCE["f"][j]}
        shared.update(i for row in SOURCE["rings"]["mouth"][:3] for i in row)
        cells = [self.index[i] for i in sorted(shared)]
        for name in ("upperRoll", "lowerRoll", "bowWidth"):
            np.testing.assert_array_equal(self.modes[cells, :, self.names.index(name)], 0)
        translation = self.modes[cells, :, self.names.index("mouthCentre")]
        self.assertGreater(translation[0, 0], 0)
        np.testing.assert_array_equal(translation[:, 1:], 0)
        np.testing.assert_array_equal(np.ptp(translation, axis=0), 0)

    def test_new_modes_preserve_speech_offsets_and_neck(self):
        columns = [self.names.index(name) for name in ("mouthCentre", "upperRoll", "lowerRoll", "bowWidth")]
        neutral = self.modes[:, :, columns]
        np.testing.assert_array_equal(neutral[self.seam], 0)
        for name, pose in self.poses.items():
            with self.subTest(name=name):
                posed = 100 * np.array([pose[i] for i in self.index])
                _, matrix = _basis(self.q, self.weights, self.seam, posed=posed)
                np.testing.assert_array_equal(neutral, matrix[:, :, columns])

    def test_projection_does_not_use_lip_contour_or_held_points(self):
        fixture = Path(__file__).resolve().parent / "portrait" / "fixtures" / "mara"
        _, _, annotation = source.load(fixture / "mara.png", fixture / "landmarks.json")
        changed = deepcopy(annotation)
        for name in ("upperLip", "lowerLip"):
            self.assertEqual(annotation["points"][name]["set"], "hold")
            changed["points"][name]["xy"] = [100, 100]
        for name in ("lips", "seam"):
            changed["contours"][name] = [[x + 80, y - 50] for x, y in annotation["contours"][name]]
        reference = fit(self.head, {}, SOURCE, annotation)
        candidate = fit(self.head, {}, SOURCE, changed)
        np.testing.assert_array_equal(reference[5], candidate[5])
        np.testing.assert_array_equal(list(reference[0].values()), list(candidate[0].values()))
        controls = dict(zip(reference[3], reference[5][7:]))
        self.assertGreater(controls["lowerRoll"], 0)
        self.assertGreater(controls["bowWidth"], 0)
        self.assertGreater(controls["mouthCentre"], 0)

    def test_unseen_peaks_do_not_create_a_height_observation(self):
        fixture = Path(__file__).resolve().parent / "portrait" / "fixtures" / "mara"
        _, _, ann = source.load(fixture / "mara.png", fixture / "landmarks.json")
        ann["points"]["leftPeak"]["visible"] = False
        ann["points"]["rightPeak"]["confidence"] = 0.0
        _, _, _, names, _, p2, *_ = fit(self.head, {}, SOURCE, ann)
        controls = dict(zip(names, p2[7:]))
        for key in ("upperRoll", "lowerRoll", "bowWidth"):
            self.assertAlmostEqual(controls[key], 0)

    def test_measured_lower_lip_takes_precedence_over_prior(self):
        fixture = Path(__file__).resolve().parent / "portrait" / "fixtures" / "mara"
        _, _, ann = source.load(fixture / "mara.png", fixture / "landmarks.json")
        # Synthetic observation, deliberately on the thin side.
        point = ann["points"]["lowerLip"]
        point.update(set="fit", confidence=1, visible=True)
        point["xy"][1] = ann["points"]["seam"]["xy"][1] + 28
        _, _, _, names, _, p2, *_ = fit(self.head, {}, SOURCE, ann)
        self.assertLess(dict(zip(names, p2[7:]))["lowerRoll"], 0)
