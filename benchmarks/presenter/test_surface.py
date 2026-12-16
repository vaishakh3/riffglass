"""Bounds and provenance of bind-space portrait relief and regional finish."""

import json
from pathlib import Path
import unittest
from unittest.mock import patch

import numpy as np

from cast import MIRA
from complexion import face
from head import SOURCE
from portrait import source, surface
from portrait.swatches import skin_swatch
from portrait.texture import CODES, transfer
from test_mandible import _heads
from test_transfer import plane


class Measurements(unittest.TestCase):
    def test_aperture_guard_excludes_whites_and_wet_seam(self):
        rgb, *rest = plane()
        previous = transfer(rgb, *rest, pigment_detail=True)
        target = transfer(rgb, *rest, pigment_detail=True, orbital=True)
        self.assertGreater(target[2]["counts"]["observed"], previous[2]["counts"]["observed"])
        rgb[31:39, 17:40] = 255
        rgb[31:39, 55:78] = [218, 237, 180]
        rgb[65, 31:65] = 0
        rgb[24:27, 17:41] = [122, 87, 63]
        image, coverage, report = transfer(rgb, *rest, pigment_detail=True, orbital=True)
        np.testing.assert_array_equal(image, target[0])
        np.testing.assert_array_equal(coverage, target[1])
        self.assertEqual(report, target[2])

    def test_swatch_bounds_and_rejection(self):
        rgb, *_, labels = plane()
        gains, notes = surface._dyes(rgb, labels, [182, 146, 81])
        np.testing.assert_array_equal(gains, 1)
        self.assertTrue(all("medianSrgb" not in m for m in notes.values()))
        rgb = np.repeat(np.repeat(rgb, 4, axis=0), 4, axis=1)
        for key, points in labels.items():
            labels[key] = (np.asarray(points) * 4).tolist()
        gains, notes = surface._dyes(rgb, labels, [128, 131, 101])
        self.assertTrue(all("medianSrgb" in value for value in notes.values()))
        self.assertTrue((gains >= 0.5).all() and (gains <= 1.95).all())
        alternative = rgb.copy()
        alternative[124:153, 68:157] = 20
        alternative[124:153, 220:309] = 230
        alternative[260, 124:257] = 0
        self.assertEqual(surface._dyes(alternative, labels, [128, 131, 101])[1], notes)
        np.testing.assert_array_equal(surface._dyes(rgb, labels, None)[0], 1)
        labels["seam"].reverse()
        self.assertNotIn("medianSrgb", surface._dyes(rgb, labels, [128, 131, 101])[1]["upper"])

    def test_balance_uses_bound_pigment_and_skips_unobserved_lips(self):
        x = np.zeros((16, 20))
        top = (np.arange(16)[:, None] < 8) * np.ones_like(x)
        lower = 1 - top
        x[:, :4] = -16
        x[:, -4:] = 16
        src = np.full((*x.shape, 3), [105, 58, 43], np.uint8)
        src[abs(x) > 14] = 255
        dst = np.array([109, 74, 61])
        notes = {"upper": {"medianSrgb": [110, 68, 54], "targetSrgb": dst.tolist()}, "lower": {}}
        gains = np.ones((4, 3), np.float32)
        surface._lip_balance(src, x, (top, lower), gains, notes)
        np.testing.assert_array_equal(notes["upper"]["baseSrgb"], [105, 58, 43])
        got = surface._encode(surface._LINEAR[src[5, 7]] * gains[0])
        np.testing.assert_allclose(got, dst, atol=2)
        np.testing.assert_array_equal(gains[1:], 1)
        again = np.ones_like(gains)
        surface._lip_balance(src, x + 45, (top, lower), again, notes)
        np.testing.assert_array_equal(again, 1)

    def test_roll_exposure_changes_linear_reflectance_and_respects_manual_swatches(self):
        rgb, *_, labels = plane()
        mask = {"upper": np.array([142.0, 89.0, 72.0]), "lower": np.array([178.0, 106.0, 85.0])}
        with patch.object(surface, "_samples", return_value=mask):
            anchor = [191, 145, 106]
            dark = surface._dyes(rgb, labels, anchor, exposure=-1)[1]
            normal = surface._dyes(rgb, labels, anchor)[1]
            manual = surface._dyes(rgb, labels, None)[1]
        for key in mask:
            a = surface._LINEAR[dark[key]["targetSrgb"]]
            b = np.interp(normal[key]["targetSrgb"], np.arange(256), surface._LINEAR)
            np.testing.assert_allclose(a, b / 2, atol=0.002)
            self.assertNotIn("targetSrgb", manual[key])

    def test_gradients_follow_only_resolved_surface(self):
        n = 96
        grey = np.full((n, n, 3), 145, np.uint8)
        valid = np.full((n, n), CODES["observed"], np.uint8)
        valid[:, :14] = CODES["uncertain"]
        valid[:, 78:] = CODES["procedural"]
        y, x = np.indices(valid.shape, dtype=np.float32)
        xyz = (x * 2, y * 2 - x, np.zeros_like(y))
        grey[:, :14] = 0
        grey[:, 78:] = 255
        for channel in surface._relief(grey, valid, xyz):
            np.testing.assert_allclose(channel, 0, atol=1.0e-6)
        grey[45:50, 45:48] = 133
        h, u, v = surface._relief(grey, valid, xyz)
        self.assertLess(h[47, 46], -0.001)
        self.assertLessEqual(np.abs(h).max(), 0.02001)
        for axis in (u, v):
            self.assertGreater(np.abs(axis).max(), 0.001)
            self.assertLessEqual(np.abs(axis).max(), 0.14001)
            np.testing.assert_array_equal(axis[valid != CODES["observed"]], 0)
        flat = surface._relief(grey, valid, [y * 0] * 3)
        np.testing.assert_array_equal(flat[1:], 0)
        for channel in surface._relief(grey, valid * 0, xyz):
            np.testing.assert_array_equal(channel, 0)


