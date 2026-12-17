"""A fitted ear remains a static part of each speaking head."""

from copy import deepcopy
from pathlib import Path
import unittest
from unittest.mock import patch

import numpy as np

from head import SOURCE
from portrait import helix, source
from portrait.diagnostics import geometry
from portrait.fit import ANCHORS, fit, project
from rig import template
from test_nasal_shape import _normals
from test_structure import _fit as scalp


class HelixFit(unittest.TestCase):
    def test_cli_opt_in(self):
        import reconstruct

        for args in ([], ["--fit-helix"]):
            argv = ["reconstruct.py", "photo.png", "marks.json", "asset", *args]
            with patch("sys.argv", argv), patch("builtins.print"), patch.object(
                reconstruct, "bake", return_value={}
            ) as bake:
                reconstruct.main()
            self.assertEqual(bake.call_args.kwargs["fit_helix"], bool(args))

    def test_exposed_rims(self):
        head, basis = template(
            "mira", {}, refine=True, mandible=True, nasal_shape=True, alar_roll=True,
            smile_shape=True, sockets=True, chin_shape=True, incisor_contours=True,
            portrait_map=True, independent_cheeks=True,
        )
        self.keys = list(head)
        self.index = {key: i for i, key in enumerate(self.keys)}
        quads = np.array([[self.index[i] for i, _ in face] for face in SOURCE["f"]])
        self.tri = quads[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)

        # Record the actual upstream mesh in the same fit, before the optional step.
        original = helix.refine

        def capture(meshes, *args):
            self.before = meshes.copy()
            self.donor = args[0]
            return original(meshes, *args)

        for actor in ("mara", "nari", "simone"):
            with self.subTest(actor=actor):
                root = Path(source.__file__).parent / "fixtures" / actor
                pixels, _, ann = source.load(root / (actor + ".png"), root / "landmarks.json")
                report = {}
                with patch.object(helix, "refine", capture):
                    neutral, poses, camera = fit(
                        head, basis, SOURCE, ann, helix_pixels=pixels, helix_report=report
                    )[:3]
                self.assertEqual(list(poses), list(basis))
                for side in ("right", "left"):
                    stats = report[side]
                    self.assertTrue(0 < stats["liftMm"] <= 3.8)
                    self.assertEqual(stats["fit"]["columns"], 4)
                    held = stats["hold"]
                    self.assertEqual(held["columns"], 4)
                    self.assertLess(held["afterPx"], 0.6 * held["beforePx"])
                for before, donor, result in zip(
                    self.before, [head, *basis.values()], [neutral, *poses.values()], strict=True
                ):
                    geometry((donor, result), SOURCE)
                    after = 100 * np.array([result[i] for i in self.keys])
                    # Use the neutral displacement in all eight expression poses.
                    if donor is head:
                        delta = after - before
                        self.check_contour(before, after, camera)
                        self.check_controls(pixels, camera, ann["points"], after)
                    np.testing.assert_allclose(after - before, delta, atol=1e-10, rtol=0)
                    n, a = _normals(before, self.tri)
                    m, b = _normals(after, self.tri)
                    self.assertGreater((n * m).sum(1).min(), 0.90)
                    self.assertGreater((b / a).min(), 0.65)
                    self.assertLess((b / a).max(), 1.60)

    def check_contour(self, before, after, camera):
        shift = after - before
        ids = np.asarray(self.keys)
        ear = ((5414 <= ids) & (ids <= 5769)) | ((12013 <= ids) & (ids <= 12366))
        fixed = set(SOURCE["neck"]) | {i for group in ANCHORS.values() for i in group}
        np.testing.assert_allclose(shift[~ear], 0, atol=1e-10)
        np.testing.assert_allclose(shift[[self.index[i] for i in fixed]], 0, atol=1e-10)
        np.testing.assert_allclose(shift[:, [0, 2]], 0, atol=1e-10)
        self.assertGreaterEqual(shift[:, 1].min(), -1e-10)
        self.assertLessEqual(shift[:, 1].max(), 3.8 + 1e-10)
        np.testing.assert_allclose(
            scalp(dict(zip(self.keys, before / 100))), scalp(dict(zip(self.keys, after / 100))),
            rtol=0, atol=1e-13,
        )
        for yaw in np.deg2rad([-15, 0, 15]):
            c, s = np.cos(yaw), np.sin(yaw)
            view = {**camera, "R": camera["R"] @ [[c, 0, s], [0, 1, 0], [-s, 0, c]]}
            for crest, last in ((5414, 5769), (12013, 12366)):
                side = (ids >= crest) & (ids <= last)
                tri = self.tri[side[self.tri].all(1)]
                edges = np.column_stack((tri.ravel(), np.roll(tri, -1, axis=1).ravel()))
                turns = []
                for mesh in (before, after):
                    uv, depth = project(mesh, view)
                    top = self.index[crest]
                    step = camera["f"] / (2000 * depth[top])
                    cols = uv[top, 0] + np.array([-step, 0, step])
                    trace = helix._height(uv, edges, cols)
                    self.assertLess(np.max(abs(trace - uv[top, 1])), 5 * step)
                    turns.append(abs(np.diff(np.rad2deg(np.arctan(np.diff(trace) / step)))[0]))
                self.assertLess(turns[1], 90)
                self.assertLess(turns[1] - turns[0], 20)

    def check_controls(self, pixels, camera, marks, expected):
        def run(rgb, annotations):
            meshes = self.before.copy()
            report = helix.refine(meshes, self.donor, self.keys, SOURCE, camera, annotations, rgb)
            return meshes, report

        # Erasing only the held columns must disable their scores without changing the shape.
        test = pixels.copy()
        uv, depth = project(self.before[0], camera)
        for sign, crest in ((-1, 5414), (1, 12013)):
            top = self.index[crest]
            step = camera["f"] / (1000 * depth[top])
            test[:, np.rint(uv[top, 0] - sign * step * np.arange(-0.5, 3, 1)).astype(int)] = 0
        meshes, report = run(test, marks)
        np.testing.assert_allclose(meshes[0], expected, atol=1e-10, rtol=0)
        for side in ("left", "right"):
            self.assertEqual(report[side]["hold"], {"columns": 0})

        masked = deepcopy(marks)
        masked["rightEar"]["visible"] = False
        masked["leftLobe"]["set"] = "hold"
        for image, points in ((pixels, masked), (np.zeros_like(pixels), marks)):
            meshes, report = run(image, points)
            np.testing.assert_array_equal(meshes, self.before)
            for side in ("left", "right"):
                self.assertIn("skipped", report[side])
