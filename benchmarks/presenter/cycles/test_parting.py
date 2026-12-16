"""Bind-space checks for the optional presenter parting."""

from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import parting


class HairTests(unittest.TestCase):
    def test_seat(self):
        center = np.array([0.012, -0.129, 0.802])
        n = parting._radial(center)
        a = 0.028 * parting._unit(np.cross(n, [0.0, 1.0, 0.0]))
        b = np.cross(n, a)
        skin = center + np.array([[-a - b, a - b, a + b], [-a - b, a + b, -a + b]])
        t = np.linspace(0.0, 1.0, 18)[None, :, None]
        x = np.linspace(-0.14, 0.15, 26)[:, None, None]
        p = center - 0.00032 * n + x * a + t * (0.63 * b + 0.0072 * n)
        q = p + (0.07 * a + n * 0.0008) * (1 - t)
        out = parting._seat(p, q, skin)
        self.assertTrue(parting._safe(out, p).all())
        self.assertGreater(np.mean(np.linalg.norm((out - p)[:, 0], axis=1)), 0.001)
        depth = parting._in_skin(out[:, 0], parting._radial(out[:, 0]), skin)
        self.assertTrue(np.all(np.isfinite(depth) & (depth > 0.00018)))
        # Missed roots keep their original point.
        np.testing.assert_allclose(parting._seat(p, q, skin + 1)[:, 0], p[:, 0], atol=1e-10)
        np.testing.assert_array_equal(parting._seat(p, p, skin), p)

    def test_banks(self):
        for bob in (False, True):
            # A short growth strip across the scalp, in metres.
            n, steps = 85, 19
            t = np.linspace(0, 1, steps)[None]
            theta = 0.55 + t * 0.30
            x = 0.018 + np.linspace(-0.004, 0.004, n)[:, None]
            rho = np.sqrt((1 + t * 0.15) ** 2 - (x / 0.070) ** 2)
            p = parting._ORIGIN + np.stack(
                np.broadcast_arrays(x, -0.092 * rho * np.cos(theta), 0.090 * rho * np.sin(theta)), axis=2
            )
            chart = np.array([[0.55, 0.0, 18.0, 1.0], [0.85, 27.0, 18.0, 1.0]])

            def comb(seed):
                return parting._bank(p, chart, np.random.default_rng(seed), bob)

            q = comb(643)
            np.testing.assert_array_equal(q, comb(643))
            self.assertFalse(np.array_equal(q, comb(242)))
            r = np.linalg.norm((q - parting._ORIGIN) / parting._RADIUS, axis=2)
            np.testing.assert_allclose(r, np.broadcast_to(1 + t * 0.15, r.shape), atol=1e-12)
            self.assertGreater(np.mean(abs(q[:, 7, 0] - 0.018)), 0.0025)

    def test_swaths(self):
        for bob, m in ((False, 25), (True, 37)):
            n = 147
            t = np.linspace(0, 1, m)[None]
            x = np.linspace(-0.058, -0.031, n)[:, None]
            p = np.stack(
                np.broadcast_arrays(x - 0.022 * t, -0.137 + 0.049 * t, 0.796 + 0.039 * np.sin(t * 3.6)),
                axis=2,
            ).astype("f")
            radius = np.full(n * m, 0.000021, dtype="f")
            tone = np.full(n, 0.678, dtype="f")
            counts = np.full(n, m, dtype="i")
            out = p.copy()
            parting.swaths(out.reshape(-1, 3), radius, counts, tone, bob=bob)
            np.testing.assert_array_equal(p[:, (0, -1)], out[:, (0, -1)])
            self.assertGreater(np.max(abs(out - p)), 0.0005)
            self.assertTrue(np.isfinite(out).all())
            self.assertTrue(np.all((radius > 0) & (radius < 0.00004)))
            self.assertTrue(np.all((tone > 0.43) & (tone < 0.85)))
            self.assertTrue(parting._safe(out, p).all())

    def test_cuticle(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        import cycles_hair
        import cycles_wave
        import groom

        for bob in (True, False):
            layer = "WavePigment" if bob else "MiraPigmentVariation"
            mat = (cycles_wave._scattering if bob else cycles_hair._espresso)(bpy, layer)
            try:
                groom._scatter(mat, bob)
                parting._cuticle(mat, bob)
            finally:
                bpy.data.materials.remove(mat)


if __name__ == "__main__":
    unittest.main(argv=["test_parting"])