class BindSurface(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        _, head = _heads("mira", MIRA)
        with patch("complexion.paint", return_value=(None, None, None)):
            cls.part = face(head, {})[0]
        cls.ids = surface.skin_ids()
        np.testing.assert_allclose(cls.part["positions"], [head[i] for i in cls.ids])
        folder = Path(__file__).resolve().parent / "portrait/fixtures/mara"
        cls.rgb, _, cls.ann = source.load(folder / "mara.png", folder / "landmarks.json")

    def test_same_across_uv_splits_and_away_from_oral_cavity(self):
        m = surface._regions(self.ids, self.part["positions"] * 100)
        self.assertTrue(np.isfinite(m).all())
        self.assertTrue(((0 <= m) & (m <= 1)).all())
        rings = SOURCE["rings"]
        np.testing.assert_array_equal(m[np.isin(self.ids, rings["mouth"][:2])], 0)
        self.assertTrue(np.all(m[self.ids == rings["mouth"][5][7], 1] > 0.9))
        self.assertTrue(np.all(m[self.ids == rings["mouth"][5][26], 0] > 0.9))
        for side, tag in enumerate(("r-eye", "l-eye")):
            indices = np.isin(self.ids, rings[tag][5:])
            self.assertGreater(m[indices, 2 + side].max(), 0.8)
            np.testing.assert_array_equal(m[indices, 3 - side], 0)
        unique, first, inv = np.unique(self.ids, return_index=True, return_inverse=True)
        self.assertLess(len(unique), len(self.ids))
        np.testing.assert_array_equal(m, m[first[inv]])

    def test_repeatable_atlas_does_not_mutate_geometry_or_provenance(self):
        rgb, labels = self.rgb, self.ann["contours"]
        _, tone = skin_swatch(rgb, self.ann)
        n = 512
        coverage = np.zeros((n, n), np.uint8)
        coverage[110:405, 140:370] = 255
        copy = coverage.copy()
        pigment = np.full((n, n, 3), [174, 116, 80], np.uint8)
        pigment[125:391:7, 150:347:6] -= 10
        points = self.part["positions"].copy()

        def bake():
            data = dict(
                self.part,
                texture=pigment.copy(),
                surface=np.full_like(pigment, [0, 123, 0]),
                normalMap=np.full_like(pigment, [128, 128, 255]),
            )
            report = surface.finish(data, coverage, rgb, labels, tone["medianSrgb"])
            return data, json.dumps(report, allow_nan=False)

        a, report = bake()
        b, second = bake()
        self.assertEqual(report, second)
        self.assertGreater(json.loads(report)["normalTexels"], 0)
        for name in ("texture", "surface", "normalMap"):
            np.testing.assert_array_equal(a[name], b[name])
        np.testing.assert_array_equal(
            a["normalMap"][coverage == 0],
            np.broadcast_to([128, 128, 255], a["normalMap"][coverage == 0].shape),
        )
        self.assertTrue((a["texture"] != pigment).any())
        self.assertTrue((a["surface"][:, :, 1] > 123).any())
        np.testing.assert_array_equal(a["surface"][:, :, [0, 2]], 0)
        np.testing.assert_array_equal(coverage, copy)
        np.testing.assert_array_equal(self.part["positions"], points)
