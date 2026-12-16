"""Check upper crown profiles, separation and preserved speech geometry."""

import unittest

import numpy as np

from cycles.clearance import MARGIN, PAD, boxes, check_pair, mesh, near
from oral import oral


def _head(width):
    centre = np.array([0.003, 6.67, 1.42])
    points = {i: centre for i in (521, 524, 436, 558, 575, 592)}
    points[7196] = centre + [width / 100, 0, 0]
    return points


def _depths(points):
    # Each crown is a ten-ring loft and two caps. In the incisal third,
    # measure how far each groove recedes from a chord on the labial face.
    rings = points[: 8 * 242].reshape(8, 242, 3)[:, :240].reshape(8, 10, 24, 3)
    a, b = rings[2:5, 4], rings[3:6, 4]
    tangent = b[:, 2] - a[:, 10]
    outward = np.cross(tangent, [0, 1, 0])
    outward /= np.linalg.norm(outward, axis=1, keepdims=True)
    delta = 0.5 * (a[:, 10] + b[:, 2] - a[:, 12] - b[:, 0])
    return np.sum(delta * outward, axis=1)


class IncisorContours(unittest.TestCase):
    def test_preserve_bite_and_speech(self):
        head = _head(44.87)
        poses = {"open": {i: p - [0, 0.12, 0] for i, p in head.items()}, "seal": head, "smile": head}
        base = oral(head, poses)
        trial = oral(head, poses, incisor_contours=True)
        for original, revised in zip(base, trial, strict=True):
            for field in ("triangles", "colors"):
                np.testing.assert_array_equal(original[field], revised[field])
            if original["name"] != "OralUpper":
                for field in ("positions", "normals"):
                    np.testing.assert_array_equal(original[field], revised[field])
            for field in ("poses", "poseNormals"):
                self.assertEqual(original.get(field, {}).keys(), revised.get(field, {}).keys())
                for key, data in original.get(field, {}).items():
                    np.testing.assert_array_equal(data, revised[field][key])

        # Only the three middle contact rings on four upper incisors may move.
        delta = 100 * np.linalg.norm(trial[0]["positions"] - base[0]["positions"], axis=1)
        allowed = np.zeros(len(delta), dtype=bool)
        for i in range(2, 6):
            allowed[242 * i + 3 * 24 : 242 * i + 6 * 24] = True
        self.assertFalse(delta[~allowed].any())
        self.assertLessEqual(delta.max(), 0.5)

    def test_shallower_grooves_and_separate_crowns(self):
        for width in (42.25, 44.87, 47.49):
            with self.subTest(width=width):
                head = _head(width)
                baseline = oral(head, {})[0]
                upper = oral(head, {}, incisor_contours=True)[0]
                points = 100 * upper["positions"]
                depth = _depths(points)
                self.assertTrue((depth > 0.15).all())
                self.assertTrue((depth < _depths(100 * baseline["positions"]) - 0.08).all())

                faces = upper["triangles"]
                a, b, c = points[faces].transpose(1, 0, 2)
                area = np.cross(b - a, c - a)
                normals = upper["normals"]
                np.testing.assert_allclose(np.linalg.norm(normals, axis=1), 1)
                self.assertTrue((np.sum(area[:, None] * normals[faces], axis=2) > 0).all())

                # Four affected crowns, with all three contacts tested as
                # closed triangle meshes at the SDK's clearance margin.
                static = np.ones((1, 1))
                crowns = [
                    mesh(points[:, None], faces[i * 480 : (i + 1) * 480]) for i in range(2, 6)
                ]
                for left, right in zip(crowns, crowns[1:]):
                    close = near(boxes(left, static), boxes(right, static), 0.5)
                    self.assertGreater(len(close), 0)
                    self.assertIsNone(check_pair(left, right, close, static, MARGIN + 2 * PAD))


if __name__ == "__main__":
    unittest.main()
