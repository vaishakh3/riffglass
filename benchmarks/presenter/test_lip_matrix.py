"""Small geometric and pairing checks for the optional SDK matrix."""

from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
from io import StringIO
from itertools import product
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np

import check_lip_timing as timing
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


class FittedMatrixTests(unittest.TestCase):
    @staticmethod
    def row(actor, camera, line, trial):
        data = baseline(trial)
        data.update(
            identity=dict(id=actor, sha256=actor), camera=camera, line=timing.LINES[line]["line"],
            take=(actor + camera + line + str(trial)), glance=line == "pause", shortVowels=True,
            labiodental=dict(pitch=-10) if line == "bilabials" else None,
            models=dict(eyes=camera, face=actor), geometry=dict(postRigNeutralSha256=actor),
            alignmentSha256=line, stereoPcmSha256=line,
            maxTargetErrorDeg=1.5, minBlinkReductionPct=99, peakKeys=123,
            seek=dict(evaluations=10, maxSdkAxisErrorMm=.001, maxWeightError=.0001),
        )
        data["performance"].update(mouthTrackSha256=line, tonguePeaks=[23])
        data["samples"].update(crownsPx=np.zeros(120))
        return data

    def test_identity_and_calibration_match_in_both_timing_variants(self):
        actors = {"mara": "mara", "nari": "nari"}
        rows = {k: self.row(*k, False) for k in product(actors, ("phone", "studio"), timing.LINES)}
        matrix(rows, actors)
        key = ("mara", "phone", "bilabials")
        a, b = rows[key], self.row(*key, True)
        compare_motion(a, b, short_vowels=True)
        for field in ("identity", "labiodental", "shortVowels"):
            with self.assertRaises(ValueError):
                compare_motion(a, dict(b, **{field: None}), short_vowels=True)
        with self.assertRaisesRegex(ValueError, "Wrong fitted identity"):
            matrix(rows, dict(actors, mara="unrelated"))
        for k, row in rows.items():
            row["geometry"]["postRigNeutralSha256"] = "same"
        with self.assertRaisesRegex(ValueError, "Repeated fitted geometry"):
            matrix(rows, actors)

    def test_checked_resume_after_interruption(self):
        def generate(folder, **kwargs):
            folder.mkdir()
            for suffix in ("wav", "json"):
                (folder / ("speech." + suffix)).write_text(kwargs["line"])

        def run_take(out, recording, actor, camera, *, trial, identity, short_vowels, still):
            self.assertEqual(identity.name, actor)
            self.assertTrue(short_vowels)
            self.assertEqual(still[1], timing.REVIEW[recording.name])
            invoked.append((actor, camera, recording.name, trial))
            if len(invoked) == 3:
                raise OSError("interrupted")
            data = self.row(actor, camera, recording.name, trial)
            data.update(wavSha256=timing.digest(recording / "speech.wav"),
                        alignmentSha256=timing.digest(recording / "speech.json"))
            return data, [np.zeros((168, 288), dtype=np.uint8)] * 120

        def resources(folder, actor):
            return (dict(sha256=actor),)

        invoked = []
        with TemporaryDirectory() as tmp, redirect_stdout(StringIO()), redirect_stderr(StringIO()), \
                patch.object(timing, "run_take", run_take), patch.object(timing, "generate", generate), \
                patch.object(timing, "fitted_tools", return_value="sdk"), \
                patch("portrait.asset.resources", resources):
            portraits = [Path(tmp) / actor for actor in ("mara", "nari")]
            for folder in portraits:
                folder.mkdir()
                (folder / "identity.json").write_text(json.dumps(dict(id=folder.name)))
            out = Path(tmp) / "results"

            def run():
                timing.check_fitted(out, portraits, stills=True)

            with self.assertRaisesRegex(OSError, "interrupted"):
                run()
            self.assertEqual(len(list(out.rglob("pair.json"))), 1)
            self.assertFalse(list(out.rglob("results.json")))
            run()
            self.assertEqual(len(invoked), 25)
            self.assertEqual(len(set(invoked)), 24)
            report, = out.rglob("results.json")
            result = json.loads(report.read_bytes())
            self.assertEqual(len(result["pairs"]), 12)
            self.assertEqual(result["totals"]["frames"], 2880)
            self.assertEqual(result["totals"]["seekEvaluations"], 240)
            run()
            self.assertEqual(len(invoked), 25)
            (out / result["pairs"][0]["directory"] / "depth.png").write_bytes(b"edited")
            with self.assertRaisesRegex(ValueError, "Changed lip-pairs cache"):
                run()


if __name__ == "__main__":
    unittest.main()
