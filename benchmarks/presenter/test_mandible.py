"""Check jaw support, expression anchors, winding and the shared neck cut."""

import unittest
from unittest.mock import patch

import numpy as np

from cast import CAST
from complexion import face
from costume import _throat
from head import SOURCE, neutral
from inhale import add_inhale
from mandible import neck, sculpt
from proportions import fit_neck, sculpt as balance
from structure import sculpt as structure
from test_proportions import _cross, _targets
from test_structure import _fit as scalp_samples
from throat import _section, _unit


def _profiles(points, edges):
    # Intersect skin edges with transverse planes. View the outside of
    # each cheek in perspective from two obliques on the opposite side.
    a, b = (100 * points[edges]).transpose(1, 0, 2)
    theta = np.radians([25, 35, 145, 155])
    c, s = np.cos(theta), np.sin(theta)
    rows = []
    for height in range(649, 689, 4):
        take = (a[:, 1] > height) != (b[:, 1] > height)
        p, d = a[take], b[take] - a[take]
        p += d * ((height - p[:, 1]) / d[:, 1])[:, None]
        x, z = p[:, 0:1], p[:, 2:3] - 75
        width = (c * x + s * z) / (1 - (c * z - s * x) / 725)
        rows.append(width.max(axis=0))
    return np.array(rows)


def _heads(name, actor):
    before = balance(structure(neutral(actor=actor, refine=True), SOURCE, name), SOURCE, name)
    return before, sculpt(before, SOURCE, name)


class MandibleTests(unittest.TestCase):
    def test_face_and_articulation(self):
        widths, heights = {}, {}
        fixed = {882, 521, 524, 436, 7196, 558, 575, 592, 11711, 5096}
        fixed.update(SOURCE["neck"])
        for key in ("mouth", "r-eye", "l-eye"):
            fixed.update(i for f in SOURCE["regions"][key] for i, _ in SOURCE["f"][f])
            fixed.update(i for ring in SOURCE["rings"].get(key, ()) for i in ring)
        for name, actor in CAST.items():
            with self.subTest(performer=name):
                before, after = _heads(name, actor)
                self.assertEqual(list(before), list(after))
                np.testing.assert_array_equal(scalp_samples(before), scalp_samples(after))
                order = {i: j for j, i in enumerate(before)}
                quads = np.array([[order[i] for i, _ in quad] for quad in SOURCE["f"]])
                tri = quads[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
                skin = quads[SOURCE["regions"]["skin"]]
                edges = np.stack([skin, np.roll(skin, -1, axis=1)], axis=-1).reshape(-1, 2)
                hold = [order[i] for i in fixed]
                hold.extend(
                    order[i]
                    for i, (x, y, z) in before.items()
                    if abs(x) <= 0.66 and 6.84 < y < 7.28 and z < 0.69
                )
                widths[name] = 100 * (after[7598][0] - after[896][0])
                heights[name] = 100 * (after[521][1] - after[5297][1])
                a, b = _targets(before), _targets(after)
                for tag in a:
                    with self.subTest(pose=tag):
                        p, q = (np.array(list(h[tag].values())) for h in (a, b))
                        np.testing.assert_array_equal(p[hold], q[hold])
                        n, m = _cross(p, tri), _cross(q, tri)
                        u, v = np.linalg.norm(n, axis=1), np.linalg.norm(m, axis=1)
                        self.assertGreater(((n * m).sum(axis=1) / (u * v)).min(), 0.94)
                        self.assertGreater((v / u).min(), 0.78)
                        self.assertLess((v / u).max(), 1.32)
                        if tag in ("rest", "open", "smile", "wide"):
                            old, new = _profiles(p, edges), _profiles(q, edges)
                            self.assertGreater((new - old).min(), 0.35)
                            self.assertLess((new - old).max(), 4.4)
                            self.assertGreater(np.diff(new, axis=0).min(), -0.15)
        self.assertGreater(widths["ines"] - widths["mira"], 7.5)
        self.assertGreater(heights["mira"] - heights["ines"], 2)

    @patch("complexion.paint", return_value=(None, None, None))
    def test_neck_transition_and_seam(self, _paint):
        for name, actor in CAST.items():
            with self.subTest(performer=name):
                _, head = _heads(name, actor)
                upper = next(p for p in face(head, {}, actor=actor) if p["name"] == "Neck")
                (lower,) = add_inhale([_throat(head, SOURCE["neck"], actor.skin)])
                edge = lower["positions"][: len(SOURCE["neck"]) + 1]
                top = upper["positions"]
                seam = np.linalg.norm(edge[:, None] - top, axis=2).argmin(axis=1)
                a, b = fit_neck([neck(upper), neck(lower)], name)
                for key in ("positions", "normals"):
                    np.testing.assert_allclose(a[key][seam], b[key][: len(edge)], rtol=0, atol=1e-10)
                for old, new in ((upper, a), (lower, b)):
                    np.testing.assert_array_equal(old["uv"], new["uv"])
                    np.testing.assert_array_equal(old["triangles"], new["triangles"])
                    np.testing.assert_allclose(np.linalg.norm(new["normals"], axis=1), 1, atol=1e-7)
                np.testing.assert_array_equal(b["positions"], b["poses"]["inhale"])
                # The upper neck used to pull back just below the jaw.
                line = np.array([head[i] for i in (769, 767)])
                indices = np.linalg.norm(line[:, None] - top, axis=2).argmin(axis=1)

                def dip(part):
                    width = 100 * part["positions"][indices] @ [-np.sqrt(0.75), 0, 0.5]
                    return width[0] - width[1]

                old = fit_neck([upper], name)[0]
                self.assertLess(dip(a), dip(old) - 0.7)
                self.assertLess(dip(a), 0.25)

    def test_neck_normals_follow_surface(self):
        # Compare inverse-transpose normals with differentiation of the
        # actual deformed throat on either side of the material boundary.
        angle, level = np.meshgrid(np.linspace(-1.8, 1.8, 41), np.linspace(5.86, 6.43, 23))
        a, y = angle.ravel(), level.ravel()

        def normals(section):
            h = 1e-5
            u = section(a + h, y) - section(a - h, y)
            v = section(a, y + h) - section(a, y - h)
            return _unit(np.cross(u, v))

        part = dict(name="Neck", positions=_section(a, y), normals=normals(_section))

        def surface(angle, height):
            return neck({**part, "positions": _section(angle, height)})["positions"]

        np.testing.assert_allclose(neck(part)["normals"], normals(surface), rtol=0, atol=1e-6)

    def test_unknown_performer(self):
        with self.assertRaises(ValueError):
            sculpt({}, {}, "unknown")


if __name__ == "__main__":
    unittest.main()
