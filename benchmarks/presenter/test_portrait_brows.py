"""Exercise the calibrated brow groom on synthetic dark arcs and a native head."""

import unittest

import numpy as np

import brows as native
from head import deform, neutral
from portrait_brows import _bind, _project, brows


def _fixture():
    head = neutral()
    lifted = deform(head, ("eyebrows-left-up", 0.86), ("eyebrows-right-up", 0.75))
    cam = dict(f=1800, R=np.eye(3), t=np.array([0, 0, -700]), principal=np.array([160, 96]))
    y, x = np.mgrid[:130, :321]
    image = np.full((130, 321, 3), [175, 133, 106], np.uint8)
    outlines = []
    for side, height in ((-1, 58), (1, 50)):

        def arc(d):
            return height - 10 * np.sin(d * np.pi / 100) + 0.015 * d

        t = np.arange(0, 101, 10)
        points = np.column_stack((160 + side * (27 + t), arc(t)))
        outlines.append(np.vstack((points - [0, 9], points[::-1] + [0, 9])).tolist())
        u = side * (x - 160) - 27
        mask = (0 <= u) & (u < 100) & (abs(y - arc(u)) < 8)
        marks = 1 + 0.15 * np.cos(u + 0.9 * y)
        color = [71, 37, 24] if side < 0 else [43, 29, 19]
        image[mask] = marks[mask, None] * color
    return head, lifted, cam, {"contours": {"brows": outlines}}, image


def _paths(vertices):
    p = vertices.reshape(2, native.COUNT, 21, 3)
    rings = p[:, :, :20].reshape(2, native.COUNT, 5, 4, 3).mean(axis=3)
    return np.concatenate([rings, p[:, :, -1:]], axis=2)


class PortraitBrowsTest(unittest.TestCase):
    def test_guide_transport(self):
        head, raised, cam, annotation, image = _fixture()
        args = head, raised, cam, annotation, image
        (part,) = brows(*args)
        (again,) = brows(*args)
        self.assertEqual(part["name"], "Brows")
        np.testing.assert_array_equal(part["triangles"], native.topology())
        for key in ("positions", "normals", "colors"):
            np.testing.assert_array_equal(part[key], again[key])
        np.testing.assert_array_equal(part["poses"]["brow"], again["poses"]["brow"])
        for normals in (part["normals"], part["poseNormals"]["brow"]):
            np.testing.assert_allclose(np.linalg.norm(normals, axis=1), 1, atol=1e-7)
        p = _paths(part["positions"])
        q = _paths(part["poses"]["brow"])
        for paths in (p, q):
            self.assertLess(paths[0, ..., 0].max(), -0.04)
            self.assertGreater(paths[1, ..., 0].min(), 0.04)
            self.assertTrue((np.linalg.norm(np.diff(paths, axis=2), axis=3) > 0.001).all())
        self.assertGreater(np.median((q - p)[:, :, 0, 1]), 0.01)
        # The screen-right arch sits eight pixels higher and has darker pigment.
        projected, _ = _project(p, cam)
        level = projected[..., 1].mean(axis=(1, 2))
        self.assertAlmostEqual(level[0] - level[1], 8, delta=1)
        colors = part["colors"].reshape(2, native.COUNT, 21, 3)
        red = colors[:, :, 12, 0].astype(float).mean(axis=1)
        self.assertGreater(red[0] - red[1], 16)

    def test_perspective(self):
        # The same pixel ray hits two sloping quads at different depths.
        q = np.array([[-1, -1, 0], [1, -1, 0.6], [1, 1, 0.5], [-1, 1, 0.3]])
        points = np.vstack((q, q + [0, 0, 0.25])) + [0, 7.27, 1.3]
        cam = dict(R=np.eye(3), f=790, t=[3, 8, -710], principal=[162, 120])
        expected = np.array([[0.43, 0.35, 0.22]]) @ points[[4, 5, 6]]
        pixels, _ = _project(expected, cam)
        indices, weights = _bind(points, np.arange(8).reshape(2, 4), cam, pixels)
        result = np.einsum("ij,ijk->ik", weights, points[indices])
        np.testing.assert_allclose(result, expected, rtol=0, atol=1e-12)

    def test_bad_trace(self):
        head, lifted, cam, annotation, image = _fixture()
        with self.assertRaisesRegex(ValueError, "No dark hairs"):
            brows(head, lifted, cam, annotation, np.zeros_like(image))
        annotation["contours"]["brows"].reverse()
        with self.assertRaisesRegex(ValueError, "midline"):
            brows(head, lifted, cam, annotation, image)


if __name__ == "__main__":
    unittest.main()
