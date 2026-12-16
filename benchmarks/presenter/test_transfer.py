"""Tests with synthetic geometry and pigment. No portrait image or rendering required."""

import json
import unittest

import numpy as np

from portrait.texture import CODES, _front, _raster, transfer


def plane():
    # Screen x,y = 0..95 corresponds to atlas centres 0..95. Wind
    # anticlockwise on screen as in the portrait. The two UVs increase down.
    source = np.full((96, 96, 3), [194, 136, 103], np.uint8)
    xy = np.array([[0, 0], [0, 95], [95, 95], [95, 0]], dtype=float)
    depth = np.full(4, 0.72)
    uv = (xy + 0.5) / 96
    tris = np.array([[0, 1, 2], [0, 2, 3]])
    atlas = np.full((96, 96, 4), [165, 109, 80, 178], np.uint8)
    outline = [[5, 20], [24, 6], [65, 6], [90, 20], [88, 75], [60, 91], [35, 91], [7, 72]]

    def box(x, y, w, h):
        return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]

    features = dict(
        outline=outline,
        hairline=outline[:4],
        iris=[[28, 34], [66, 34]],
        brows=[box(17, 24, 23, 2), box(55, 24, 23, 2)],
        eyes=[box(17, 31, 22, 7), box(55, 31, 22, 7)],
        nose=[[48, 29], [47, 53]],
        nostrils=[box(40, 50, 3, 2), box(53, 50, 3, 2)],
        lips=box(31, 60, 33, 11),
        seam=[[31, 65], [64, 65]],
    )
    return source, xy, depth, uv, tris, atlas, features


