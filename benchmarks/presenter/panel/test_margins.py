"""Check fixed source sampling and the identity and recipe bindings with synthetic rasters."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image

import margins
from panel import digest, encode


class MarginTests(unittest.TestCase):
    def setUp(self):
        scratch = TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.folder = Path(scratch.name)
        self.base, self.trial = self.folder / "base", self.folder / "trial"
        self.photo = np.zeros((100, 80, 3), dtype=np.uint8)
        self.eyes = [[[x, 40], [x + 26, 40], [x + 26, 50], [x, 50]] for x in (6, 48)]
        self.camera = dict(f=100, t=[0, 0, -100])
        self.meta = dict(sha256="1" * 64, width=80, height=100, landmarksSha256="2" * 64)
        fit = encode(dict(sourceCamera=self.camera))
        (self.folder / "fit.json").write_bytes(fit)
        self.ref = dict(id="actor", sha256="3" * 64)
        self.info = dict(self.ref, source=self.meta, sourceCamera=self.camera)
        self.view = dict(identity=self.ref, fitSha256=digest(fit), sourceCamera=self.camera,
                         poses=["neutral"], targets=[[]], smooth=True, sourceSize=[80, 100])
        self.settings = dict(pitch=0, yaw=0, samples=14, lid_fit=True, portrait_surface=True)
        self.scripts = {"look.py": "5" * 64}
        self.write(self.base, color="white")
        self.write(self.trial, round_rim=True)

    def write(self, folder, color="black", **options):
        (folder / ".frames").mkdir(parents=True, exist_ok=True)
        recipe = encode(dict(version="riffglass.portrait-inspection/v1", capture="4" * 64,
                             shot=dict(width=40, height=50), inspection=self.view,
                             settings=dict(self.settings, **options), scripts=self.scripts))
        (folder / "render.json").write_bytes(recipe)
        path = folder / "0000.png"
        Image.new("RGB", (40, 50), color).save(path)
        receipt = dict(render=digest(recipe), files={path.name: digest(path.read_bytes())})
        (folder / ".frames/0000.json").write_bytes(encode(receipt))

    def report(self, *changes):
        data = self.photo, self.meta, {"contours": {"eyes": self.eyes}}
        with patch.object(margins.source, "load", return_value=data), \
             patch.object(margins.asset, "manifest", return_value=self.info):
            return margins.compare(None, None, self.folder, self.base, self.trial, changes)

    def test_fixed_trace_and_d65(self):
        self.photo[:44] = 255
        out = self.report()
        self.assertAlmostEqual(out["control"]["lumaMAE"], 255)
        self.assertAlmostEqual(out["control"]["meanDeltaE76"], 100, places=4)
        self.assertEqual(out["trial"]["meanDeltaE76"], 0)
        self.eyes[0][1][0] = self.eyes[0][2][0] = 12
        with self.assertRaisesRegex(ValueError, "contour"):
            self.report()

    def test_exactly_one_change_and_explicit_script_diff(self):
        for options in ({}, dict(round_rim=True, samples=15), dict(round_rim=True, waterline_tint=True)):
            self.write(self.trial, **options)
            with self.assertRaises(ValueError):
                self.report()
        self.write(self.base, round_rim=True)
        self.scripts["look.py"] = "6" * 64
        self.write(self.trial, round_rim=True, waterline_tint=True)
        with self.assertRaisesRegex(ValueError, "scripts"):
            self.report()
        self.assertEqual(self.report("look.py")["change"], "waterline_tint")

    def test_mismatched_camera_or_unrelated_script(self):
        self.write(self.trial, round_rim=True, yaw=15)
        with self.assertRaisesRegex(ValueError, "level"):
            self.report()
        self.scripts["bridge.py"] = "a" * 64
        self.write(self.base)
        self.scripts["bridge.py"] = "b" * 64
        self.write(self.trial, round_rim=True)
        with self.assertRaisesRegex(ValueError, "scripts"):
            self.report("bridge.py")

    def test_stale_annotations_and_frame(self):
        self.info["source"] = dict(self.meta, landmarksSha256="a" * 64)
        with self.assertRaisesRegex(ValueError, "annotations"):
            self.report()
        self.info["source"] = self.meta
        (self.trial / "0000.png").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "frame"):
            self.report()


if __name__ == "__main__":
    unittest.main()
