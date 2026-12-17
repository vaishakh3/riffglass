"""Check the optional raster catchlight geometry, unguided by an image fixture."""

from pathlib import Path
import tempfile
import unittest

import numpy as np

from cast import CAMERAS
from eyes import _Cornea
from meshfile import glb, linear
from timing import Mesh


def _flicker(part):
    """Measure subpixel variation across the warm key's projected fan.

    Use the phone's typical 1.7 px/mm and four coverage samples per pixel.
    Compare linear vertex paint before lighting, occlusion and display grading.
    """
    xy = (part["positions"][:13, :2] - part["positions"][0, :2]) * 170
    weights = linear(part["colors"][:13, 0]) if "colors" in part else np.ones(13)
    # Translate the grid over one pixel in each direction. The probe tracks
    # the entire light, so a move between pixels cannot lower its total.
    p = np.arange(8) / 8
    origins = np.stack(np.meshgrid(p, p), -1).reshape(-1, 1, 2)
    grid = np.arange(-2.75, 3.0, 0.5)
    points = np.stack(np.meshgrid(grid, grid), -1).reshape(-1, 2) - origins + 0.5
    light = np.zeros(points.shape[:-1])
    for i, j, k in part["triangles"][:12]:
        a, b = xy[j], xy[k]
        det = a[0] * b[1] - a[1] * b[0]
        x, y = points[..., 0], points[..., 1]
        u = (x * b[1] - y * b[0]) / det
        v = (y * a[0] - x * a[1]) / det
        hit = (u >= 0) & (v >= 0) & (u + v <= 1)
        sample = (1 - u - v) * weights[i] + u * weights[j] + v * weights[k]
        light[hit] = sample[hit]
    power = light.sum(1)
    return power.std() / power.mean()


class SoftGlints(unittest.TestCase):
    def test_reflection_follows_cornea_and_survives_primitive_export(self):
        for side, tag in ((-1, "R"), (1, "L")):
            x = side * (0.30 + np.linspace(-0.135, 0.135, 16))
            y = np.full_like(x, 7.30)
            z = 1.3 - 0.15 * (x - side * 0.30) ** 2
            top = np.stack((x, y + 0.043, z), 1)
            base = np.stack((x, y - 0.043, z), 1)
            for camera in CAMERAS.values():
                with self.subTest(tag=tag, lens=camera.eye):
                    g = _Cornea(top, base, side, camera=camera.eye, sockets=True)
                    name = "EyeCatch" + tag
                    original = g.catches(name)
                    self.assertNotIn("colors", original)
                    self.assertEqual(glb([original]), glb([g.catches(name, soft=False)]))
                    soft = g.catches(name, soft=True)
                    np.testing.assert_array_equal(soft["triangles"], original["triangles"])
                    self.assertEqual(soft["color"], original["color"])
                    self.assertLess(_flicker(soft), min(0.05, _flicker(original) / 2))
                    for key in ("look", "up", "blink"):
                        a = soft["poses"][key] - soft["positions"]
                        b = original["poses"][key] - original["positions"]
                        np.testing.assert_allclose(a[:, :2], b[:, :2], atol=1e-12)
                        if key == "blink":
                            self.assertTrue((a[:, 2] < -0.004).all())
                    with tempfile.TemporaryDirectory() as out:
                        path = Path(out) / "catch.glb"
                        path.write_bytes(glb([soft]))
                        mesh = Mesh(path)
                        pigment = mesh.attr(name, "COLOR_0").copy()
                        np.testing.assert_allclose(pigment, linear(soft["colors"]))
                        self.assertTrue((pigment[0] > pigment[1:]).all())
                        self.assertGreater(pigment[0, 0], 0.35)
                        self.assertEqual([key for key, _ in mesh.deltas(name)], ["look", "up", "blink"])
                        mesh.buf.close()
