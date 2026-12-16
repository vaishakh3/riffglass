"""Geometry-only tests for portrait.clay. Every fixture is synthetic."""

import json
from pathlib import Path
import tempfile
import unittest

import numpy as np
from PIL import Image

from portrait import clay
from portrait.fit import ORIGIN, project


class ClayTests(unittest.TestCase):
    def setUp(self):
        self.camera = dict(f=100.0, principal=np.array([31.5, 31.5]), t=np.array([0, 0, -100]), R=np.eye(3))
        self.p = ORIGIN + np.array([[-20.0, -20, 0], [20, -20, 0], [0, 20, 0]])
        self.f = np.array([[0, 1, 2]])

    def test_fitted_projection_and_yaw(self):
        p = self.p.copy()
        p[:, 2] += [-5, 4, 12]
        _, _, xy, shape = clay._camera(p, self.camera, 0, 64)
        self.assertEqual(shape, (64, 64))
        np.testing.assert_allclose(xy, project(p, self.camera)[0], atol=1e-11)
        for sign in (-1, 1):
            _, r, _, _ = clay._camera(p, self.camera, 90 * sign, 64)
            np.testing.assert_allclose(r @ [0, 0, 1], [sign, 0, 0], atol=1e-10)

    def test_sample_count_preserves_aspect(self):
        cam = dict(self.camera, principal=np.array([31.5, 38.5]))
        for samples in (1, 2):
            result = clay.render(self.p, self.f, cam, width=53, samples=samples)
            self.assertEqual(result["image"].shape, (65, 53))

    def test_nearest_depth_and_order(self):
        q = np.concatenate([self.p, self.p + [0, 0, 10]])
        tri = np.concatenate([self.f, self.f + 3])
        a = clay.render(q, tri, self.camera, width=64)
        b = clay.render(q, tri[::-1], self.camera, width=64)
        self.assertEqual(a["mask"][31, 31], 255)
        self.assertEqual(a["depth"][31, 31], 90.0)
        self.assertTrue(np.any((a["mask"] > 0) & (a["mask"] < 255)))
        self.assertTrue((a["depth"][a["mask"] == 0] == 0).all())
        for key in ("mask", "depth", "image"):
            np.testing.assert_array_equal(a[key], b[key])

    def test_perspective_correct(self):
        p = self.p.copy()
        p[:, 2] += [-9, 11, 5]
        view = clay.render(p, self.f, self.camera, width=64, samples=1)
        ray = np.array([(32 - 31.5) / 100, -(31 - 31.5) / 100, -1])
        normal = np.cross(p[1] - p[0], p[2] - p[0])
        expected = (normal @ (p[0] - ORIGIN + self.camera["t"])) / (ray @ normal)
        self.assertAlmostEqual(float(view["depth"][31, 32]), expected, places=4)

    def test_split_copies_and_lighting(self):
        p = np.vstack((self.p, [self.p[0], self.p[2], self.p[0] + [0, 3, -12]]))
        f = np.array([[0, 1, 2], [3, 4, 5]])
        ids = np.array([4, 7, 1, 4, 1, 8])
        _, _, n, _ = clay._surface(p, f, ids)
        np.testing.assert_array_equal(n[[0, 2]], n[[3, 4]])
        opts = dict(ids=ids, width=64)
        a = clay.render(p, f, self.camera, light="left", **opts)
        b = clay.render(p, f, self.camera, light="right", **opts)
        for key in ("mask", "depth"):
            np.testing.assert_array_equal(a[key], b[key])
        self.assertGreater(np.max(np.abs(a["image"].astype(int) - b["image"])), 10)

    def test_comparison(self):
        with tempfile.TemporaryDirectory() as tmp:
            report = clay.compare(self.p, self.p + [0, 0, 4], self.f, self.camera, tmp, angles=[0], width=64)
            root = Path(tmp)
            self.assertEqual(report, json.loads((root / "summary.json").read_text()))
            row = report["views"]["front"]
            self.assertAlmostEqual(row["meanDepthShiftMm"], -4, places=4)
            self.assertLess(row["maskIoU"], 1)
            for name in ("overview.png", "relight.png", "before/front.png", "masks/fitted/front.png"):
                with Image.open(root / name) as im:
                    im.verify()

    def test_invalid(self):
        for p, f in ((self.p * np.nan, self.f), (self.p, self.f + 1), (self.p + [0, 0, 101], self.f)):
            with self.assertRaises(ValueError):
                clay.render(p, f, self.camera, width=64)
        with self.assertRaises(ValueError):
            clay.render(self.p, self.f, self.camera, ids=[1, 1, 2], width=64)
        with self.assertRaises(ValueError):
            clay.render(self.p, self.f, self.camera, light="ambient", width=64)


if __name__ == "__main__":
    unittest.main()
