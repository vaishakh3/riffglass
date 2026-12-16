"""Test point and patch temporal screening independently of Blender or actor geometry."""

from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

import numpy as np
from PIL import Image

from check_flicker import check, reversal, _smooth
from phone_sensor import capture


class TemporalTests(unittest.TestCase):
    def test_uniform_drift_and_translated_edges(self):
        left = np.full((96, 96), 24, dtype=np.uint8)
        left[20:45, 13:85] = 163
        left[61, 19] = 222
        mid = np.roll(left, (3, -2), axis=(0, 1)) + 3
        right = np.roll(left, (5, -5), axis=(0, 1)) + 6
        for point in (False, True):
            np.testing.assert_array_equal(reversal(left, mid, right, 3, point=point), 0)
        self.assertFalse(np.any(reversal(*(_smooth(x, 3) for x in (left, mid, right)), 3)))

    def test_both_impulse_signs_at_boundary(self):
        flat = np.full((32, 32), 128, dtype=np.uint8)
        change = flat.copy()
        change[0, 0], change[-1, -1] = 255, 0
        delta = reversal(flat, change, flat, 3, point=True)
        self.assertEqual(np.count_nonzero(delta), 2)
        self.assertGreater(delta[0, 0], 28)
        self.assertLess(delta[-1, -1], -28)
        self.assertFalse(np.any(reversal(flat, change, change, 3, point=True)))

    def test_full_support_and_signs(self):
        random = np.random.default_rng(372)
        prev, now, nxt = random.integers(0, 256, size=(3, 16, 29), dtype=np.uint8)
        delta = reversal(prev, now, nxt, 3)
        for y, x in np.ndindex(now.shape):
            rows = slice(max(0, y - 3), y + 4)
            cols = slice(max(0, x - 3), x + 4)
            window = np.stack([prev[rows, cols], nxt[rows, cols]])
            val = int(now[y, x])
            target = val - max(int(window.min()), min(int(window.max()), val))
            self.assertEqual(delta[y, x], target)

    def test_subthreshold_reversal_on_a_moving_surface(self):
        base = np.full((84, 96), 106, dtype=np.uint8)
        base[:, 55:] = 75
        now = np.roll(base, -3, axis=1)
        later = np.roll(base, -6, axis=1)
        now[30:42, 16:28] += 12
        self.assertLess(np.abs(reversal(base, now, later, 3, point=True)).max(), 28)
        delta = reversal(*(_smooth(a, 3) for a in (base, now, later)), 3)
        self.assertEqual(delta[36, 22], 12)
        self.assertLessEqual(np.max(np.abs(delta[:, 43:67])), 1)

    def test_detector_noise_and_planted_defects(self):
        camera = SimpleNamespace(
            type="PERSP",
            sensor_fit="VERTICAL",
            sensor_height=24.0,
            lens=12.0 / np.tan(np.radians(18.0)),
            dof=SimpleNamespace(aperture_fstop=7.1),
        )
        # At 960 rows these use the optical pitch of a 540x960 delivery.
        w, h = 120, 960
        x = np.ones((h, w, 4), dtype=np.float32)
        x[:, :, :3] = np.repeat([0.025, 0.18, 0.52], h // 3)[:, None, None]

        def grey(index):
            data = capture((w, h, x.ravel()), camera=camera, index=index, fps=24)[2]
            # Approximate display gamma for this synthetic noise trial.
            rgb = np.clip(data.reshape(h, w, 4)[:, :, :3], 0, 1) ** (1 / 2.2)
            return np.rint(255 * (rgb @ [0.2126, 0.7152, 0.0722])).astype(np.uint8)

        left, mid, right = map(grey, (9, 10, 11))
        self.assertFalse(np.array_equal(left, mid))
        self.assertLess(np.abs(reversal(left, mid, right, 3, point=True)).max(), 28)
        self.assertLess(np.abs(reversal(*(_smooth(a, 3) for a in (left, mid, right)), 3)).max(), 9)
        mid[200, 36] += 60
        mid[700, 76] -= 65
        mid[375:392, 44:61] += 13
        delta = reversal(left, mid, right, 3, point=True)
        self.assertEqual(np.count_nonzero(abs(delta) >= 28), 2)
        self.assertGreaterEqual(reversal(*(_smooth(a, 3) for a in (left, mid, right)), 3)[384, 52], 9)

    def test_local_receipts_motion_and_interval(self):
        with TemporaryDirectory() as scratch:
            folder = Path(scratch)
            meta = {
                "version": 1,
                "shot": dict(fps=24, frames=120, width=108, height=192, take="e" * 64),
                "settings": dict(yaw=0, pitch=0),
            }
            body = json.dumps(meta).encode()
            (folder / "render.json").write_bytes(body)
            labels = folder / "timing.json"
            regions = dict(
                leftEye=[0.31, 0.38, 0.45, 0.43],
                rightEye=[0.55, 0.38, 0.69, 0.43],
                mouth=[0.40, 0.54, 0.61, 0.62],
            )
            rows = [
                dict(frame=i, regions=regions, lidGapMm=[float(i != 118) * 7, 7], mouthGapMm=0)
                for i in range(120)
            ]
            data = dict(schema="presenter.timing/1", fps=24, take="e" * 64, frames=rows)
            labels.write_text(json.dumps(data))
            (folder / ".frames").mkdir()
            for i in range(117, 120):
                name = f"{i:04}.png"
                im = Image.new("RGB", (108, 192), (110, 110, 110))
                if i == 118:
                    im.putpixel((39, 77), (201, 201, 201))
                im.save(folder / name)
                files = {name: sha256((folder / name).read_bytes()).hexdigest()}
                receipt = dict(render=sha256(body).hexdigest(), files=files)
                (folder / ".frames" / f"{i:04}.json").write_text(json.dumps(receipt))
            report = check(folder, labels, 117, 119)
            self.assertEqual(report["point"]["eyesMoving"]["bright"], 1)
            self.assertEqual(report["point"]["full"]["brightPeak"]["frame"], 118)
            self.assertEqual(report["point"]["full"]["brightFrames"][0]["pixels"], 1)
            self.assertEqual(report["patch"]["full"]["bright"], 0)
            self.assertEqual(len(report["png"]), 3)
            self.assertNotIn("eyes", report["point"])
            with self.assertRaises(ValueError):
                check(folder, labels, 118, 119)
            labels.write_text(json.dumps(dict(data, take="a" * 64)))
            with self.assertRaises(ValueError):
                check(folder, labels, 117, 119)
            labels.write_text(json.dumps(data))
            (folder / "render.json").write_bytes(body + b" ")
            with self.assertRaisesRegex(ValueError, "Changed image"):
                check(folder, labels, 117, 119)
            (folder / "render.json").write_bytes(body)
            (folder / "0119.png").write_bytes((folder / "0118.png").read_bytes())
            with self.assertRaisesRegex(ValueError, "Changed image"):
                check(folder, labels, 117, 119)


if __name__ == "__main__":
    unittest.main()
