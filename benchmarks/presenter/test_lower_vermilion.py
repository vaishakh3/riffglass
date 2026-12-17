"""Synthetic depth, colour and abstention cases for optional lower lip pigment."""

import unittest
from unittest.mock import patch

import numpy as np

import reconstruct
from portrait.fit import ORIGIN
from portrait.lower_vermilion import balance
from portrait.texture import _LINEAR, _luma


class LowerVermilionTests(unittest.TestCase):
    def setUp(self):
        # A chart at five pixels per mm with the initial boundary at y=120.
        self.mouth = np.arange(8 * 38).reshape(8, 38)
        self.ids = self.mouth.ravel()
        row, col = np.indices(self.mouth.shape).reshape(2, -1)
        mm = np.column_stack(((col - 7) * 4, 19 - 3 * row, row * 0)) + ORIGIN
        start = self.mouth[:-1, :-1].ravel()[:, None]
        self.tex = np.full((64, 304, 4), [157, 98, 72, 255], np.uint8)
        self.face = dict(
            positions=mm / 100, texture=self.tex,
            triangles=(start + [0, 1, 39, 0, 39, 38]).reshape(-1, 3),
            uv=(np.column_stack((col, row)) * 8 + 0.5) / [304, 64],
        )
        for key in ("positions", "triangles", "uv"):
            self.face[key].setflags(write=False)
        self.camera = dict(f=4000, R=np.eye(3), t=[0, 0, -800], principal=[120, 120])
        self.seam = dict(xy=[120, 75], visible=True, confidence=1, set="fit")
        self.rgb = np.full((220, 240, 3), [182, 130, 100], np.uint8)
        self.rgb[:129] = [170, 87, 92]

    def apply(self, rgb=None, **seam):
        return balance(
            self.face, self.ids, self.mouth, self.rgb if rgb is None else rgb,
            self.camera, self.seam | seam,
        )

    def test_dry_colour_is_bounded_and_contact_is_untouched(self):
        before = self.tex.copy()
        report = self.apply()
        self.assertAlmostEqual(report["edgeOffsetMm"], 1.7, delta=0.25)
        self.assertGreater(report["pigmentShiftMm"], 0)
        self.assertLessEqual(report["pigmentShiftMm"], 1.2)
        y, x = np.nonzero((before != self.tex).any(2))
        self.assertGreater(len(x), 0)
        self.assertEqual(len(x), report["changed"])
        self.assertTrue(((y > 4 * 8) & (y < 7 * 8) & (abs(x - 7 * 8) < 18)).all())
        self.assertTrue((self.tex[..., 3] == 255).all())
        self.assertLess(np.abs(_luma(_LINEAR[before]) - _luma(_LINEAR[self.tex])).max(), 0.003)
        self.assertGreater(self.tex[51, 56, 2], before[51, 56, 2])

    def test_abstain_on_ambiguous_evidence(self):
        before = self.tex.copy()
        shadow, unilateral, split, flat, high = (self.rgb.copy() for _ in range(5))
        shadow[125:137] = [43, 22, 11]
        unilateral[:, :120] = [182, 130, 100]
        split[129:137, :120] = [170, 87, 92]
        flat[:129] = [91, 65, 50]
        high[108:] = [182, 130, 100]
        for rgb in (shadow, unilateral, split, flat, high, self.rgb[:, :164]):
            self.assertIn("skipped", self.apply(rgb))
        for fields in (dict(set="hold"), dict(visible=False), dict(confidence=0.4), dict(xy=[120, 108])):
            self.assertIn("skipped", self.apply(**fields))
        np.testing.assert_array_equal(self.tex, before)

    def test_do_not_overcorrect_an_already_pink_rim(self):
        self.tex[:] = [155, 72, 102, 255]
        before = self.tex.copy()
        self.assertEqual(self.apply()["changed"], 0)
        np.testing.assert_array_equal(self.tex, before)

    def test_lower_pass_only_needs_one_fit_anchor_and_the_uv_atlas(self):
        before = self.tex.copy()
        appearance = reconstruct.Appearance.__new__(reconstruct.Appearance)
        appearance.rgb, appearance.cam = self.rgb, self.camera
        appearance.ann = dict(points={"seam": self.seam}, contours={})
        appearance.skin, appearance.iris = {}, {}
        appearance.regional, appearance.upper_lip = True, False
        for enabled in (False, True):
            appearance.lower_lip = enabled
            with (
                patch.object(reconstruct, "SOURCE", {"rings": {"mouth": self.mouth}}),
                patch.object(reconstruct, "transfer", return_value=(self.tex, None, {})),
                patch.object(reconstruct.surface, "finish", return_value=dict(method="initial")),
                patch.object(reconstruct.surface, "skin_ids", return_value=self.ids),
                patch.object(reconstruct, "distortion", return_value=None),
            ):
                appearance.paint(self.face)
            tissue = appearance.report["tissue"]
            if enabled:
                self.assertGreater(tissue["lowerVermilion"]["changed"], 0)
                self.assertEqual(tissue["method"], "initial+lower-vermilion/v1")
            else:
                self.assertEqual(tissue, dict(method="initial"))
                np.testing.assert_array_equal(self.tex, before)

    def test_cli_is_optional_and_requires_regional_pigment(self):
        for flags in ([], ["--lower-lip"], ["--upper-lip", "--lower-lip"]):
            with (
                patch("sys.argv", ["fit", "in.png", "marks.json", "out", *flags]),
                patch("builtins.print"),
                patch.object(reconstruct, "bake", return_value={}) as bake,
            ):
                reconstruct.main()
                self.assertEqual(bake.call_args.kwargs["lower_lip"], "--lower-lip" in flags)
                self.assertEqual(bake.call_args.kwargs["upper_lip"], "--upper-lip" in flags)
        with self.assertRaisesRegex(ValueError, "--lower-lip requires"):
            reconstruct.bake(None, None, None, stock_pigment=True, lower_lip=True)


if __name__ == "__main__":
    unittest.main()
