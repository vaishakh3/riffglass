"""Numerical skin tests run without a portrait, Blender or a browser."""

import io
from pathlib import Path
import tempfile
import unittest

import numpy as np
from PIL import Image

from . import mara, reference


class SkinTests(unittest.TestCase):
    def test_source_lens(self):
        lens = dict(f=1367.0, principal=[412.5, 499], R=np.eye(3), t=np.array([2.5, -3, -700]))
        info = dict(source=dict(width=815, height=1001), sourceCamera=lens)
        cam = mara.camera(info, 121)
        xyz = np.array([[20.0, 620.0, 130.0], [-30.0, 721.0, 170.0]])
        xy, depth = mara.fit.project(xyz, lens)
        view = mara.view(xyz / 1000, lens)
        np.testing.assert_allclose(mara.screen(cam, view), (xy + .5) * [cam.width / 815, 121 / 1001])
        np.testing.assert_allclose(view[:, 2], depth)
        with self.assertRaises(ValueError):
            mara.camera(info, 512)

    def test_perspective_and_depth(self):
        cam = reference.Camera(5, 5, 500, 500, 1.5, 2.5)
        # Same projected triangle at two depths. Its centre has affine weights 1/4, 1/4, 1/2.
        front = np.array([[-.004, .004, 1], [.008, .008, 2], [0, -.004, 1]])
        xyz = np.vstack((2 * front, front))
        tri = np.arange(6).reshape(2, 3)
        pixel, ids, bary = mara.hits(cam, xyz, tri)
        k = np.flatnonzero(pixel == 11)[0]
        self.assertEqual(ids[k], 1)
        np.testing.assert_allclose(bary[k], [2 / 7, 1 / 7, 4 / 7])
        np.testing.assert_allclose(mara.screen(cam, np.array([bary[k] @ front])), [[1.5, 2.5]])
        self.assertAlmostEqual(mara.receiver(cam, xyz, tri)[2, 1], 1 / .875 + .001, places=6)
        self.assertEqual(mara.receiver(cam, xyz, tri)[4, 0], cam.near)

    def test_observed_and_transport(self):
        cam = reference.Camera(9, 9, 500, 500, 4.5, 4.5)
        rest = np.array([[-.008, .008, 1], [.008, .008, 1], [0, -.008, 1.002]])
        tri = np.array([[0, 1, 2]])
        uv = np.array([[0, 0], [1, 0], [.5, .9]]) * .98
        mask = np.full((8, 8), 128)
        albedo = np.full((8, 8, 3), [12, 24, 48], dtype=np.uint8)
        with self.assertRaisesRegex(ValueError, "No observed"):
            mara.anchor(cam, rest, tri, uv, mask, albedo)
        mask[:, :4] = 255
        binding, error = mara.anchor(cam, rest, tri, uv, mask, albedo)
        self.assertLess(error, 1e-8)
        self.assertTrue((binding.texels[:, 0] < 4).all())
        np.testing.assert_array_equal(binding.rgba[0, :3], mara.texture._LINEAR[[12, 24, 48]])
        digest = binding.digest()
        posed = rest + [[.001, 0, -.001], [.002, .001, 0], [0, .001, -.001]]
        oracle = reference.triangle_transform(rest, posed)
        means, cov = oracle.apply(*binding.pose(rest, tri))
        got, matrix = binding.pose(posed, tri)
        np.testing.assert_allclose(got, means, atol=1e-13)
        np.testing.assert_allclose(matrix, cov, atol=1e-16)
        self.assertEqual(digest, binding.digest())

    def test_layer_order_depth_and_tails(self):
        cam = reference.Camera(9, 9, 24, 25, 4, 5)
        means = np.array([[0., 0., 1], [0., 0., 1], [.01, .02, .97], [-.01, .01, 1.01]])
        m = np.array([[.05, 0, 0], [.03, .08, 0], [.02, .05, .015]])
        cov = np.tile(m @ m.T, (len(means), 1, 1))
        rgba = np.array([[1, 0, 0, .5], [0, 1, 0, .2], [0, 0, 1, .9], [1, 1, 0, .1]])
        depth = np.full((9, 9), 1.01)
        depth[:2] = cam.near
        for z in (depth, np.full_like(depth, cam.near)):
            expect, records, stats = reference.render(cam, means, cov, rgba, z)
            actual, projected, counts = mara.composite(cam, means, cov, rgba, z)
            np.testing.assert_allclose(actual, expect, atol=1e-15)
            self.assertEqual(projected, records)
            self.assertEqual(stats, {key: counts[key] for key in stats})
            self.assertEqual(counts["offSurface"] + counts["behindSkin"], stats["occluded"])

    def test_atlas_digest(self):
        with tempfile.TemporaryDirectory() as root:
            buffer = io.BytesIO()
            Image.new("L", (2, 2), 255).save(buffer, "PNG")
            path = Path(root) / "coverage.png"
            path.write_bytes(buffer.getvalue())
            info = dict(assets=dict(coverage=mara.sha256(path.read_bytes()).hexdigest()), textureSize=2)
            self.assertTrue((mara.atlas(path.parent, info, "coverage") == 255).all())
            path.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "Changed coverage"):
                mara.atlas(path.parent, info, "coverage")
