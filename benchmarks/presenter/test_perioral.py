"""Run from the presenter directory. The reduced atlas keeps this test inexpensive."""

import unittest
from unittest.mock import patch

import numpy as np

from cast import CAST
import complexion
from head import deform, neutral
from perioral import vermilion


class LipTests(unittest.TestCase):
    def test_corners_and_lining_share_depth(self):
        # Three samples at the same position. Only ring membership changes.
        row = list(range(38))
        head = {0: [-0.22, 6.66, 1.33], 14: [0.22, 6.66, 1.33], 7: [0, 6.67, 1.44], 26: [0, 6.69, 1.44]}
        color = np.tile([173.0, 111.0, 84.0], (3, 1))
        pigments = color.copy()
        mask = np.array([0.0, 1.0, 1.0])
        wet = vermilion(
            color,
            np.full(3, 0.219),
            np.full(3, 6.66),
            mask,
            0.8 * mask,
            np.array([0, 3, 7]),
            head,
            [row] * 8,
        )
        self.assertTrue(np.array_equal(color[0], pigments[0]))
        self.assertEqual(wet[0], 0)
        self.assertGreater(color[1, 1], color[2, 1])
        self.assertLess(wet[1], wet[2])

    @patch.object(complexion, "SIZE", 80)
    def test_material_only(self):
        for name, actor in CAST.items():
            with self.subTest(name=name):
                head = neutral(actor=actor)
                poses = {"open": deform(head, ("mouth-open", 0.51))}
                plain = complexion.face(head, poses, actor=actor)
                changed = complexion.face(head, poses, actor=actor, tissue=True)
                self.assertEqual(len(plain), len(changed))
                for a, b in zip(plain, changed):
                    self.assertEqual(a.keys(), b.keys())
                    for key in a:
                        if a["name"] == "Face" and key in ("texture", "surface"):
                            self.assertFalse(np.array_equal(a[key], b[key]))
                        elif isinstance(a[key], dict):
                            self.assertEqual(a[key].keys(), b[key].keys())
                            for pose in a[key]:
                                self.assertTrue(np.array_equal(a[key][pose], b[key][pose]), key)
                        else:
                            self.assertTrue(np.array_equal(a[key], b[key]), key)
                del head, poses, plain, changed


if __name__ == "__main__":
    unittest.main()