class TextureTests(unittest.TestCase):
    def test_visibility_and_confidence(self):
        args = plane()
        source, _, _, _, _, base, _ = args
        source[50, 24] = [112, 60, 34]  # asymmetric mark
        source[46, 62] = [255, 255, 255]  # clipped glint
        source[62:65, 32:64] = [140, 65, 64]
        snapshot = [x.copy() for x in args[:-1]]
        col, cov, report = transfer(*args)
        self.assertEqual(cov.dtype, np.uint8)
        self.assertEqual(cov[50, 24], CODES["observed"])
        self.assertLess(int(col[50, 24, 0]), int(col[50, 71, 0]) - 29)
        self.assertLess(int(col[63, 43, 1]), int(col[43, 43, 1]) - 10)
        for x, y in ((1, 1), (37, 6), (26, 24), (66, 34), (41, 51), (53, 65), (62, 46)):
            self.assertEqual(cov[y, x], CODES["procedural"])
        mask = cov == CODES["procedural"]
        np.testing.assert_array_equal(col[mask], base[mask])
        np.testing.assert_array_equal(col[..., 3], base[..., 3])
        self.assertEqual(sum(report["counts"].values()), cov.size)
        self.assertEqual(report["counts"]["interpolated"], 0)
        self.assertEqual(report["counts"]["mirrored"], 0)
        self.assertGreater(report["counts"]["uncertain"], 0)
        json.dumps(report, allow_nan=False)
        for a, b in zip(args, snapshot):
            np.testing.assert_array_equal(a, b)
        trial, labels, second = transfer(*args)
        np.testing.assert_array_equal(col, trial)
        np.testing.assert_array_equal(cov, labels)
        self.assertEqual(report, second)

    def test_self_occlusion_and_backfaces(self):
        src, xy, z, uv, tris, base, labels = plane()
        pair = np.concatenate([base, base], axis=1)
        both = np.concatenate([uv, uv + [1, 0]], axis=0) / [2, 1]
        for far in (tris, tris[:, ::-1]):
            stacked = np.vstack((tris, far + 4))
            for distance in (0.011, 0.036):
                col, cov, _ = transfer(
                    src, np.vstack((xy, xy)), np.r_[z, z + distance], both, stacked, pair, labels
                )
                self.assertGreater(np.count_nonzero(cov[:, :96]), 1000)
                self.assertFalse(cov[:, 96:].any())
                np.testing.assert_array_equal(col[:, 96:], base)
        col, cov, _ = transfer(src, xy, z, uv, tris[:, ::-1], base, labels)
        self.assertFalse(cov.any())
        np.testing.assert_array_equal(col, base)

    def test_perspective_depth_and_top_left_convention(self):
        xy = np.array([[0, 0], [0, 4], [4, 0]], float)
        t = np.array([[0, 1, 2]])
        inv = _front(xy, np.array([0.5, 1, 2]), t, (5, 5))
        self.assertAlmostEqual(inv[1, 2], 0.25 / 0.5 + 0.25 / 1 + 0.5 / 2)
        self.assertEqual(inv[4, 4], 0)
        raster = list(_raster(xy, t, (5, 5)))
        x, y, index, w = raster[0]
        np.testing.assert_allclose(w @ xy, np.column_stack([x, y]), atol=1e-6)

    def test_broad_light_and_rejection(self):
        src, xy, z, uv, tris, base, labels = plane()
        # Linear-light exposure changes smoothly without altering pigment.
        scale = np.linspace(0.76, 1.12, len(src))[None, :, None]
        src = np.rint((src + 255 * 0.055) * scale ** (1 / 2.4) - 255 * 0.055).astype(np.uint8)
        col, cov, _ = transfer(src, xy, z, uv, tris, base[..., :3], labels)
        self.assertGreater(int(src[47, 69, 0]) - int(src[47, 20, 0]), 12)
        self.assertLess(abs(int(col[47, 69, 0]) - int(col[47, 20, 0])), 4)
        self.assertEqual(cov[47, 69], CODES["observed"])
        col, cov, _ = transfer(src, xy + 1000, z, uv, tris, base, labels)
        self.assertFalse(cov.any())
        np.testing.assert_array_equal(col, base)
        zero = np.zeros_like(src)
        col, cov, _ = transfer(zero, xy, z, uv, tris, base, labels)
        self.assertFalse(cov.any())
        np.testing.assert_array_equal(col, base)

    def test_masked_pixels_cannot_light_the_face(self):
        src, *rest = plane()
        original = transfer(src, *rest)
        # Even a white catchlight or black aperture inside a protected
        # material cannot bleed into the illumination or confidence fields.
        src[31:39, 17:40] = 235
        src[31:39, 55:78] = 0
        src[24:27, 17:41] = 248
        src[65, 31:65] = 0
        src[50:53, 40:44] = 244
        src[:5] = 238
        trial = transfer(src, *rest)
        np.testing.assert_array_equal(original[0], trial[0])
        np.testing.assert_array_equal(original[1], trial[1])
        self.assertEqual(original[2], trial[2])

    def test_degenerate_and_clipped(self):
        src, xy, z, uv, t, base, labels = plane()
        for positions, chart, image in (
            (np.zeros_like(xy), uv, src),
            (xy, uv * 0, src),
            (xy, uv, np.full_like(src, 255)),
        ):
            col, cov, report = transfer(image, positions, z, chart, t, base, labels)
            np.testing.assert_array_equal(col, base)
            self.assertFalse(cov.any())
            self.assertFalse(report["sourcePixelsPerTexelP05P50P95"])

    def test_bad_projection_rejected(self):
        for i, bad in (
            (1, np.full((4, 2), np.nan)),
            (2, np.zeros(4)),
            (3, np.full((4, 2), -1)),
            (4, np.array([[0, 2, -1]])),
            (5, np.zeros((96, 96, 2), np.uint8)),
        ):
            args = list(plane())
            args[i] = bad
            with self.assertRaises(ValueError):
                transfer(*args)


class DistortionTests(unittest.TestCase):
    def test_derivative_at_depth_change(self):
        from portrait.texture import _jacobian

        # Compare independent centred differences of the perspective
        # projection with the singular values at an interior texel.
        xy = np.array([[1, 2], [31, 52], [11, 36]], float)
        depth = np.array([0.72, 0.82, 0.78])
        uv = np.array([[0, 0], [1, 0], [0, 1]], float)
        mask = np.full((35, 23), CODES["observed"], np.uint8)
        rates = _jacobian(xy, depth, uv, np.array([[0, 1, 2]]), mask)

        def pixel(q):
            u, v = (q + 0.5) / [23, 35]
            w = np.array([1 - u - v, u, v]) * depth
            return (w @ xy) / w.sum()

        point = np.array([5, 11])
        delta = 1e-4
        jac = np.array(
            [(pixel(point + step) - pixel(point - step)) / (2 * delta) for step in delta * np.eye(2)]
        )
        np.testing.assert_allclose(rates[11, 5], np.linalg.svd(jac, compute_uv=False), rtol=1e-6)

    def test_uncovered_degenerate_and_stretched(self):
        from portrait.texture import distortion

        src, xy, z, uv, tris, base, labels = plane()
        _, mask, _ = transfer(src, xy, z, uv, tris, base, labels)
        before = mask.copy()
        normal = distortion(xy, z, uv, tris, mask)
        stretched = distortion(xy * [5, 1], z, uv, tris, mask)
        missing = distortion(xy, z, uv * 0, tris, mask)
        blank = distortion(xy, z, uv, tris, mask * 0)
        for name in ("observed", "uncertain"):
            self.assertEqual(normal[name]["anisotropy"], [1.0] * 5)
            self.assertFalse(normal[name]["review"])
            self.assertEqual(stretched[name]["anisotropy"], [5.0] * 5)
            self.assertTrue(stretched[name]["review"])
            self.assertEqual(stretched[name]["fractionAbove"], 1)
            self.assertEqual(missing[name]["invalid"], normal[name]["samples"])
            self.assertTrue(missing[name]["review"])
            self.assertEqual(blank[name]["samples"], 0)
            self.assertEqual(blank[name]["anisotropy"], [])
        np.testing.assert_array_equal(before, mask)
        json.dumps([normal, stretched, missing, blank], allow_nan=False)


