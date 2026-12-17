"""Exercise the optional nasal fit against the three adult development portraits."""

from copy import deepcopy
import json
from pathlib import Path
import unittest

import numpy as np
from PIL import Image, ImageDraw

import rig
from alar_roll import OPENINGS, protected_vertices
from complexion import _lining
from head import SOURCE
from portrait import alar, source
from portrait.diagnostics import geometry
from portrait.fit import ANCHORS, fit
from portrait.texture import _cross, _raster
from test_alar_roll import _aperture
from test_nasal_shape import _normals


def _visible_overlap(xy, depth, tri, lining, traces):
    """Compare the two visible linings with the hand traces left out of registration."""
    # Bound the crop to the development traces plus 24 source pixels.
    pts = np.vstack(traces)
    origin = pts.min(axis=0) - 24
    size = 3 * (pts.max(axis=0) - origin + 25)
    ink = Image.new("L", tuple(size.astype(int)))
    for i, path in enumerate(traces, 1):
        points = np.rint((np.asarray(path) - origin) * 3).astype(int)
        ImageDraw.Draw(ink).polygon(list(map(tuple, points)), fill=i)

    uv = (xy - origin) * 3
    a, b, c = uv[tri].transpose(1, 0, 2)
    front = _cross(b - a, c - a) < 0
    surface = tri[front]
    # Label only triangles fully within each inner margin. A mesh-wide
    # reciprocal depth buffer rejects the parts hidden by the rim.
    label = lining[front]
    trace = np.asarray(ink)
    near = np.zeros(trace.shape)
    seen = np.zeros_like(trace)
    for x, y, i, weights in _raster(uv, surface, trace.shape):
        d = (weights / depth[surface[i]]).sum(1)
        np.maximum.at(near, (y, x), d)
        keep = d == near[y, x]
        seen[y[keep], x[keep]] = label[i[keep]]
    return np.array([
        np.count_nonzero((seen == i) & (trace == i)) / np.count_nonzero((seen == i) | (trace == i))
        for i in (1, 2)
    ])


class AlarFit(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.head, cls.basis = rig.template(
            "mira", {}, refine=True, mandible=True, nasal_shape=True, alar_roll=True,
            smile_shape=True, sockets=True, chin_shape=True, incisor_contours=True,
            portrait_map=True, independent_cheeks=True,
        )
        cls.index = {i: j for j, i in enumerate(cls.head)}
        cls.donor = np.asarray(list(cls.head.values())) * 100
        cls.quads = np.array([[cls.index[i] for i, _ in row] for row in SOURCE["f"]])
        cls.tri = cls.quads[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
        ring = np.array(_lining(cls.head))[cls.tri].all(axis=1)
        cls.labels = np.where(ring, 1 + (cls.donor[cls.tri, 0].mean(axis=1) > 0), 0)
        cls.held = [cls.index[i] for i in protected_vertices(SOURCE)]
        cls.rims = np.array([[cls.index[i] for i in row] for row in OPENINGS])

    @staticmethod
    def annotation(name):
        path = Path(source.__file__).resolve().parent / "fixtures" / name / "landmarks.json"
        return json.loads(path.read_text(encoding="utf-8"))

    def test_paired_fits(self):
        np.testing.assert_array_equal(np.bincount(self.labels)[1:], [46, 46])
        for name in ("mara", "nari", "simone"):
            with self.subTest(identity=name):
                ann = self.annotation(name)
                old = fit(self.head, self.basis, SOURCE, ann)
                report = {}
                trial = fit(self.head, self.basis, SOURCE, ann, alar_report=report)
                self.assertEqual(report["fraction"], 1)
                self.assertTrue(0 < report["maxShiftMm"] <= 2)
                np.testing.assert_array_equal(old[5], trial[5])  # camera and upstream controls
                np.testing.assert_array_equal(old[-1][2], trial[-1][2])  # all outline probes
                for group in ("fit", "hold"):
                    rows = [i for i, k in enumerate(ANCHORS) if ann["points"][k]["set"] == group]
                    before, after = [
                        np.linalg.norm(result[-1][1][rows], axis=1).mean() for result in (old, trial)
                    ]
                    self.assertLess(after, before)
                overlap = [
                    _visible_overlap(*item[-1][-2:], self.tri, self.labels, ann["contours"]["nostrils"])
                    for item in (old, trial)
                ]
                self.assertTrue((overlap[1] > overlap[0]).all(), overlap)
                self.check_shapes(old, trial)

    def check_shapes(self, old, trial):
        self.assertEqual(list(trial[1]), list(self.basis))
        delta = 100 * (np.asarray(list(trial[0].values())) - np.asarray(list(old[0].values())))
        np.testing.assert_array_equal(delta[self.held], 0)
        np.testing.assert_array_equal(delta[:, 2], 0)
        for key in ("neutral", *self.basis):
            with self.subTest(pose=key):
                before, after = [v[0] if key == "neutral" else v[1][key] for v in (old, trial)]
                geometry((self.head if key == "neutral" else self.basis[key], after), SOURCE)
                a, b = [100 * np.asarray(list(shape.values())) for shape in (before, after)]
                np.testing.assert_allclose(b - a, delta, atol=1e-10, rtol=0)
                n, u = _normals(a, self.tri)
                m, v = _normals(b, self.tri)
                self.assertGreater((n * m).sum(axis=1).min(), 0.93)
                self.assertGreater((v / u).min(), 0.60)
                self.assertLess((v / u).max(), 1.50)
                previous, _ = _aperture(a[self.rims])
                area, chord = _aperture(b[self.rims])
                self.assertTrue(np.all(abs(area / previous - 1) < 0.05))
                self.assertGreater(chord.min(), 4.5)

    def test_observation_guards(self):
        ann = self.annotation("mara")
        head, poses, camera = fit(self.head, self.basis, SOURCE, ann)[:3]
        start = np.array([list(shape.values()) for shape in (head, *poses.values())]) * 100

        def refine(points):
            vertices = start.copy()
            info = alar.refine(vertices, self.donor, self.index, SOURCE, camera, points)
            return vertices, info

        expected, controls = refine(ann["points"])
        changed = deepcopy(ann["points"])
        for mark in changed.values():
            if mark["set"] == "hold":
                mark["xy"] = [0, 0]
        actual, report = refine(changed)
        self.assertEqual(controls, report)
        np.testing.assert_array_equal(expected, actual)
        for name, key, bad in [
            ("rightWing", "visible", False),
            ("leftNostril", "set", "hold"),
            ("rightNostril", "confidence", 0.3),
            ("leftWing", "xy", [0, 0]),
        ]:
            with self.subTest(mark=name, field=key):
                points = deepcopy(ann["points"])
                points[name][key] = bad
                vertices, skipped = refine(points)
                self.assertIn("skipped", skipped)
                np.testing.assert_array_equal(vertices, start)

    def test_guard_checks_each_pose(self):
        quad = np.array([[0, 1, 2, 3]])
        mesh = np.array([[[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.]]])
        delta = np.zeros_like(mesh[0])
        delta[[1, 2], 0] = -0.3
        self.assertEqual(alar._fraction(mesh, delta, quad), 1.0)
        pinched = np.concatenate((mesh, mesh * 0.25))
        self.assertEqual(alar._fraction(pinched, delta, quad), 0.25)
        self.assertEqual(alar._fraction(pinched, delta * 2, quad), 0.0)


if __name__ == "__main__":
    unittest.main()
