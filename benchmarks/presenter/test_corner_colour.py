"""Coverage and bounds for swatches on the dry outer mouth and upper lids."""

import unittest

import numpy as np

from cast import MIRA
from head import SOURCE
from portrait import surface
from test_mandible import _heads
from test_transfer import plane


class Colour(unittest.TestCase):
    def test_guards_exclude_apertures_and_lip_interior(self):
        rgb, *_, contours = plane()
        contours = {name: (np.asarray(points) * 6).tolist() for name, points in contours.items()}
        rgb = np.full((576, 576, 3), [154, 95, 72], np.uint8)
        anchor = [191, 145, 106]
        keys = ("arch0", "arch1", "corner0", "corner1")
        _, baseline = surface._dyes(rgb, contours, anchor)
        # Bright wet eye and mouth tissue, brow strokes and an ink-dark seam.
        rgb[186:229, 102:235] = 210
        rgb[186:229, 330:463] = 55
        rgb[144:157, 102:241] = 25
        rgb[360:427, 186:385] = [89, 36, 42]
        rgb[390, 186:385] = 0
        _, changed = surface._dyes(rgb, contours, anchor)
        _, manual = surface._dyes(rgb, contours, None)
        for key in keys:
            self.assertEqual(changed[key], baseline[key])
            self.assertNotIn(key, manual)
        rgb[:] = 255
        _, blown = surface._dyes(rgb, contours, anchor)
        for key in keys:
            self.assertNotIn(key, blown)

    def test_local_to_fitted_commissure_preserves_seam(self):
        ids = surface.skin_ids()
        _, head = _heads("mira", MIRA)
        points = np.array([head[i] for i in ids]) * 100
        mask = surface._corners(ids, points)
        rings = SOURCE["rings"]["mouth"]
        self.assertTrue(np.all((0 <= mask) & (mask <= 1)))
        np.testing.assert_array_equal(mask[np.isin(ids, rings[:2])], 0)
        np.testing.assert_array_equal(mask[abs(points[:, 0]) < 8], 0)
        for side, index in enumerate((37, 15)):
            np.testing.assert_array_equal(mask[ids == rings[5][index], side], 1)
        np.testing.assert_array_equal(mask[:, 0] * mask[:, 1], 0)
        _, first, inv = np.unique(ids, return_index=True, return_inverse=True)
        np.testing.assert_array_equal(mask, mask[first[inv]])
        np.testing.assert_allclose(mask, surface._corners(ids, points + [2.3, -1, 4.5]), atol=1e-5)

    def test_side_and_missing_measurements(self):
        keys = ("arch0", "arch1", "corner0", "corner1")
        fields = np.eye(4, dtype=np.float32)
        x = np.array([-1, 1, -1, 1])
        for i, key in enumerate(keys):
            colour = np.ones((4, 3), dtype=np.float32)
            notes = {key: dict(gain=[0.6, 0.9, 1.0])}
            surface._shade(colour, notes, x, fields[0] + fields[1], fields[2], fields[3])
            np.testing.assert_allclose(colour[i], [0.6, 0.9, 1.0])
            np.testing.assert_array_equal(np.delete(colour, i, 0), 1)

    def test_lid_balance_avoids_margin_and_uses_linear_exposure(self):
        field = np.r_[np.ones(20), np.zeros(20)]
        rim = np.zeros(40)
        rim[0] = 1

        def balance(exposure, shape):
            patch = {"medianSrgb": [152, 108, 96]}
            colour = np.tile([0.17, 0.078, 0.055], (40, 1))
            unedited = colour.copy()
            notes = {"lid0": patch, "lid1": {}}
            surface._lid_balance(colour, (shape, 1 - shape), rim, notes, exposure)
            np.testing.assert_array_equal(colour[0], unedited[0])
            np.testing.assert_array_equal(colour[20:], unedited[20:])
            self.assertFalse(notes["lid1"])
            return patch, colour

        original, a = balance(0, field)
        darker, b = balance(-1, field)
        np.testing.assert_allclose(
            np.array(original["targetLinear"]) / 2, darker["targetLinear"], atol=1e-6
        )
        self.assertTrue((b[1] < a[1]).all())
        np.testing.assert_allclose(darker["balance"], 0.74)
        self.assertNotIn("balance", balance(0, np.zeros(40))[0])

    def test_corner_strength_is_bounded_and_local_to_one_swatch(self):
        rgb, *_, contours = plane()
        contours = {name: (np.asarray(points) * 6).tolist() for name, points in contours.items()}
        rgb = np.full((576, 576, 3), 210, np.uint8)
        rgb[361:420, 147:186] = 31
        _, notes = surface._dyes(rgb, contours, [154, 99, 68])
        np.testing.assert_allclose(notes["corner0"]["gain"], 0.48)
        np.testing.assert_allclose(notes["corner1"]["gain"], 1.0)
