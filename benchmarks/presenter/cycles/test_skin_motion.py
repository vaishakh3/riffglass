"""Check surface registration, independent controls and stale-input rejection."""

from pathlib import Path
import json
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_skin_motion import (
    _agreement, _bind, _detail, _inputs, _matched, _material_grid, _metrics, _project, _track,
)


class SkinMotion(unittest.TestCase):
    # At zero camera offset the plane sits at one pixel per millimetre.
    plane = np.array([[-18, -18, 100], [18, -18, 100], [18, 18, 100], [-18, 18, 100]], float)
    faces = np.array([[0, 1, 2], [2, 3, 0]])
    size = (96, 128)

    @staticmethod
    def camera(x):
        mat = np.eye(4)
        mat[:3, 3] = [x, 0, 164]
        return SimpleNamespace(camera=mat, optics=dict(yfov=np.pi / 2, znear=1, zfar=400))

    def test_motion_control_and_screen_noise(self):
        probe = _bind(self.plane, self.faces, (-12, -10, 12, 10))
        x = np.arange(self.size[0])[None, :]
        y = np.arange(self.size[1])[:, None]
        # Camera tracks left relative to moving geometry. Show a material
        # texture, a screen-locked texture, and an isolated sign flip.
        values, controls, screen = [], [], []
        for j in range(3):
            frame = self.camera(-j)
            pose = self.plane + [j, 0, 0]
            pixels = _track(pose, self.faces, _project(pose, frame, self.size), probe, frame, self.size)
            pattern = 128 + 20 * np.sin((x - 2 * j) * 1.27) * np.cos(y * 0.6)
            if j:
                np.testing.assert_allclose(pixels - last, np.broadcast_to([2, 0], pixels.shape), atol=1e-10)
                controls.append(_detail(pattern, last))
            else:
                fixed = pattern
            values.append(_detail(pattern, pixels))
            screen.append(_detail(fixed, pixels))
            last = pixels
        out = _metrics(values, controls, [2, 2], [0, 1, 2])
        self.assertLess(out["adjacent"]["trackedDeltaRms"], 1e-10)
        self.assertGreater(out["adjacent"]["screenDeltaRms"], 1)
        self.assertLess(out["triplets"]["middleErrorRms"], 1e-10)
        self.assertGreater(out["sharedPower"], 1)
        stuck = _metrics(screen, screen[:-1], [2, 2], [0, 1, 2])
        self.assertGreater(stuck["adjacent"]["trackedDeltaRms"], 1)
        self.assertEqual(stuck["adjacent"]["screenDeltaRms"], 0)
        values[1] *= -1
        spike = _metrics(values, controls, [2, 2], [9, 10, 11])
        self.assertEqual(spike["triplets"]["peakFrame"], 10)
        self.assertAlmostEqual(spike["triplets"]["peakRms"], 2 * spike["detailRms"])

    def test_depth_order_and_perspective(self):
        frame = self.camera(0)
        pose = np.vstack((self.plane, self.plane + [0, 0, 10]))
        faces = np.vstack((self.faces, self.faces + 4))
        expected = _bind(self.plane, self.faces, (-3, -3, 3, 3))
        probe = _bind(pose, faces, (-3, -3, 3, 3))
        self.assertTrue(np.all(probe[1] >= 4))
        with self.assertRaisesRegex(ValueError, "hidden"):
            _track(pose, faces, _project(pose, frame, self.size), expected, frame, self.size)
        # Tilt the surface, move the viewpoint and change the lens.
        pose = self.plane.copy()
        pose[:, 2] += pose[:, 0] * 0.5
        frame.optics["yfov"] = 2 * np.arctan(0.8)
        frame.camera[0, 3] = 2.0
        pixels = _track(pose, self.faces, _project(pose, frame, self.size), expected, frame, self.size)
        y, x = np.mgrid[-2.75:3:0.5, -2.75:3:0.5]
        np.testing.assert_allclose(pixels[..., 0], 47.5 + 80 * (x - 2.0) / (64 - x * 0.5))
        np.testing.assert_allclose(pixels[..., 1], 63.5 - 80 * y / (64 - x * 0.5))
        # The inverse camera transform must undo a roll about the optical axis.
        frame.camera[:2, :2] = [[0, -1], [1, 0]]
        rotated = _track(pose, self.faces, _project(pose, frame, self.size), expected, frame, self.size)
        np.testing.assert_allclose(rotated[..., 0] - 47.5, 63.5 - pixels[..., 1], atol=1e-10)
        np.testing.assert_allclose(rotated[..., 1] - 63.5, pixels[..., 0] - 47.5, atol=1e-10)
        frame.camera[0, 3] = -150.0
        with self.assertRaisesRegex(ValueError, "outside"):
            _track(pose, self.faces, _project(pose, frame, self.size), expected, frame, self.size)

    def test_sparse_samples_and_noise_floor(self):
        a, b = np.array([[1.0, 0.0]]), np.array([[0.0, 1.0]])
        self.assertNotIn("temporalRms", _metrics([a], [], [], [0]))
        pair = _metrics([a, b], [a], [0.0], [0, 8])
        self.assertNotIn("adjacent", pair)
        self.assertNotIn("triplets", pair)
        self.assertAlmostEqual(pair["sharedPower"], 0.0)
        reversed_pair = _metrics([a, -a], [a], [0.0], [0, 1])
        self.assertAlmostEqual(reversed_pair["sharedPower"], -0.5)
        self.assertAlmostEqual(pair["detailRms"]**2, pair["meanMapRms"]**2 + pair["temporalRms"]**2)
        self.assertEqual(pair["pairs"][0]["gap"], 8)

    def test_corner_uvs_and_registration(self):
        probe = _bind(self.plane, self.faces, (-12, -10, 12, 10))
        shape, _, _, ids = probe
        # Shared geometry at the diagonal, separate texture islands.
        coords = (self.plane[self.faces, :2] + 18) / [72, 36]
        coords[1, :, 0] += 0.5
        y, x = np.mgrid[:36, :72]
        pigment = 120 + np.sin(x) * 5 + (x >= 36) * 10 + y * 0.5
        field = _material_grid(pigment, coords, probe)
        y, x = np.mgrid[-9.75:10:0.5, -11.75:12:0.5]
        xy = np.stack((x + 17.5 + ids.reshape(shape) * 36, y + 17.5), axis=-1)
        np.testing.assert_allclose(field, _detail(pigment, xy), atol=1e-10)
        target = _agreement([field, 3 * field + 17], field)
        self.assertEqual(target["validFrames"], 2)
        self.assertAlmostEqual(target["correlation"], 1)
        self.assertAlmostEqual(_agreement([-field], field)["correlation"], -1)
        flat = np.ones_like(field)
        self.assertIsNone(_agreement([flat], field)["correlation"])
        self.assertIsNone(_agreement([field], flat)["correlation"])
        coords.fill(-1)
        with self.assertRaisesRegex(ValueError, "UV"):
            _material_grid(pigment, coords, probe)

    def test_comparison_requires_same_capture_and_controlled_recipe(self):
        base = dict(capture="a", settings=dict(samples=9), scripts={"look.py": "1"})
        signal = dict(base, settings=dict(samples=9, skin_signal=True))
        self.assertEqual(_matched(signal, base), [])
        newer = dict(signal, scripts={"look.py": "2", "added": "1"})
        self.assertEqual(_matched(newer, base), ["added", "look.py"])
        for wrong in (
            signal, dict(base, capture="b"), dict(base, settings=dict(samples=10)),
            dict(base, settings=dict(samples=9, phone_sensor=True)),
        ):
            with self.assertRaisesRegex(ValueError, "same capture"):
                _matched(signal, wrong)
        with self.assertRaisesRegex(ValueError, "same capture"):
            _matched(base, signal)
        with self.assertRaisesRegex(ValueError, "topology"):
            _matched(dict(signal, scripts={"portrait.json.gz": "other"}), base)
        self.assertTrue(signal["settings"]["skin_signal"])

    def test_stale_capture(self):
        with TemporaryDirectory() as name:
            folder = Path(name)
            file = folder / "shot.bin"
            file.write_bytes(b"{}\nsomething else")
            meta = dict(version=1, settings={}, shot={}, capture="0" * 64)
            (folder / "render.json").write_text(json.dumps(meta))
            with self.assertRaisesRegex(ValueError, "matching"):
                _inputs(file, folder, [0])


if __name__ == "__main__":
    unittest.main()
