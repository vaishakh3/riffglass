"""Upper-lip tint guards, with a small split-free chart in ring order."""

from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np

from portrait import upper_vermilion as lip
from portrait.texture import _LINEAR
import check_upper_lip


def sample():
    rgb = np.full((220, 240, 3), [170, 100, 81], np.uint8)
    rgb[105:130, 72:168] = [120, 80, 70]
    point = dict(visible=True, confidence=1.0, set="fit", xy=[120, 130])
    outline = [[70, 130], [98, 105], [142, 105], [170, 130], [120, 155]]
    contours = dict(iris=[[60, 60], [180, 60]], lips=outline, seam=[[70, 130], [170, 130]])
    ann = dict(identity="test", points=dict(seam=point), contours=contours, image=dict(width=240, height=220))
    return rgb, ann


class UpperVermilion(unittest.TestCase):
    def setUp(self):
        self.rgb, self.ann = sample()
        self.mouth = np.arange(304).reshape(8, 38)
        a = self.mouth[:-1, :-1].ravel()
        tri = (a[:, None] + [0, 1, 39, 0, 39, 38]).reshape(-1, 3)
        uv = (np.indices((8, 38))[::-1].reshape(2, -1).T * 4 + 0.5) / [152, 32]
        self.face = dict(
            uv=uv, triangles=tri, texture=np.full((32, 152, 4), [142, 91, 91, 255], np.uint8)
        )
        self.skin, self.upper = dict(medianSrgb=[170, 100, 81]), dict(baseSrgb=[100, 58, 49])

    def bake(self):
        copy = deepcopy(self.face)
        info = lip.balance(
            copy, self.mouth.ravel(), self.mouth, self.rgb, self.ann, self.skin, self.upper
        )
        return info, copy["texture"]

    def test_target_support_and_contact(self):
        info, atlas = self.bake()
        original = self.face["texture"]
        self.assertEqual(info["sampleSrgb"], [120, 80, 70])
        self.assertGreater(info["changed"], 30)
        changed = (atlas != original).any(2)
        y, x = np.nonzero(changed)
        self.assertTrue(((y > 3 * 4) & (y < 6.3 * 4) & (x > 16 * 4) & (x < 36 * 4)).all())
        self.assertEqual(int(changed.sum()), info["changed"])
        self.assertTrue((atlas <= original).all())
        self.assertTrue((_LINEAR[atlas] >= 0.62 * _LINEAR[original]).all())
        self.rgb[129:132] = 0
        self.ann["contours"]["lips"].reverse()
        again, repeated = self.bake()
        self.assertEqual(info, again)
        np.testing.assert_array_equal(atlas, repeated)
        self.rgb[105:128, 72:168] = [134, 87, 80]
        self.assertGreater(self.bake()[1][20, 104, 0], atlas[20, 104, 0])

    def test_skips_are_exact(self):
        def unchanged():
            info, atlas = self.bake()
            self.assertIn("skipped", info)
            np.testing.assert_array_equal(atlas, self.face["texture"])

        self.rgb[:, :120] = 255
        unchanged()
        self.rgb[:, :120] = [182, 101, 81]
        unchanged()
        self.rgb, self.ann = sample()
        self.ann["points"]["seam"]["confidence"] = 0.1
        unchanged()
        self.ann["points"]["seam"]["confidence"] = 1
        self.skin["review"] = True
        unchanged()
        self.skin = dict(method="manual/v1")
        unchanged()

    def test_receipt(self):
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            (folder / ".frames").mkdir()
            view = dict(
                sourceSize=[240, 220], sourceCamera={}, poses=["neutral"], lightYaw=0,
                smooth=True, identity=dict(id="test", neutralSha256="n"),
            )
            render = dict(
                inspection=view, settings=dict(portrait_light="front", yaw=0, pitch=0),
                version="riffglass.portrait-inspection/v1", blender="test", scripts={},
                shot=dict(width=240, height=220),
            )
            raw = json.dumps(render).encode()
            (folder / "render.json").write_bytes(raw)
            (folder / "0000.png").write_bytes(b"test")
            seal = dict(render=sha256(raw).hexdigest(), files={"0000.png": "abc"})
            (folder / ".frames/0000.json").write_text(json.dumps(seal))
            with patch.object(check_upper_lip.source, "image", return_value=(self.rgb, dict(sha256="abc"))):
                self.assertEqual(check_upper_lip._front(folder, self.ann)[2], "abc")
                (folder / "render.json").write_bytes(raw + b" ")
                with self.assertRaisesRegex(ValueError, "receipt"):
                    check_upper_lip._front(folder, self.ann)

    def test_matched_view(self):
        before = self.rgb.copy()
        before[105:128] = [158, 115, 95]
        view = dict(size=before.shape[:2])
        with patch.object(check_upper_lip.source, "load", return_value=(self.rgb, {}, self.ann)):
            with patch.object(check_upper_lip, "_front", side_effect=[
                (view, before, "a"), (view, self.rgb, "b"),
                (view, before, "a"), (dict(view, neutral="other"), self.rgb, "b"),
            ]):
                band = check_upper_lip.compare(None, None, None, None)["bands"]["dry"]
                self.assertEqual(band["afterMAE"], 0)
                self.assertGreater(band["beforeMAE"], 20)
                with self.assertRaisesRegex(ValueError, "neutral"):
                    check_upper_lip.compare(None, None, None, None)
