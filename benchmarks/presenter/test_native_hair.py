"""Bind-space checks for the optional browser groom. No Blender required."""

from io import BytesIO
from types import SimpleNamespace
import unittest

import numpy as np

from cast import INES, MIRA
from cycles.cycles_hair import _in_skin, _unit
from cycles.cycles_wave import _coverage
from hair import hair
from head import SOURCE, neutral
from meshfile import tangent_frame
from native_hair import native_hair
from wave_hair import hair as waves
from write_guides import write_guides


def _guides(kit):
    stream = BytesIO()
    write_guides(stream, kit)
    return stream.getvalue()


def _skin(head):
    # Same split as complexion.face, without baking the full face atlas.
    index = {k: i for i, k in enumerate(head)}
    skin = [SOURCE["f"][i] for i in SOURCE["regions"]["skin"]]
    q = np.array([[index[i] for i, _ in quad] for quad in skin])
    tri = q[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
    return dict(name="Face", positions=np.array(list(head.values())), triangles=tri)


class NativeHairTests(unittest.TestCase):
    def _assert_support(self, original, body):
        # Cycles hides the raised cards and fades out the lower curtain.
        # Preserve every corner on any triangle with nonzero coverage.
        faces = body["triangles"]
        part = SimpleNamespace(name="HairSections", faces=faces)

        def coverage(item):
            actor = SimpleNamespace(vertices=item["positions"] * 0.1, uvs=item["uv"], parts=[part])
            return _coverage(actor)

        alpha = coverage(original)
        np.testing.assert_array_equal(coverage(body), alpha)
        live = np.unique(faces[(alpha[faces] > 0).any(axis=1)])
        for key in ("positions", "normals"):
            np.testing.assert_array_equal(body[key][live], original[key][live])
        order, _, _, frame = tangent_frame(body["uv"], faces)
        old = frame(original["positions"], original["normals"])
        new = frame(body["positions"], body["normals"])
        active = np.isin(order, live)
        np.testing.assert_array_equal(new[active], old[active])

    def _assert_tips(self, grids, xyz, attachments):
        # Measurements in groom metres. A small finite end keeps the
        # textured grid well conditioned even at the narrowest tip.
        start, expected = 0, []
        for kind, lanes, steps in grids:
            end = start + lanes * steps
            if kind in (1, 4, 5, 6):
                panel = xyz[start:end].reshape(lanes, steps, 3)
                width = np.linalg.norm(np.diff(panel[:, -1], axis=0), axis=1).sum()
                self.assertGreater(width, 0.00015)
                self.assertLess(width, 0.00050)
                expected.extend(panel[[0, lanes // 2, -1], -6])
            start = end
        self.assertEqual(len(expected), 150)
        np.testing.assert_allclose(attachments, expected, atol=2e-7)

    def _assert_normals(self, item):
        p, f, n = item["positions"], item["triangles"], item["normals"]
        np.testing.assert_allclose(np.linalg.norm(n, axis=1), 1, atol=1e-5)
        a, b, c = np.moveaxis(p[f].astype(float), 1, 0)
        cross = np.cross(b - a, c - a)
        self.assertTrue((np.einsum("ij,ikj->ik", cross, n[f]) > 0).all())

    def test_native_grooms(self):
        for actor, style in ((INES, waves), (MIRA, hair)):
            with self.subTest(actor=actor):
                head = neutral(actor=actor)
                source, face = style(head), _skin(head)
                before = _guides(source)
                bob = actor == INES
                body, fly = native_hair(source, face, bob=bob)
                self.assertEqual(_guides(source), before)
                self.assertFalse(source[0].get("doubleSided", False))
                self.assertEqual(body.get("doubleSided", False), bob)
                for key in ("triangles", "uv", "texture", "normalMap"):
                    self.assertIs(body[key], source[0][key])
                for item, old in zip((body, fly), source):
                    for key in ("name", "color", "roughness", "normalScale"):
                        self.assertEqual(item.get(key), old.get(key))
                if bob:
                    self._assert_support(source[0], body)
                    # Bound growth against the previous native bob.
                    for key, budget in (("positions", 28095), ("triangles", 34840)):
                        self.assertLessEqual(len(body[key]) + len(fly[key]), budget * 11 // 10)
                else:
                    self.assertIs(body, source[0])
                    for key in ("positions", "triangles"):
                        self.assertLessEqual(len(fly[key]), len(source[1][key]))
                again = native_hair(source, face, bob=bob)
                for item, other in zip((body, fly), again):
                    self._assert_normals(item)
                    for key in ("positions", "normals", "triangles", "colors"):
                        if key in item:
                            np.testing.assert_array_equal(other[key], item[key])
                x, y, z = fly["positions"].T
                eye = (abs(x) < 0.50) & (7.01 < y) & (y < 7.52) & (z > 0.94)
                self.assertFalse(eye.any())
                # Read back the two-lane ribbon centres in groom coordinates.
                with np.load(BytesIO(_guides([body, fly])), allow_pickle=False) as data:
                    counts, fibres = data["counts"], data["fibres"]
                    if bob:
                        starts = np.r_[0, np.cumsum(counts[:-1])]
                        self._assert_tips(data["grids"], data["xyz"], fibres[starts[counts == 6]])
                        self.assertEqual((counts == 12).sum(), 32)
                new = (counts == 7) | (counts == 19) | (bob & (counts == 12))
                self.assertGreater((counts == 7).sum(), 250)
                if bob:
                    self.assertGreater((counts == 19).sum(), 200)
                    tips = fibres[np.cumsum(counts)[counts == 19] - 1]
                    for sign in (-1, 1):
                        side = tips[sign * tips[:, 0] > 0.05]
                        self.assertGreater(len(side), 90)
                        self.assertGreater(np.ptp(side[:, 2]), 0.07)
                roots = fibres[np.r_[0, np.cumsum(counts[:-1])][new]]
                surface = face["positions"][face["triangles"]]
                skin = surface[:, :, [0, 2, 1]] * [0.1, -0.1, 0.1]
                normal = _unit((roots - [0, -0.050, 0.746]) / [0.07**2, 0.092**2, 0.09**2])
                depth = _in_skin(roots, normal, skin)
                self.assertTrue(((depth > 0) & (depth < 0.0007)).all())


if __name__ == "__main__":
    unittest.main()
