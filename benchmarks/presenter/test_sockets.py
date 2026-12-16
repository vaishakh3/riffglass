"""Verify socket placement on the editable head without the texture atlases or Blender."""

import unittest
from unittest.mock import patch

import numpy as np

import handheld
from affect import split_smile
from brows import bind, guide
from cast import CAST, PHONE, STUDIO
from complexion import face
from cues import cues, thought_glance
from eye_check import check_eyes
from eyes import _Cornea, eyes
from head import SOURCE, expressions, neutral
from lid_rings import SEAMS
from mandible import sculpt as jaw
from proportions import sculpt as balance
from sockets import fit
from structure import sculpt as structure
from test_cues import OTHER
from test_structure import _fit as scalp_samples


def _points(shape, ids):
    return np.array([shape[i] for i in ids])


def _posed(part, blink, cheek):
    base = part["positions"]

    def delta(key):
        return part["poses"].get(key, base) - base

    return 100 * (base + blink * delta("blink") + cheek * delta("cheek"))


def _front(triangles, samples):
    """Nearest skin in +Z at each globe sample, including overlapping folds."""
    xy = samples[:, :2]
    lo, hi = triangles[:, :, :2].min(1), triangles[:, :, :2].max(1)
    near = (lo <= xy.max(0)).all(1) & (hi >= xy.min(0)).all(1)
    x, y = xy.T[:, :, None]
    left, bottom = lo[near].T
    right, top = hi[near].T
    i, j = np.nonzero((left <= x) & (x <= right) & (bottom <= y) & (y <= top))
    a, b, c = triangles[near][j].transpose(1, 0, 2)
    e, f = b - a, c - a
    x, y = (xy[i] - a[:, :2]).T
    det = e[:, 0] * f[:, 1] - e[:, 1] * f[:, 0]
    with np.errstate(divide="ignore", invalid="ignore"):
        u = (x * f[:, 1] - y * f[:, 0]) / det
        v = (y * e[:, 0] - x * e[:, 1]) / det
    hit = (u >= 0) & (v >= 0) & (u + v <= 1)
    z = a[:, 2] + u * e[:, 2] + v * f[:, 2]
    depth = np.full(len(samples), -np.inf)
    np.maximum.at(depth, i[hit], z[hit])
    return depth


def _check_winding(before, after, triangles):
    def normal(parts):
        a, b, c = parts[triangles].transpose(1, 0, 2)
        n = np.cross(b - a, c - a)
        size = np.linalg.norm(n, axis=1)
        return n / size[:, None], size

    old, scale = normal(before)
    new, area = normal(after)
    return (old * new).sum(1).min(), (area / scale).min(), (area / scale).max()


