"""Projection, visibility and temporal checks using only original numeric geometry."""

from dataclasses import replace
import json
import math
import tracemalloc
import unittest

import numpy as np

if __package__:
    from .fixture import fixture, scene, tiny_scene
    from .reference import Camera, project, render, triangle_transform
else:
    from fixture import fixture, scene, tiny_scene
    from reference import Camera, project, render, triangle_transform


def symmetric(abc):
    a, b, c = abc
    return np.array([[a, b], [b, c]])


class ProjectionTests(unittest.TestCase):
    def test_independent_tiny_case_with_depth_tie(self):
        case = fixture(0, tiny=True)
        p, = case["splats"]
        np.testing.assert_allclose(p["covariance"], [1, 0.25, 1])
        np.testing.assert_allclose(p["conic"], [16 / 15, -4 / 15, 16 / 15])
        np.testing.assert_allclose(p["slope"], [-0.1, 0.1])
        # Same depth as the opaque row at its centre. Only its right neighbour survives.
        q = np.array([[24, 16, 40], [np.inf, np.inf, 16], [40, 16, 24]]) / 15
        a = 0.6 * math.sqrt(112 / 135) * np.exp(-0.5 * q)
        np.testing.assert_allclose(case["pixels"], a[:, :, None] * np.array([1, 0.5, 0.25, 1]), atol=1e-15)
        self.assertEqual((case["stats"]["tested"], case["stats"]["occluded"]), (9, 2))

    def test_full_off_axis_covariance_against_finite_differences(self):
        camera, means, covariance, _, _ = scene(0)
        x = means[1]
        matrix = covariance[1]

        def lens(point):
            return np.array([camera.cx + camera.fx * point[0] / point[2],
                             camera.cy - camera.fy * point[1] / point[2]])

        # Perturb the actual 3-D axes, not X and Y of an already projected disc.
        steps = np.linalg.cholesky(matrix).T
        tangent = np.stack([(lens(x + 1e-5 * d) - lens(x - 1e-5 * d)) / 2e-5 for d in steps])
        expected = tangent.T @ tangent + np.eye(2) / 12
        p = project(camera, means[1:2], covariance[1:2])[0][0]
        np.testing.assert_allclose(p["center"], lens(x))
        np.testing.assert_allclose(symmetric(p["covariance"]), expected, rtol=1e-8)
        np.testing.assert_allclose(symmetric(p["conic"]) @ expected, np.eye(2), atol=1e-8)
        np.testing.assert_allclose(p["slope"], np.linalg.solve(expected, tangent.T @ steps[:, 2]), rtol=1e-8)
        orthographic = np.diag([camera.fx, -camera.fy]) / x[2]
        no_depth = orthographic @ matrix[:2, :2] @ orthographic.T + np.eye(2) / 12
        self.assertGreater(np.linalg.norm(expected - no_depth), 0.1)

    def test_support_bounds_offscreen_and_exact_radius(self):
        camera = Camera(9, 9, 2, 2, 4.5, 4.5)
        covariance = np.array([np.diag([11 / 12, 11 / 12, 1e-5])])
        p = project(camera, [[0, 0, 2]], covariance)[0][0]
        self.assertEqual(p["bounds"], [1, 1, 8, 8])
        image, _, _ = render(camera, [[0, 0, 2]], covariance, [[1, 1, 1, 1]])
        self.assertGreater(image[4, 1, 3], 0)
        self.assertGreater(image[7, 4, 3], 0)
        self.assertEqual(image[1, 1, 3], 0)  # Rectangle corner outside the ellipse.
        cropped, stats = project(camera, [[-5, 0, 2], [-12, 0, 2]], np.repeat(covariance, 2, axis=0))
        self.assertEqual(cropped[0]["bounds"], [0, 1, 3, 8])
        self.assertEqual(stats["outside"], 1)

    def test_box_variance_preserves_density_before_truncation(self):
        camera = Camera(5, 5, 2, 2, 2.5, 2.5)
        for scale in (0.001, 0.03, 0.5, 2):
            matrix = np.diag([scale**2, 4 * scale**2, 1e-5])
            p = project(camera, [[0, 0, 2]], [matrix])[0][0]
            screen = symmetric(p["covariance"])
            self.assertGreaterEqual(np.linalg.eigvalsh(screen)[0], 1 / 12)
            self.assertAlmostEqual(p["gain"] * math.sqrt(np.linalg.det(screen)), 2 * scale**2)
            self.assertLessEqual(p["gain"], 1)

    def test_clip_counters_and_depth_rejection(self):
        camera, points, covariance, rgba, _ = tiny_scene()
        camera = replace(camera, near=1.95, far=2.05)
        more = np.array([[0, 0, 1.94], [0, 0, 2.06], [0, 0, 0], [0, 0, -3]])
        image, splats, stats = render(camera, np.vstack([points, more]), np.repeat(covariance, 5, 0),
                                      np.repeat(rgba, 5, 0))
        self.assertEqual([s["id"] for s in splats], [0])
        self.assertEqual((stats["near"], stats["far"], stats["crossesNear"], stats["crossesFar"]), (3, 1, 1, 1))
        self.assertEqual((stats["clipped"], stats["blended"]), (6, 3))
        np.testing.assert_array_equal(image[..., 3] > 0, np.eye(3, dtype=bool))
        self.assertFalse(render(camera, points, covariance, rgba, np.full((3, 3), 1.99))[0].any())

    def test_stable_back_to_front_order_and_premultiplied_alpha(self):
        camera, _, covariance, _, _ = tiny_scene()
        means = [[0, 0, 2], [0, 0, 3], [0, 0, 2]]
        rgba = np.array([[0.9, 0.4, 0.2, 0.2], [0, 0, 1, 0.7], [0.3, 0.8, 0.25, 0.6]])
        image, splats, _ = render(camera, means, np.repeat(covariance, 3, 0), rgba)
        self.assertEqual([p["id"] for p in splats], [1, 0, 2])
        expected = np.zeros(4)
        for p in splats:
            color = rgba[p["id"]]
            alpha = p["gain"] * color[3]
            expected = (1 - alpha) * expected + alpha * np.r_[color[:3], 1]
        np.testing.assert_allclose(image[1, 1], expected, atol=1e-15)
        self.assertTrue((image[..., :3] <= image[..., 3:]).all())

    def test_triangle_motion_preserves_signed_offset_and_rotates_covariance(self):
        rest = [[0, 0, 0], [1, 0, 0], [0, 1, 0]]
        posed = [[1, 2, 4], [1, 4, 4], [1, 3, 7]]
        transform = triangle_transform(rest, posed)
        points, covariance = transform.apply([[0.2, 0.3, 0.1]], [np.diag([2, 3, 4])])
        np.testing.assert_allclose(points, [[1.1, 2.7, 4.9]])
        np.testing.assert_allclose(covariance[0], [[4, 0, 0], [0, 11, 9], [0, 9, 27]])
        positions, _ = transform.apply(rest, np.tile(np.eye(3), (3, 1, 1)))
        np.testing.assert_allclose(positions, posed)
        with self.assertRaisesRegex(ValueError, "Degenerate"):
            triangle_transform(rest, [[0, 0, 0], [1, 0, 0], [3, 0, 0]])

    def test_explicit_time_reverse_and_shuffled(self):
        frames = [0, 1, 12, 60, 119]
        baseline = {i: fixture(i) for i in frames}
        self.assertEqual([p["id"] for p in baseline[0]["splats"]], [1, 0, 2, 4, 3, 5])
        self.assertEqual(len({json.dumps(f["pixels"]) for f in baseline.values()}), len(frames))
        for i in [*reversed(frames), 12, 119, 1, 0]:
            current = fixture(i)
            self.assertEqual(current, baseline[i])
            stats = current["stats"]
            self.assertGreater(stats["occluded"], 0)
            self.assertEqual(stats["tested"], stats["blended"] + stats["clipped"] + stats["occluded"])

    def test_invalid_inputs_fail_before_blending(self):
        camera, means, cov, rgba, depth = tiny_scene()
        for bad in [np.eye(3) * np.nan, np.diag([1, 0, 1]), np.triu(cov[0]), np.diag([-1, -1, 1])]:
            with self.assertRaises(ValueError):
                project(camera, means, [bad])
        for bad in [depth[:, :1], np.zeros_like(depth), np.full_like(depth, np.nan)]:
            with self.assertRaisesRegex(ValueError, "mesh depth"):
                render(camera, means, cov, rgba, bad)
        with self.assertRaisesRegex(ValueError, "RGBA"):
            render(camera, means, cov, rgba * 2)
        with self.assertRaisesRegex(ValueError, "intrinsics"):
            replace(camera, fx=0)
        with self.assertRaises(ValueError):
            fixture(120)

    def test_peak_workspace_does_not_allocate_a_frame_per_point(self):
        # An N×H×W float64 depth or weight stack alone needs 8 MiB here.
        n, side = 64, 128
        camera = Camera(side, side, 100, 100, 64.5, 64.5)
        means = np.tile([0.0, 0, 2], (n, 1))
        cov = np.tile(np.eye(3) * 1e-4, (n, 1, 1))
        colors = np.ones((n, 4))
        if tracemalloc.is_tracing():
            self.skipTest("A separate allocation trace is already active")
        tracemalloc.start()
        try:
            image, splats, _ = render(camera, means, cov, colors)
            peak = tracemalloc.get_traced_memory()[1]
        finally:
            tracemalloc.stop()
        self.assertEqual(len(splats), n)
        self.assertLess(peak, image.nbytes + 2**20)


if __name__ == "__main__":
    unittest.main()
