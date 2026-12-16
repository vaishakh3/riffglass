"""Geometry, planted control and motion checks for the optional fine-lock pass."""

from pathlib import Path
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import hair_locks
import parting
from wave_motion import _Patch


def _bank(bob, steps, n=264):
    """Several related locks with distinct neighbouring roots."""
    t = np.linspace(0, 1, steps)[None]
    lane = (np.arange(n) // 8)[:, None]
    jitter = (np.arange(n) % 8)[:, None] * 0.094
    x = 8 - 92 * np.sin(1.55 * t) + jitter
    y = -131 - 16 * np.sin(np.pi * t) + 27 * t**2 + np.sin(lane * 1.43) * 3.2
    z = 797 + 31 * np.sin(1.89 * t) + np.cos(lane * 1.43) * 4.3
    z -= (202 * t**3 if bob else 0) + jitter
    xyz = (0.001 * np.stack((x, y, z), axis=2)).astype("f")
    radius = np.broadcast_to(34e-6 * (1 - 0.95 * t**10), xyz.shape[:2]).astype("f")
    pigment = np.full(n, 0.705, dtype="f")
    return xyz, radius, pigment


class HairTests(unittest.TestCase):
    def test_tufts(self):
        for bob, steps in ((True, 37), (False, 25), (True, 26)):
            with self.subTest(bob=bob, steps=steps):
                xyz, radius, pigment = _bank(bob, steps)
                sizes = np.full(len(xyz), steps, dtype="i")

                def sample(seed):
                    p, r, m = xyz.copy(), radius.copy(), pigment.copy()
                    hair_locks.dress(p.reshape(-1, 3), r.ravel(), sizes, m, bob=bob, seed=seed)
                    return p, r, m

                q, r, m = sample(731)
                for observed, repeat in zip((q, r, m), sample(731)):
                    np.testing.assert_array_equal(observed, repeat)
                self.assertFalse(np.array_equal(q, sample(725)[0]))
                self.assertTrue(parting._safe(q, xyz).all())
                self.assertGreater(np.max(np.abs(q - xyz)), 0.001)
                self.assertTrue(np.all(np.isfinite(q)))
                self.assertTrue(np.all((m > 0.30) & (m < 0.91)))
                self.assertGreater(np.std(m), 0.042)
                self.assertTrue(np.all((r > 0) & (r < 50e-6)))
                self.assertTrue(np.all(r[:, -1] < r[:, -2]))
                for original, changed in ((xyz, q), (radius, r)):
                    np.testing.assert_array_equal(original[:, [0, 1, -1]], changed[:, [0, 1, -1]])
                if bob:
                    a, b = (_Patch(p.reshape(-1, 3)) for p in (xyz, q))
                    self.assertGreater(len(a.index), 0)
                    np.testing.assert_array_equal(a.index, b.index)
                    np.testing.assert_array_equal(a.flex, b.flex)
                    move = np.array([[0.002, -0.001, 0.0], [-0.001, 0.002, 0.0]], dtype="f")
                    for shift in (move, -move, move):
                        np.testing.assert_array_equal(a.at(shift)[a.index], b.at(shift)[b.index])

    def test_crossings(self):
        n, steps = 144, 13
        t = np.linspace(0, 1, steps)[None]
        theta = np.linspace(0.55, 0.84, n)[:, None] + 0.033 * t
        x = 0.018 + np.where(np.arange(n)[:, None] % 2, -1.0, 1.0) * (0.0013 + 0.0011 * t)
        rho = np.sqrt((1 + 0.15 * t) ** 2 - (x / 0.07) ** 2)
        xyz = parting._ORIGIN + np.stack(
            (x, -0.092 * rho * np.cos(theta), 0.090 * rho * np.sin(theta)), axis=2
        )
        chart = np.array([[0.55, 0, 18, 1.0], [0.88, 33, 18, 1.0]])
        for bob in (False, True):
            q, overlap = hair_locks._part(xyz, chart, np.random.default_rng(83), bob)
            delta = q - xyz
            np.testing.assert_array_equal(q[:, [0, 1, -1]], xyz[:, [0, 1, -1]])
            np.testing.assert_allclose(np.sum(delta * parting._radial(xyz), axis=2), 0, atol=1e-12)
            self.assertTrue(parting._safe(q, xyz).all())
            self.assertGreater(delta[:, :, 0].max(), 0.00038)
            self.assertLess(delta[:, :, 0].min(), -0.00038)
            self.assertTrue(np.all((overlap >= 0) & (overlap <= 1)))

    def test_fringe_and_protected_controls(self):
        n, steps = 121, 13
        t = np.linspace(0, 1, steps)[None]
        x = np.linspace(-0.032, 0.011, n)[:, None] - 0.019 * t
        y = -0.130 - 0.0021 * np.sin(t * np.pi)
        z = 0.792 + 0.0047 * t**2
        p = np.stack(np.broadcast_arrays(x, y, z), axis=2).astype("f")
        p[-1, :, 2] -= 0.13
        radius = np.full((n, steps), 24e-6, dtype="f")
        q = p.copy()
        hair_locks.accents(
            q.reshape(-1, 3), radius.ravel(), np.full(n, steps, dtype="i"), bob=True
        )
        self.assertGreater(np.max(p[:, :, 2] - q[:, :, 2]), 0.001)
        self.assertTrue(np.all((radius > 0) & (radius < 40e-6)))
        self.assertTrue(parting._safe(q, p).all())
        np.testing.assert_array_equal(p[:, [0, 1, -1]], q[:, [0, 1, -1]])
        np.testing.assert_array_equal(q[-1], p[-1])

    def test_curves(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        chart = np.array([[0.55, 0, 18, 1.0], [0.88, 33, 18, 1.0]])
        for bob, steps in ((True, 37), (False, 25)):
            xyz, radius, pigment = _bank(bob, steps)
            data = bpy.data.hair_curves.new("Fitted locks")
            try:
                data.add_curves([steps] * len(xyz))
                tag = "WavePigment" if bob else "MiraPigmentVariation"
                for key, domain in (("radius", "POINT"), (tag, "CURVE")):
                    if data.attributes.get(key) is None:
                        data.attributes.new(key, "FLOAT", domain)
                data.attributes["position"].data.foreach_set("vector", xyz.ravel())
                data.attributes["radius"].data.foreach_set("value", radius.ravel())
                data.attributes[tag].data.foreach_set("value", pigment - np.float32(0.731))
                with patch.object(hair_locks, "_seam", return_value=chart), patch.object(
                    hair_locks, "_skin_triangles", return_value=None
                ):
                    hair_locks.finish(SimpleNamespace(data=data), None, None, bob=bob)
                q = np.empty_like(xyz)
                tone = np.empty_like(pigment)
                data.attributes["position"].data.foreach_get("vector", q.ravel())
                data.attributes[tag].data.foreach_get("value", tone)
                self.assertEqual(len(data.curves), len(xyz))
                np.testing.assert_array_equal(q[:, [0, 1, -1]], xyz[:, [0, 1, -1]])
                self.assertGreater(np.max(np.abs(q - xyz)), 0.001)
                self.assertLess(np.min(tone), -0.12)
                self.assertGreater(np.max(tone), 0.04)
            finally:
                bpy.data.hair_curves.remove(data)


if __name__ == "__main__":
    unittest.main(argv=["test_hair_locks"])
