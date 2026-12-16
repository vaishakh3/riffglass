"""Check optional portrait proportions without generating maps or rendering."""

import unittest
from unittest.mock import patch

import numpy as np

from affect import split_smile
from cast import CAST
from complexion import face
from costume import _throat
from head import SOURCE, expressions, neutral
from inhale import add_inhale
from proportions import fit_neck, sculpt
from structure import sculpt as structure
from test_structure import _fit as scalp_samples


def _targets(head):
    shapes = expressions(head)
    split = split_smile(head, shapes, SOURCE)
    return dict(rest=head, **shapes, corners=split["smile"], cheek=split["cheek"])


def _cross(p, tri):
    a, b, c = p[tri].transpose(1, 0, 2)
    return np.cross(b - a, c - a)


class ProportionsTests(unittest.TestCase):
    def test_speaking_and_contacts(self):
        fixed = {882, 521, 524, 436, 7196, 558, 575, 592, 11711, 5096}
        for key in ("r-eye", "l-eye", "mouth", "neck"):
            fixed.update(i for row in SOURCE["rings"].get(key, ()) for i in row)
            fixed.update(i for f in SOURCE["regions"][key] for i, _ in SOURCE["f"][f])
        spans = {}
        for name, actor in CAST.items():
            with self.subTest(performer=name):
                before = structure(neutral(actor=actor, refine=True), SOURCE, name)
                saved = np.array(list(before.values()))
                after = sculpt(before, SOURCE, name)
                self.assertEqual(list(before), list(after))
                np.testing.assert_array_equal(saved, list(before.values()))
                np.testing.assert_array_equal(scalp_samples(before), scalp_samples(after))
                shift = np.linalg.norm(np.array(list(after.values())) - saved, axis=1) * 100
                self.assertGreater(shift.max(), 2)
                self.assertLess(shift.max(), 6)
                spans[name] = 100 * (after[7598][0] - after[896][0])
                ids = {i: n for n, i in enumerate(before)}
                stay = [ids[i] for i in fixed]
                quads = np.array([[ids[i] for i, _ in q] for q in SOURCE["f"]])
                tri = quads[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
                a, b = _targets(before), _targets(after)
                for key in a:
                    with self.subTest(shape=key):
                        p, q = (np.array([h[key][i] for i in before]) for h in (a, b))
                        np.testing.assert_array_equal(p[stay], q[stay])
                        n, m = _cross(p, tri), _cross(q, tri)
                        u, v = np.linalg.norm(n, axis=1), np.linalg.norm(m, axis=1)
                        self.assertGreater(((n * m).sum(axis=1) / (u * v)).min(), 0.9)
                        self.assertGreater((v / u).min(), 0.75)
                        self.assertLess((v / u).max(), 1.4)
        self.assertGreater(spans["ines"] - spans["mira"], 8)

    @patch("complexion.paint", return_value=(None, None, None))
    def test_neck_seam_and_chart(self, _paint):
        for name, actor in CAST.items():
            with self.subTest(performer=name):
                base = structure(neutral(actor=actor), SOURCE, name)
                head = sculpt(base, SOURCE, name)
                upper = next(p for p in face(head, {}, actor=actor) if p["name"] == "Neck")
                (lower,) = add_inhale([_throat(head, SOURCE["neck"], actor.skin)])
                # Locate the shared cut before moving it, including the extra UV column.
                edge = lower["positions"][: len(SOURCE["neck"]) + 1]
                nearest = np.linalg.norm(edge[:, None] - upper["positions"], axis=2).argmin(axis=1)
                top, bottom = fit_neck([upper, lower], name)
                for original, moved in ((upper, top), (lower, bottom)):
                    np.testing.assert_array_equal(original["uv"], moved["uv"])
                    np.testing.assert_array_equal(original["triangles"], moved["triangles"])
                    np.testing.assert_allclose(np.linalg.norm(moved["normals"], axis=1), 1, atol=1e-6)
                for key in ("positions", "normals"):
                    np.testing.assert_allclose(top[key][nearest], bottom[key][: len(edge)], rtol=0, atol=1e-10)
                np.testing.assert_array_equal(bottom["positions"], bottom["poses"]["inhale"])
                p, q = lower["positions"], bottom["positions"]
                ring = (p[:, 1] > 5.885) & (p[:, 1] < 5.93)
                self.assertGreater(np.ptp(q[ring, 0]) - np.ptp(p[ring, 0]), 0.05)
                self.assertGreater((q - p)[ring, 1].mean(), 0.06)
                self.assertLess(top["positions"][nearest, 1].max(), 6.26)


if __name__ == "__main__":
    unittest.main()
