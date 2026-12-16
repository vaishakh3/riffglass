"""Synthetic elliptical scalp, independent of Blender or a source portrait."""

from io import BytesIO
from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cycles_hair import _in_skin, _unit
from parting import _ORIGIN, _RADIUS, _radial
from portrait_hair import _crown, _families, _tangents


def _surface(theta, angle):
    x, z = np.broadcast_arrays(np.sin(theta) * np.cos(angle), np.sin(angle))
    y = -np.cos(theta) * np.cos(angle)
    return _ORIGIN + _RADIUS * np.stack((x, y, z), axis=-1)


def _scalp():
    q = _surface(np.linspace(-1.6, 1.6, 95)[:, None], np.linspace(0.21, 0.94, 31)[None])
    a, b = q[:-1, :-1], q[1:, :-1]
    c, d = q[1:, 1:], q[:-1, 1:]
    return np.stack(([a, b, c], [a, c, d]), axis=0).transpose(0, 2, 3, 1, 4).reshape(-1, 3, 3)


def _guides(style):
    data = BytesIO()
    grids, xyz = [], []
    for side in (-1, 1):
        for start, end, n in ((0, 0.91, 28), (0.91, 1.9, 25), (1.9, np.pi, 17)):
            grids.append([0, n, 30])
            theta = side * np.linspace(start, end, n)[:, None]
            v = np.arange(30)[None] / 29
            p = _surface(theta, 0.52 + 0.032 * np.sin(4 * theta) + 1.23 * v)
            p += _radial(p) * (0.008 * (1 - np.exp(-12 * v)) - 0.00025)[..., None]
            xyz.append(p.reshape(-1, 3))
    np.savez(data, closedBrush=True, grids=grids, xyz=np.vstack(xyz), groom=style)
    data.seek(0)
    return data


class HairlineTests(unittest.TestCase):
    def test_clusters(self):
        skin = _scalp()
        for style in ("loose-knot", "ponytail", "textured"):
            with self.subTest(style=style):
                p, r, pigment = first = _families(_guides(style), skin, 0.31)
                for a, b in zip(first, _families(_guides(style), skin, 0.31)):
                    np.testing.assert_array_equal(a, b)
                    self.assertTrue(np.isfinite(a).all())
                self.assertGreater(len(p), 250)
                self.assertEqual(p.shape, (*r.shape, 3))
                self.assertEqual(pigment.shape, (len(p),))
                self.assertGreater(pigment.std(), 0.01)
                self.assertTrue(((pigment > 0) & (pigment < 1)).all())
                self.assertTrue(((r > 0) & (r < 45e-6)).all())
                self.assertTrue((r[:, -1] < 0.05 * r.max(axis=1)).all())
                for j in (0, 1):
                    q = p[:, j].astype(float)
                    d = _in_skin(q, _radial(q), skin)
                    if j == 0:
                        self.assertTrue(((d >= 0.00017) & (d <= 0.00039)).all())
                    else:
                        self.assertTrue((d < -0.00004).all())
                dirs = _unit(np.diff(p, axis=1))
                self.assertGreater((dirs[:, :-1] * dirs[:, 1:]).sum(2).min(), 0.35)

    def test_invalid_guide(self):
        with self.assertRaisesRegex(ValueError, "traced"):
            _families(_guides("bob"), _scalp(), 0.1)
        with self.assertRaisesRegex(ValueError, "density"):
            _families(_guides("ponytail"), _scalp(), 0)
        with self.assertRaisesRegex(ValueError, "follicles"):
            _families(_guides("loose-knot"), _scalp() + 1, 0.2)

    def test_settle_crown(self):
        # A horizontal fence at the top of the scalp and one angled rim.
        skin = np.array([
            [[-0.07, -0.05, 0.835], [0, -0.06, 0.835], [0.07, -0.05, 0.835]],
            [[0.07, -0.05, 0.835], [0.07, -0.04, 0.81], [0, -0.06, 0.835]],
        ])
        lane = np.linspace(-0.024, 0.024, 15)
        paths = np.zeros((4, len(lane), 3))
        paths[:, :, 0] = lane
        paths[:, :, 1] = np.array([-0.05, -0.12, -0.05, 0.03])[:, None]
        paths[:, :, 2] = np.array([0.851, 0.85, 0.837, 0.851])[:, None]
        p = paths.reshape(-1, 3).astype("f")
        q = p.copy()
        sizes = np.full(4, 15)
        _crown(q, sizes, skin)
        a = q.reshape(paths.shape)
        b = p.reshape(paths.shape)
        np.testing.assert_array_equal(a[1:], b[1:])
        np.testing.assert_array_equal(a[:, (0, 1, -1)], b[:, (0, 1, -1)])
        np.testing.assert_array_equal(a[:, :, 1], b[:, :, 1])
        self.assertLess(a[0, 7, 2], b[0, 7, 2] - 0.001)
        self.assertGreater(a[0, 7, 2], 0.839)
        # Pin only the softened patch and allow its distant lengths to bend.
        fringe = np.zeros(len(p), dtype=bool)
        fringe[2] = True
        fixed = p.copy()
        _crown(fixed, sizes, skin, fringe=fringe)
        np.testing.assert_array_equal(fixed[:3], p[:3])
        self.assertLess(fixed[8, 2], p[8, 2] - 0.001)
        # Reordering splines does not change the chosen finish or join ends.
        r = b[::-1].copy().reshape(-1, 3)
        _crown(r, sizes, skin)
        np.testing.assert_array_equal(a[::-1], r.reshape(a.shape))

    def test_pinna_exclusion(self):
        # Either ear can protrude farther than the temples. Include even a
        # single outlying corner when establishing the support planes.
        skin = np.array([[[0.081, -0.04, 0.77], [0.06, -0.04, 0.77], [0.06, -0.03, 0.77]]])
        paths = np.zeros((3, 14, 3))
        paths[:, :, 1] = np.linspace(-0.08, -0.02, 14)
        paths[:, :, 0] = np.array([0.083, 0.095, 0.095])[:, None]
        paths[:, :, 2] = np.array([0.77, 0.77, 0.742])[:, None]
        q = paths.copy().reshape(-1, 3)
        _crown(q, np.full(3, 14), skin)
        a = q.reshape(paths.shape)
        np.testing.assert_array_equal(a[[0, 2]], paths[[0, 2]])
        self.assertLess(a[1, 6, 0], 0.093)
        self.assertTrue((a[1, :, 0] > 0.091).all())
        direction = _unit(np.diff(a, axis=1))
        self.assertTrue(((direction[:, :-1] * direction[:, 1:]).sum(2) > 0.06).all())

    def test_tangent_separation(self):
        points = np.array([[0, 0, 0], [1, 0, 0], [1, 0, 0], [1, 0, 1], [1, 0, 2]], dtype="f")
        v = _tangents(points, np.array([0, 2, 5]))
        np.testing.assert_array_equal(v, [[1, 0, 0]] * 2 + [[0, 0, 1]] * 3)


if __name__ == "__main__":
    unittest.main()
