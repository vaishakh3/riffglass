"""Small geometric and pairing checks for the optional SDK matrix."""

from copy import deepcopy
from types import SimpleNamespace
import unittest

import numpy as np

from check_lip_timing import (
    SIZE, compare_motion, compare_vowel, controls_digest, depth_pass, matrix, project_vertices,
    single_exposure, split_arch, without_editor_id,
)


def baseline(trial):
    return dict(
        performer="mira", camera="phone", guidesSha256="g", models={}, geometry={}, line="test",
        glance=None, wavSha256="0", stereoPcmSha256="1", alignmentSha256="2", fixedProgramSha256="3",
        performance=dict(bilabials=1, seals=[0], blinks=[5, 54]),
        shortVowels=False, fixedDirectionSha256="4",
        samples=dict(round=np.r_[0, np.full(119, trial)], wide=np.r_[0, np.full(119, trial)]),
        offsetsMs=dict(round=18, wide=8) if trial else None, singleExposure=[16],
    )


class MatrixTests(unittest.TestCase):
    def test_correct_winding_and_depth_in_either_draw_order(self):
        triangle = np.array([[0, 0, 1], [4, 0, 1], [0, 4, 1]], float)
        face = np.array([[0, 1, 2]])
        closer = triangle + [0, 0, 1]
        for order in (False, True):
            layers = [(5, triangle, face), (3, closer, face)]
            if order:
                layers.reverse()
            self.assertEqual(depth_pass(layers, 5, 5)[3, 1], 3)
            layers = [(5, triangle, face), (3, closer, face[:, ::-1])]
            self.assertEqual(depth_pass(layers, 5, 5)[3, 1], 5)

    def test_conventional_projection_pixel_centres_and_clipping(self):
        matrix = np.eye(4)
        matrix[:3, 3] = [3, 4, 5]
        optics = dict(yfov=np.pi / 2, aspectRatio=9 / 16, znear=0.05, zfar=500)
        centre = 0.5 * (np.array(SIZE) - 1)
        v = project_vertices(np.array([[3, 4, 3], [3.125, 4.25, 4]]), matrix, optics)
        np.testing.assert_allclose(v[0], [*centre, 0.5])
        np.testing.assert_allclose(v[1], [*(centre + [120, 240]), 1])
        with self.assertRaisesRegex(ValueError, "Clipped"):
            project_vertices(np.array([[3, 4, 6]]), matrix, optics)

    def test_gingiva_separate_from_crowns(self):
        actor = SimpleNamespace(vertices=np.zeros((27, 3)))
        actor.vertices[3, 0] = 0.044
        faces = np.arange(27).reshape(9, 3)
        gum, crowns = split_arch(actor, faces)
        np.testing.assert_array_equal(gum, faces[1:2])
        self.assertEqual(len(crowns), 8)
        with self.assertRaisesRegex(ValueError, "gum"):
            split_arch(actor, faces[:-1])

    def test_only_changed_articulation_lists_are_exempt(self):
        s = "const miraRoundKeys = [a]\nconst miraWideKeys = [b]\nlight"
        self.assertEqual(controls_digest(s), controls_digest(s.replace("[a]", "[c]")))
        self.assertNotEqual(controls_digest(s), controls_digest(s.replace("light", "dark")))
        with self.assertRaises(ValueError):
            controls_digest(s + "\nconst miraRoundKeys = [b]")

    def test_edited_source_keeps_captions_and_accents_bound(self):
        source = 'scene\n// riffglass.words/1 {"id":"' + 'a' * 64 + '","accents":[[5,0]],"captions":true}\n'
        first = without_editor_id(source)
        self.assertEqual(first, without_editor_id(source.replace('a' * 64, 'b' * 64)))
        for key in ("scene", "true", "[5,0]"):
            self.assertNotEqual(first, without_editor_id(source.replace(key, "changed")))

    def test_only_distribute_crown_exposure_within_one_vowel(self):
        a = baseline(False)
        a["samples"]["crownsPx"] = np.zeros(120)
        a["samples"]["crownsPx"][16] = 80
        b = dict(deepcopy(a), singleExposure=[], shortVowels=True, fixedProgramSha256="different")
        b["samples"]["crownsPx"][16:18] = [10, 20]
        self.assertEqual(compare_vowel(a, b)["crownsPx"]["change"], -70)
        b["samples"]["crownsPx"][17] = 0
        with self.assertRaisesRegex(ValueError, "two smaller"):
            compare_vowel(a, b)
        b["samples"]["crownsPx"][17:19] = [15, 1]
        with self.assertRaisesRegex(ValueError, "outside"):
            compare_vowel(a, b)

    def test_no_extra_single_exposures_or_changed_seals(self):
        self.assertEqual(single_exposure([5, 0, 7, 0, 2, 5, 0, 6]), [2])
        a, b = baseline(False), baseline(True)
        self.assertEqual(compare_motion(a, b)["round"]["frame"], 1)
        for key in ("fixedProgramSha256", "models", "alignmentSha256", "wavSha256"):
            bad = deepcopy(b)
            bad[key] = "changed"
            with self.assertRaisesRegex(ValueError, key):
                compare_motion(a, bad)
        with self.assertRaisesRegex(ValueError, "one-frame"):
            compare_motion(a, dict(b, singleExposure=[16, 53]))
        b["samples"]["wide"][0] = 1
        with self.assertRaisesRegex(ValueError, "full seal"):
            compare_motion(a, b)
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            matrix({})


if __name__ == "__main__":
    unittest.main()
