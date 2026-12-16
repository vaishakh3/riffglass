"""Portable portrait textures. No renderer or external images are needed."""

import unittest
from unittest.mock import patch

import numpy as np

from cast import INES
import complexion
from head import deform, neutral
from lid_rings import SEAMS
from portrait_map import _slopes, portrait_maps


class PortraitMapTests(unittest.TestCase):
    def test_normal_sign_scale_and_uv_shear(self):
        y, x = np.mgrid[:7, :11]
        u = 0.2 * x + 0.09 * y
        v = -0.26 * y
        flat = np.zeros_like(u)
        valid, red, green = _slopes(u, v, flat, 0.013 * u - 0.025 * v)
        np.testing.assert_allclose(valid, 1)
        np.testing.assert_allclose(red, -0.013, atol=1e-7)
        np.testing.assert_allclose(green, 0.025, atol=1e-7)
        valid, red, green = _slopes(u, flat, flat, flat)
        np.testing.assert_array_equal(valid, 0)
        self.assertTrue(np.all(np.isfinite(red + green)))

    def test_strips_seeds_and_protected_marks(self):
        # An oblique patch of cheek with a protected central mark.
        rows, cols = np.indices((60, 64), dtype=np.float32) - 30
        x, y = 0.32 + 0.004 * cols, 7.05 - 0.0042 * rows
        z = 1.27 - 0.23 * x
        zero = np.zeros_like(x)
        mark = (rows**2 + cols**2 < 64).astype(np.float32)
        corners = {seam[0][-1]: [side * 0.42, 7.28, 1.25] for seam, side in zip(SEAMS, (-1, 1))}
        swatches = [(171, 112, 82), (0, 134, 0), (128, 128, 255)]
        base = [np.full((*x.shape, 3), rgb, dtype=np.uint8) for rgb in swatches]

        def make(seed, strip):
            return portrait_maps(base, (x, y, z, zero, zero, mark), corners, seed, 0.223, strip=strip)

        first = make(324, 19)
        second = make(324, 64)
        different = make(1489, 64)
        for i, rgb in enumerate(swatches):
            np.testing.assert_array_equal(first[i], second[i])
            self.assertFalse(np.array_equal(first[i], different[i]))
            self.assertEqual(first[i].dtype, np.uint8)
            np.testing.assert_array_equal(base[i][0, 0], rgb)
        patch = first[0][56:64, 56:64]
        np.testing.assert_array_equal(patch, np.full_like(patch, swatches[0]))
        rgb, material, normal = first
        self.assertFalse(np.any(material[:, :, ::2]))
        self.assertTrue(np.all((material[:, :, 1] >= 73) & (material[:, :, 1] <= 181)))
        self.assertTrue(0.5 < np.std(rgb.astype(float) - swatches[0]) < 3.0)
        n = normal.astype(float) / 127.5 - 1
        np.testing.assert_allclose(np.linalg.norm(n, axis=2), 1, atol=0.007)
        tilt = np.degrees(np.arctan2(0.223 * np.linalg.norm(n[:, :, :2], axis=2), n[:, :, 2]))
        self.assertTrue(0.4 < np.sqrt(np.mean(tilt**2)) < 2.0)

    @patch.object(complexion, "SIZE", 80)
    def test_only_face_maps_change(self):
        head = neutral(actor=INES, refine=True)
        poses = {"open": deform(head, ("mouth-open", 0.6))}
        original = complexion.face(head, poses, actor=INES, tissue=True)
        enhanced = complexion.face(head, poses, actor=INES, tissue=True, portrait_map=True)
        self.assertEqual(len(original), len(enhanced))
        for a, b in zip(original, enhanced):
            self.assertEqual(a.keys(), b.keys())
            for key, before in a.items():
                if a["name"] == "Face" and key in ("texture", "surface", "normalMap"):
                    self.assertEqual(before.shape, (80, 80, 3))
                    self.assertEqual(b[key].shape, (160, 160, 3))
                elif isinstance(before, dict):
                    self.assertEqual(before.keys(), b[key].keys())
                    for pose in before:
                        np.testing.assert_array_equal(before[pose], b[key][pose])
                else:
                    np.testing.assert_array_equal(before, b[key])


if __name__ == "__main__":
    unittest.main()
