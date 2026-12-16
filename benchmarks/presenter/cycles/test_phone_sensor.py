"""Numerical camera and integration checks. No Blender scene, model or image files."""

from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np

import filterlight
from phone_sensor import capture, calibration, _convolve
import shutter


def camera():
    return SimpleNamespace(
        type="PERSP",
        sensor_fit="VERTICAL",
        sensor_height=24.0,
        lens=12.0 / np.tan(np.radians(18.0)),
        dof=SimpleNamespace(aperture_fstop=7.1),
    )


def flat(level, w=256, h=480):
    data = np.full((h, w, 4), level, dtype=np.float32)
    data[:, :, 3] = 1.0
    return w, h, data.ravel()


def measure(base, index=24, **kwargs):
    w, h, pixels = capture(base, camera=camera(), index=index, fps=24, **kwargs)
    return pixels.reshape(h, w, 4)


class DetectorTests(unittest.TestCase):
    def test_optical_transfer_flux_and_border(self):
        loss, strength, read = calibration(960, 24, 7.1, 1 / 48)
        np.testing.assert_allclose(1 - loss, [0.88985, 0.90156, 0.91689], atol=1e-5)
        np.testing.assert_allclose(strength * 0.18, [992, 2521, 778], atol=1)
        np.testing.assert_allclose(read, [16, 32, 16])
        impulse = np.zeros((11, 15, 3), np.float32)
        impulse[3, 4] = 1
        response = _convolve(impulse, loss)
        self.assertGreaterEqual(response.min(), 0)
        np.testing.assert_allclose(response.sum((0, 1)), 1, atol=1e-6)
        np.testing.assert_allclose(
            (response * (-1.0) ** np.arange(15)[:, None]).sum((0, 1)), 1 - loss, atol=1e-6
        )
        impulse.fill(1.0)
        np.testing.assert_array_equal(_convolve(impulse, loss), impulse)
        impulse[:, 0] = 0
        self.assertTrue((_convolve(impulse, loss)[:, -1] == 1.0).all())

    def test_heteroscedastic_readout_and_flat_field(self):
        for value, span in ((0.004, 0.5), (0.18, 0.5), (2.0, 0.25)):
            base = flat(value)
            w, h, _ = base
            out = measure(base, span=span)
            y = out[:, :, :3] @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
            _, charge, read = calibration(h, 24, 7.1, span / 24)
            field = 24 / (camera().lens * h)
            x2 = (np.arange(w) + 0.5 - w * 0.5) ** 2
            y2 = (np.arange(h) + 0.5 - h * 0.5) ** 2
            rate = charge / (1 + field**2 * (y2[:, None] + x2))[:, :, None] ** 2
            variance = (value * rate + read) / rate**2
            noise = (y - value) / np.sqrt(variance @ np.square([0.2126, 0.7152, 0.0722]))
            for region in (noise, noise[:90, :100], noise[190:290, 78:178]):
                self.assertLess(abs(region.mean()), 0.043)
                self.assertAlmostEqual(region.std(), 1, delta=0.04)
            self.assertTrue((out[:, :, 3] == 1).all())
            self.assertLess(np.max(np.abs(out[:, :, :3].mean((0, 1), dtype=float) - value)), 0.00015)

    def test_seek_repeatability_and_row_continuity(self):
        data = flat(0.18)
        data[2].setflags(write=False)
        original = data[2].copy()
        a = measure(data, 119)
        b = measure(data, 0)
        np.testing.assert_array_equal(a, measure(data, 119))
        np.testing.assert_array_equal(data[2], original)
        correlation = np.corrcoef(a[:, :, 1].ravel(), b[:, :, 1].ravel())[0, 1]
        self.assertLess(abs(correlation), 0.02)
        # Exercise boundaries of the temporary row bands and the full input.
        for first in (0, 383, 384, 479):
            self.assertLess(abs(a[first, :, 1].mean() - 0.18), 0.0004)
        self.assertTrue((measure(flat(0.0, 1, 1)) >= 0.0).all())

    def test_only_valid_exposures(self):
        for invalid in (float("nan"), 0.8):
            values = flat(0.18, 2, 2)
            values[2][3] = invalid
            with self.assertRaises(ValueError):
                measure(values)
        for invalid in (-1, 2.5, True):
            with self.assertRaises(ValueError):
                measure(flat(0.18, 2, 2), invalid)

    def test_filter_and_shutter_order(self):
        scene = SimpleNamespace(render=SimpleNamespace(image_settings=SimpleNamespace(file_format="PNG")))
        sample = flat(0.18, 8, 8)
        with patch.object(shutter, "expose", return_value="Main") as expose, patch.object(
            filterlight, "_filter", return_value=sample
        ) as path_filter, patch.object(filterlight, "_save") as save:

            def sensor(frame, *, span):
                self.assertEqual(span, 0.375)
                self.assertEqual(path_filter.call_count, 2)
                return capture(frame, index=8, camera=camera(), fps=24, span=span)

            shutter.render_exposed(
                scene, "shot.png", ".", 8, 120, None, span=0.375, comparison=True, response=sensor
            )
            self.assertEqual(expose.call_count, 1)
            self.assertEqual([c.args[1] for c in save.call_args_list], ["shot.png", "shot.png.rg.png"])
            a, b = [c.args[2][2] for c in save.call_args_list]
            np.testing.assert_array_equal(a, b)
            self.assertFalse(np.array_equal(a, sample[2]))
            filterlight._develop(scene, "plain.png", sample, None, None)
            self.assertIs(save.call_args.args[2], sample)


if __name__ == "__main__":
    unittest.main()
