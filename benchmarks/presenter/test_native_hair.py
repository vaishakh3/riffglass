"""Bind-space checks for the optional browser groom. No Blender required."""

from io import BytesIO
import unittest

import numpy as np

from cast import INES, MIRA
from cycles.cycles_hair import _in_skin, _unit
from hair import hair
from head import SOURCE, neutral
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
                for key in ("positions", "normals", "triangles", "uv", "texture", "normalMap"):
                    self.assertIs(body[key], source[0][key])
                for key in ("positions", "triangles"):
                    self.assertLessEqual(len(fly[key]), len(source[1][key]))
                again = native_hair(source, face, bob=bob)[1]
                for key in ("positions", "normals", "triangles", "colors"):
                    np.testing.assert_array_equal(again[key], fly[key])
                p, f, n = fly["positions"], fly["triangles"], fly["normals"]
                np.testing.assert_allclose(np.linalg.norm(n, axis=1), 1, atol=1e-5)
                a, b, c = np.moveaxis(p[f].astype(float), 1, 0)
                cross = np.cross(b - a, c - a)
                self.assertTrue((np.einsum("ij,ikj->ik", cross, n[f]) > 0).all())
                x, y, z = p.T
                eye = (abs(x) < 0.50) & (7.01 < y) & (y < 7.52) & (z > 0.94)
                self.assertFalse(eye.any())
                # Read back the two-lane ribbon centres in groom coordinates.
                with np.load(BytesIO(_guides([body, fly])), allow_pickle=False) as data:
                    counts, fibres = data["counts"], data["fibres"]
                new = (counts == 7) | (counts == 19)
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