class PigmentDetailTests(unittest.TestCase):
    def test_selective_absorption_and_procedural_holes(self):
        args = plane()
        src = args[0]
        # Warm pigment, deep mole, neutral shadow, cheek blush and wet lip.
        src[46:48, 24:26] = [166, 111, 73]
        src[49, 31] = [96, 46, 29]
        src[44:51, 65:72] = [173, 121, 91]
        src[42:51, 72:78] = [197, 126, 105]
        src[60:72, 31:65] = [169, 90, 81]
        src[67:71, 42] = [146, 72, 67]
        before, old_mask, old_report = transfer(*args)
        after, mask, report = transfer(*args, pigment_detail=True)
        np.testing.assert_array_equal(mask, old_mask)
        np.testing.assert_array_equal(before[mask == 0], after[mask == 0])
        np.testing.assert_array_equal(after[..., 3], before[..., 3])
        self.assertTrue(report.pop("pigmentDetail"))
        self.assertEqual(report, old_report)
        change = after.astype(int) - before
        self.assertLess(change[47, 25, 1], -2)
        self.assertGreater(change[47, 25, 1], -15)
        self.assertLess(abs(change[49, 31, 1]), 3)
        self.assertLess(abs(change[47, 68, 1]), 2)
        self.assertGreater(change[46, 75, 0] - change[46, 75, 1], 2)
        self.assertLess(change[68, 42, 1], change[68, 44, 1])

    def test_neutral_light_and_protected_pixels(self):
        src, *rest = plane()
        # In linear light this is a mild broad exposure gradient plus a
        # localized achromatic shadow. Neither can create a new freckle.
        y, x = np.indices(src.shape[:2], dtype=float)
        gain = 0.77 + 0.23 * x / 95 - 0.24 * np.exp(-((x - 26) ** 2 + (y - 48) ** 2) / 7)
        src = np.rint((src + 255 * 0.055) * gain[..., None] ** (1 / 2.4) - 255 * 0.055).astype(np.uint8)
        ordinary = transfer(src, *rest)[0]
        after, mask, meta = transfer(src, *rest, pigment_detail=True)
        difference = np.abs(after.astype(int) - ordinary)
        self.assertLessEqual(int(difference[42:52, 20:38].max()), 1)
        # Different material inputs cannot leak via the chroma or detail filters.
        src[31:39, 17:40] = 0
        src[31:39, 55:78] = [252, 204, 84]
        src[65, 31:65] = 0
        src[24:27, 17:41] = [151, 82, 41]
        trial, labels, report = transfer(src, *rest, pigment_detail=True)
        np.testing.assert_array_equal(trial, after)
        np.testing.assert_array_equal(mask, labels)
        self.assertEqual(meta, report)


    def test_clipped_highlight_and_grayscale_shadow_do_not_seed_marks(self):
        src, *rest = plane()
        # One warm mark and a clipped highlight. The latter cannot seed
        # a chromatic shift or change nearby pigment estimates.
        src[44:47, 21:25] = [147, 90, 64]
        src[47:49, 24:26] = [255, 255, 255]
        after, cov, report = transfer(src, *rest, pigment_detail=True)
        self.assertEqual(int(cov[47, 24]), CODES["procedural"])
        src[47:49, 24:26] = [255, 144, 61]
        trial, cov2, report2 = transfer(src, *rest, pigment_detail=True)
        np.testing.assert_array_equal(after, trial)
        np.testing.assert_array_equal(cov, cov2)
        self.assertEqual(report, report2)
        src[:] = 172
        src[47:49, 24:26] = 116
        plain, _, _ = transfer(src, *rest)
        detailed, _, _ = transfer(src, *rest, pigment_detail=True)
        np.testing.assert_array_equal(plain[40:52], detailed[40:52])

if __name__ == "__main__":
    unittest.main()
