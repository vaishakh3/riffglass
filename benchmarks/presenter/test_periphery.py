"""The controlled swatch reaches the ears and neck without changing observed skin."""

from unittest.mock import patch
import unittest

import numpy as np

from cast import MIRA
from complexion import face, samples
from costume import costume
from head import SOURCE
from portrait import periphery
from portrait.texture import CODES, _LINEAR
from test_mandible import _heads


class PeripheryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        _, head = _heads("mira", MIRA)
        with patch("complexion.paint", return_value=(None, None, None)):
            cls.face, cls.upper, *_ = face(head, {})
        cls.lower = costume(head, SOURCE["neck"], MIRA.skin, crew=True, rise=0.65)[0]
        f = cls.face
        cls.xyz = samples(f["uv"], f["triangles"], f["positions"]) * 100

    def test_cartilage_folds_survive_both_atlas_sizes(self):
        from scipy.ndimage import map_coordinates

        from portrait.pinna import absorption
        from portrait.surface import skin_ids

        ids = skin_ids()
        for n in (512, 1024):
            field = absorption(self.face, (n, n))
            np.testing.assert_array_equal(field, absorption(self.face, (n, n)))
            self.assertTrue(np.isfinite(field).all())
            self.assertGreaterEqual(field.min(), 0)
            self.assertLessEqual(field.max(), 0.7)
            self.assertFalse(field[:, n // 4 : 3 * n // 4].any())

            def sample(i):
                uv = self.face["uv"][ids == i][0]
                return map_coordinates(field, (uv[::-1, None] * n - 0.5), order=1)[0]

            for rim, groove, bowl, lobe in ((5414, 5706, 5645, 5429), (12013, 12303, 12242, 12028)):
                self.assertGreater(sample(groove) - sample(rim), 0.12)
                self.assertGreater(sample(bowl) - sample(lobe), 0.10)

    def test_procedural_pinna_only(self):
        x, y, z = self.xyz
        ear = (abs(x) > 69) & (z > 28) & (z < 58) & (y > 685) & (y < 740)
        protected = (z > 80) | (abs(x) < 54) | (y < 661) | (y > 763)
        for scale in (1, 2):
            with self.subTest(scale=scale):
                size = 512 * scale
                pixels = np.full((size, size, 4), (108, 48, 26, 173), dtype=np.uint8)
                coverage = np.full((size, size), CODES["procedural"], dtype=np.uint8)
                coverage[::3] = CODES["observed"]
                coverage[1::3] = CODES["uncertain"]
                skin = dict(self.face, texture=pixels.copy())
                kits = dict(face=[skin, self.upper.copy()], outfit=[self.lower.copy()])
                with patch("portrait.periphery._join", return_value=0):
                    report = periphery.finish(kits, coverage, MIRA.skin)
                out = skin["texture"]
                np.testing.assert_array_equal(out[..., 3], pixels[..., 3])
                np.testing.assert_array_equal(out[coverage != 0], pixels[coverage != 0])
                np.testing.assert_array_equal(
                    out[::scale, ::scale][protected], pixels[::scale, ::scale][protected]
                )
                changed = np.any(out != pixels, axis=-1)
                self.assertEqual(changed.sum(), report["proceduralEarTexels"])
                for side in (x < 0, x > 0):
                    self.assertGreater((changed[::scale, ::scale] & ear & side).sum(), 20)

    def test_neck_stays_continuous_and_stock_unchanged(self):
        upper, lower = self.upper["texture"], self.lower["texture"]
        a, b = upper.copy(), lower.copy()
        kit = dict(face=[self.face, self.upper.copy()], outfit=[self.lower.copy()])
        with (
            patch("portrait.periphery._pinna", return_value=0),
            patch("portrait.periphery._join", return_value=0),
        ):
            periphery.finish(kit, None, MIRA.skin)
        top, bottom = kit["face"][1]["texture"], kit["outfit"][0]["texture"]
        np.testing.assert_array_equal(upper, a)
        np.testing.assert_array_equal(lower, b)
        y = 674 - 130 * (np.arange(len(top)) + 0.5) / len(top)
        np.testing.assert_array_equal(top[y >= 626], upper[y >= 626])
        np.testing.assert_array_equal(top[y >= 601], bottom[y >= 601])
        neck = (y > 595) & (y < 615)
        self.assertGreater(np.mean(top[neck, :, 1]), np.mean(a[neck, :, 1]))
        self.assertGreater(np.mean(bottom[neck, :, 2]), np.mean(b[neck, :, 2]))
        self.assertEqual(top.dtype, np.uint8)
        tint = _LINEAR[np.frombuffer(bytes.fromhex(MIRA.skin[1:]), dtype=np.uint8)]
        np.testing.assert_array_equal(top, periphery._throat(a, tint))

    def test_jaw_cut_matches_over_the_full_uv_span(self):
        # A row of bilinear samples per cut segment checks both charts,
        # including the material corners at either copy of the nape split.
        from scipy.ndimage import map_coordinates

        x, y, z = self.xyz
        for scale in (1, 2):
            size = 512 * scale
            color = np.zeros((size, size, 3), dtype=np.uint8)
            coverage = np.full((size, size), CODES["procedural"], dtype=np.uint8)
            face = dict(self.face, texture=color)
            neck = dict(self.upper, texture=np.full_like(self.upper["texture"], 255))
            kits = dict(face=[face, neck], outfit=[self.lower.copy()])
            report = periphery.finish(kits, coverage, MIRA.skin)
            self.assertGreater(report["proceduralSeamTexels"], 0)
            protected = (z > 100) | ((abs(x) < 54) & (y > 680))
            self.assertFalse(color[::scale, ::scale][protected].any())
            for part, other in ((face, neck), (neck, face)):
                points = set(map(tuple, other["positions"]))
                shared = [tuple(p) in points for p in part["positions"]]
                self.assertEqual(sum(shared), 49)
                # The neck chart is angular. On the face chart the cut
                # bends, so use the mesh boundaries to order the corners.
                a, count = np.unique(
                    np.sort(
                        np.vstack([part["triangles"][:, [i, (i + 1) % 3]] for i in range(3)]), axis=1
                    ),
                    axis=0,
                    return_counts=True,
                )
                pair = a[(count == 1) & np.asarray(shared)[a].all(axis=1)]
                self.assertEqual(len(pair), 48)
                start, end = part["uv"][pair].transpose(1, 0, 2)
                rgb = part["texture"]
                xy = np.linspace(start, end, 80).reshape(-1, 2) * rgb.shape[1::-1] - 0.5
                for channel, wanted in zip(
                    rgb.transpose(2, 0, 1), bytes.fromhex(MIRA.skin[1:]), strict=True
                ):
                    values = map_coordinates(channel, xy[:, ::-1].T, mode="grid-wrap", order=1)
                    self.assertTrue((values == wanted).all())

    def test_join_honours_future_projected_observations(self):
        # A side view could extend source coverage to the jaw border.
        rgba = np.zeros((512, 512, 4), dtype=np.uint8)
        observed = np.full((512, 512), CODES["observed"], dtype=np.uint8)
        observed[1::2] = CODES["uncertain"]
        skin = dict(self.face, texture=rgba)
        self.assertEqual(periphery._join(skin, self.upper, np.ones(3), observed), 0)
        self.assertFalse(rgba.any())

    def test_shadow_response_is_bounded(self):
        gains = [periphery._shadow(_LINEAR[[r, 75, 44]]) for r in range(256)]
        self.assertTrue(np.all(np.diff(gains) <= 0))
        self.assertEqual(gains[0], 1)
        self.assertEqual(gains[-1], 0)
        for red in (118, 178):
            swatch = np.array([red, 75, 44], dtype=np.uint8)
            top = np.broadcast_to(swatch, (128, 384, 3))
            grade = periphery._throat(top, _LINEAR[swatch])
            self.assertTrue((grade[55:75, :, 0] > grade[55:75, :, 1]).all())
            self.assertGreater(grade[59, 192, 0] - int(red), 9 if red == 118 else -1)
