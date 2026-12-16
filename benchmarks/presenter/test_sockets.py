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
                    head, poses["blink"], poses["cheek"], actor=actor, camera=lens.eye, lift="cheek"
                )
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
        spacing, width, slant = spans["ines"] - spans["mira"]
        self.assertGreater(spacing, 3)
        self.assertLess(width, -1)
        self.assertLess(slant, -0.95)


if __name__ == "__main__":
    unittest.main()