class SocketsTest(unittest.TestCase):
    def test_unknown_identity(self):
        with self.assertRaisesRegex(ValueError, "presenter"):
            fit({}, {}, {}, "unknown")

    def check_surface(self, actor, before, head, shapes, poses):
        # The adjacent quads also contribute to the normals at each follicle.
        keys = sorted(head)
        index = {i: n for n, i in enumerate(keys)}
        quads = np.array([[index[i] for i, _ in q] for q in SOURCE["f"]])
        old, new = _points(before, keys), _points(head, keys)
        rng = np.random.default_rng(53411)
        for side in (-1, 1):
            xy, *_ = guide(side, rng, actor)
            triangles, _ = bind(old, quads, xy)
            support = quads[np.isin(quads, triangles).any(1)]
            np.testing.assert_array_equal(old[support], new[support])
            np.testing.assert_array_equal(
                _points(shapes["brow"], keys)[support], _points(poses["brow"], keys)[support]
            )

        stay = set(SOURCE["neck"]) | {558, 575, 592}
        stay.update(i for ring in SOURCE["rings"]["mouth"] for i in ring)
        np.testing.assert_array_equal(scalp_samples(before), scalp_samples(head))
        for k in poses:
            np.testing.assert_array_equal(_points(shapes[k], stay), _points(poses[k], stay))
        changed = (new != old).any(axis=1)
        touched = quads[changed[quads].any(1)]
        tri = touched[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
        self.assertGreater(changed.sum(), 500)
        self.assertLess(np.linalg.norm(old - new, axis=1).max() * 100, 2.1)

        # Exercise simultaneous independent cheek lift and blink at the
        # intermediate poses as well as both ends of each control.
        def deltas(h, p):
            return [_points(p[k], keys) - h for k in ("blink", "cheek")]

        x, y = deltas(old, shapes)
        u, v = deltas(new, poses)
        for blink in np.linspace(0, 1, 7):
            for cheek in np.linspace(0, 1, 7):
                p = old + blink * x + cheek * y
                q = new + blink * u + cheek * v
                cosine, lo, hi = _check_winding(p, q, tri)
                self.assertGreater(cosine, 0.87)
                self.assertGreater(lo, 0.53)
                self.assertLess(hi, 1.42)

    def check_coverage(self, head, poses, skin, parts):
        # A pupil can pass gaze and blink checks while the hidden sclera
        # pokes through the skin as a second sliver above the upper lid.
        for blink, cheek in ((0, 0), (0.5, 0.65), (1, 0.2)):
            triangles = np.concatenate(
                [_posed(p, blink, cheek)[p["triangles"]] for p in skin]
            )
            for rows, tag in zip(SEAMS, ("EyeR", "EyeL")):
                globe = _posed(next(p for p in parts if p["name"] == tag), blink, cheek)
                x, y, z = globe.T
                face = _front(triangles, globe)

                def height(row):
                    base = _points(head, row)
                    p = base + blink * (_points(poses["blink"], row) - base)
                    p += cheek * (_points(poses["cheek"], row) - base)
                    rim = 100 * p[p[:, 0].argsort()]
                    return np.interp(x, rim[:, 0], rim[:, 1])

                # The wet rim is three-dimensional. Keep a 1 mm margin
                # around the moving aperture until the lids fully close.
                top, bottom = map(height, rows[:2])
                outside = (y > top + 1) | (y < bottom - 1) | (blink == 1)
                self.assertLess((z - face)[outside].max(), 0)
                if blink < 1:
                    self.assertTrue(np.any(z > face))

    def check_eyes(self, actor, head, poses, combined):
        # Exercise the real UV split, globes and both rows of native lashes.
        with patch("complexion.paint", return_value=(None, None, None)):
            skin = face(head, poses, actor=actor)
        # Every copy of a lid landmark has identical movement across cuts.
        ids = sorted({i for eye in SEAMS for row in eye for i in row})
        np.testing.assert_allclose(_points(poses["cheek"], ids), _points(combined, ids), atol=1e-12)
        np.testing.assert_allclose(_points(poses["smile"], ids), _points(head, ids), atol=1e-12)
        # The waterline landmarks lie within one chart. The first
        # socket ring is shared by the face and the recessed skin.
        split = {i for side in ("r-eye", "l-eye") for i in SOURCE["rings"][side][0]}
        ids = sorted(set(ids) | split)
        positions = {tuple(head[i]): i for i in ids}
        copies = []
        for part in skin:
            ix = [n for n, xyz in enumerate(part["positions"]) if tuple(xyz) in positions]
            originals = [positions[tuple(part["positions"][j])] for j in ix]
            copies.extend(originals)
            if ix:
                for k in ("cheek", "blink"):
                    xyz = part["poses"].get(k, part["positions"])[ix]
                    np.testing.assert_array_equal(xyz, _points(poses[k], originals))
        self.assertEqual(set(copies), set(ids))
        self.assertEqual({i for i in copies if copies.count(i) == 2}, split)
        for lens in (STUDIO, PHONE):
            plan = thought_glance(OTHER) if lens == PHONE else None
            tracks = cues(OTHER, conversational=bool(plan), glance=plan, independent_cheeks=True)
            camera = lens.eye
            if plan:
                movement = handheld.path(tracks, actor.seed)
                tracks = handheld.follow(tracks, movement)
                camera = handheld.lenses(movement)
            with patch.object(_Cornea, "texture", return_value=None):
                parts = eyes(
                    head,
                    poses["blink"],
                    poses["cheek"],
                    actor=actor,
                    camera=lens.eye,
                    lift="cheek",
                    sockets=True,
                )
            self.check_coverage(head, poses, skin, parts)
            report = check_eyes(
                head, poses, tracks, dict(face=skin, eyes=parts), camera=camera, glance=plan
            )
            for eye in ("EyeL", "EyeR"):
                scores = report["eyeGeometry"][eye]
                self.assertEqual(len(scores["blinks"]), 2)
                self.assertLessEqual(scores["maxGazeErrorDegrees"], 2)
                if plan:
                    self.assertGreater(scores["maxLensOffsetDegrees"], 4)
            for p in parts:
                if p["name"].startswith(("EyeUpper", "EyeLower")):
                    self.assertEqual(set(p["poses"]), {"blink", "cheek"})
                    self.assertTrue(np.isfinite(p["positions"]).all())

    def test_spacing_surface_and_blinks(self):
        spans = {}
        for name, actor in CAST.items():
            with self.subTest(performer=name):
                base = structure(neutral(actor=actor, refine=True), SOURCE, name)
                old = jaw(balance(base, SOURCE, name), SOURCE, name)
                full = expressions(old)
                before = split_smile(old, full, SOURCE)
                saved = _points(old, old)
                head, targets = fit(old, full, SOURCE, name)
                poses = split_smile(head, targets, SOURCE)
                np.testing.assert_array_equal(_points(old, old), saved)
                self.assertEqual(list(head), list(old))
                self.check_surface(actor, old, head, before, poses)
                self.check_eyes(actor, head, poses, targets["smile"])
                inner, outer = (_points(head, [rows[0][k] for rows in SEAMS]) for k in (0, -1))
                spans[name] = 100 * np.array(
                    [
                        np.ptp(inner[:, 0]),
                        abs(outer[:, 0] - inner[:, 0]).mean(),
                        (outer - inner)[:, 1].mean(),
                    ]
                )
        if len(spans) != 2:  # Each failed subtest already reports the underlying defect.
            return
        spacing, width, slant = spans["ines"] - spans["mira"]
        self.assertGreater(spacing, 3)
        self.assertLess(width, -1)
        self.assertLess(slant, -0.95)


if __name__ == "__main__":
    unittest.main()
