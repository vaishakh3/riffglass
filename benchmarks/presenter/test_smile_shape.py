"""Check smile geometry without texture generation, rendering or a full build."""

import unittest

import numpy as np

from affect import split_smile
from cast import CAST
from head import SOURCE, expressions, neutral
from mandible import sculpt as jaw
from proportions import sculpt as balance
from smile_shape import sculpt
from structure import sculpt as structure


def _points(shape, order):
    return np.array([shape[i] for i in order])


def _cross(points, triangles):
    a, b, c = points[triangles].transpose(1, 0, 2)
    return np.cross(b - a, c - a)


class SmileShapeTests(unittest.TestCase):
    def test_unknown_performer(self):
        with self.assertRaises(ValueError):
            sculpt({}, {}, SOURCE, "unknown")

    def test_v24_heads(self):
        for name in CAST:
            with self.subTest(performer=name):
                self._check(name)

    def _check(self, name):
        head = neutral(actor=CAST[name], refine=True)
        for step in (structure, balance, jaw):
            head = step(head, SOURCE, name)
        poses = expressions(head)
        rest = _points(head, head)
        base = _points(poses["smile"], head)
        parts = split_smile(head, poses, SOURCE)
        tuned = sculpt(head, poses, SOURCE, name)
        new = _points(tuned["smile"], head)
        split = split_smile(head, tuned, SOURCE)

        self.assertEqual(list(tuned), list(poses))
        self.assertEqual(list(tuned["smile"]), list(head))
        np.testing.assert_array_equal(rest, _points(head, head))
        np.testing.assert_array_equal(base, _points(poses["smile"], head))
        for key in poses.keys() - {"smile"}:
            self.assertIs(tuned[key], poses[key])
        np.testing.assert_allclose(
            _points(split["smile"], head) + _points(split["cheek"], head) - rest,
            new, rtol=0, atol=1e-12,
        )

        # Eye sockets, lash anchors, lip centre, jaw hinge and neck stay
        # exactly where the original shape keys placed them, even in a blink.
        pinned = set(SOURCE["neck"]) | {521, 524, 558, 575, 592, 5096, 11711}
        for region in ("l-eye", "r-eye", "neck"):
            pinned.update(i for row in SOURCE["rings"].get(region, ()) for i in row)
            pinned.update(i for f in SOURCE["regions"][region] for i, _ in SOURCE["f"][f])
        for key in ("smile", "cheek"):
            np.testing.assert_array_equal(_points(parts[key], pinned), _points(split[key], pinned))

        # At a bilabial the mouth track is zero. Even a fully active
        # cheek must then leave every margin and the entire lining alone.
        rings = SOURCE["rings"]["mouth"]
        lips = {i for row in rings for i in row}
        lips.update(i for f in SOURCE["regions"]["mouth"] for i, _ in SOURCE["f"][f])
        np.testing.assert_array_equal(_points(split["cheek"], lips), _points(head, lips))
        np.testing.assert_array_equal(_points(split["smile"], lips), _points(tuned["smile"], lips))

        # Corner recess and counter-roll are relative to moving landmarks.
        tips = [rings[4][k] for k in (0, 14)]
        old, current = (100 * _points(p["smile"], tips) for p in (poses, tuned))
        shift = current - old
        self.assertTrue((shift[:, 2] < -1.8).all())
        self.assertTrue((abs(current[:, 0]) < abs(old[:, 0]) - 1).all())
        roll = [rings[5][k] for k in (34, 18)]
        forward = 100 * (_points(tuned["smile"], roll) - _points(poses["smile"], roll))
        self.assertTrue((forward[:, 2] - shift[:, 2] > 1.0).all())
        tilt = current[0, 1] - current[1, 1]
        self.assertTrue(0.8 < tilt < 2.0 if name == "ines" else 3.8 < tilt < 5.0)

        x, y, z = 100 * rest.T
        tissue = (abs(x) > 24) & (abs(x) < 42) & (z > 125)
        pad = tissue & (y > 691) & (y < 703)
        orbit = tissue & (y > 707) & (y < 716)
        delta = 100 * (new - base)
        self.assertLess(np.linalg.norm(delta, axis=1).max(), 3.6)
        self.assertGreater(delta[pad, 1].mean(), 1.0)
        self.assertGreater(delta[orbit, 2].mean(), 0.5)

        # Check the same diagonals as the native face, including hidden
        # folds. Some compressed cheek triangles expand during the release.
        index = {i: j for j, i in enumerate(head)}
        quads = np.array([[index[i] for i, _ in q] for q in SOURCE["f"]])
        tri = quads[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
        pairs = [(base, new)]
        for key in ("smile", "cheek"):
            pairs.append((_points(parts[key], head), _points(split[key], head)))
        # These exported v24 keys combine a large vowel or spread with
        # a smile. The isolated smile misses stresses inside the lining.
        keys = ("open", "wide", "round", "seal", "smile", "brow", "cheek")
        rows = {
            "mira": [(0.73290, 0.23448, 0, 0, 0.33344, 0.70325, 0.34260),
                     (0.20202, 0.69000, 0, 0, 0.40190, 0.37247, 0.40873)],
            "ines": [(0.22055, 0.59790, 0.00205, 0.1335, 0.32775, 0.63046, 0.38460),
                     (0.74573, 0.13357, 0.04996, 0.0004, 0.37881, 0.39194, 0.40548)],
        }
        for weights in rows[name]:
            def mixed(shapes):
                return rest + sum(
                    w * (_points(shapes[k], head) - rest) for k, w in zip(keys, weights)
                )

            pairs.append((mixed(parts), mixed(split)))
        for before, after in pairs:
            a, b = _cross(before, tri), _cross(after, tri)
            u, v = np.linalg.norm(a, axis=1), np.linalg.norm(b, axis=1)
            self.assertGreater(((a * b).sum(1) / (u * v)).min(), 0.78)
            self.assertGreater((v / u).min(), 0.50)
            self.assertLess((v / u).max(), 2.1)


if __name__ == "__main__":
    unittest.main()
