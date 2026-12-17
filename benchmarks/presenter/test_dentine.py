"""Check optical fields on the native oral meshes, without Blender."""

from types import SimpleNamespace
import unittest

import numpy as np

from cycles.enamel import _fields, _shells
from meshfile import linear
from oral import oral


def arch(width):
    origin = np.array([0, 6.7, 1.4])
    head = {521: origin, 524: origin, 436: origin, 7196: origin + [width / 100, 0, 0]}
    kit = oral(head, {})
    parts, offset = [], 0
    for obj in kit:
        parts.append(SimpleNamespace(name=obj["name"], faces=obj["triangles"] + offset))
        offset += len(obj["positions"])
    actor = SimpleNamespace(
        parts=parts,
        vertices=0.1 * np.concatenate([p["positions"] for p in kit]),
        normals=np.concatenate([p["normals"] for p in kit]),
        colors=linear(np.concatenate([p["colors"] for p in kit])),
    )
    for data in (actor.vertices, actor.normals, actor.colors, *[p.faces for p in parts]):
        data.setflags(write=False)
    return actor


class Tongue(unittest.TestCase):
    def test_local_tissue_and_pigment(self):
        for width, dentine in ((42.25, False), (47.49, True)):
            actor = arch(width)
            before = _fields(actor, dentine=dentine)
            rgb, optics = _fields(actor, dentine=dentine, tongue_surface=True)
            fixed = np.unique(np.concatenate([part.faces for part in actor.parts[:2]]))
            for original, result in zip(before, (rgb, optics), strict=True):
                np.testing.assert_array_equal(original[fixed], result[fixed])
                self.assertTrue(np.all((result >= 0) & (result <= 1)))

            ids = np.unique(actor.parts[2].faces)
            x, _, z = actor.vertices[ids].T * 1000
            up = actor.normals[ids, 1]
            depth = z.max() - z
            groove = ids[(up > 0.7) & (depth > 20) & (abs(x) < 1)]
            blade = ids[(up > 0.7) & (depth > 20) & (abs(x) > 4)]
            tip = ids[depth < 1]
            for wet in (groove, tip):
                self.assertGreater(optics[blade, 0].mean(), optics[wet, 0].mean() + 0.05)
                self.assertLess(optics[blade, 2].mean(), optics[wet, 2].mean() - 0.03)
            np.testing.assert_array_equal(optics[ids, 1], 0)

            weights = [0.2126, 0.7152, 0.0722]
            np.testing.assert_allclose(rgb[ids] @ weights, before[0][ids] @ weights)
            self.assertTrue(np.all(np.ptp(rgb[ids], axis=1) < np.ptp(before[0][ids], axis=1)))
            self.assertTrue(np.all(rgb[ids, 0] > rgb[ids, 1]))

    def test_rest_coordinates_ignore_translation_and_export_order(self):
        actor = arch(42.25)
        ids = np.unique(actor.parts[2].faces)
        moved = SimpleNamespace(
            vertices=actor.vertices[::-1] + [0.007, -0.003, 0.015],
            normals=actor.normals[::-1],
            colors=actor.colors[::-1],
            parts=[
                SimpleNamespace(name=p.name, faces=len(actor.vertices) - 1 - p.faces)
                for p in actor.parts
            ],
        )
        a = _fields(actor, tongue_surface=True)
        b = _fields(moved, tongue_surface=True)
        for first, second in zip(a, b, strict=True):
            np.testing.assert_allclose(first[ids], second[::-1][ids], atol=1e-12)


class Dentine(unittest.TestCase):
    def test_crown_fields(self):
        for width in (42.25, 47.49):
            actor = arch(width)
            rgb, layer = _fields(actor)
            tint, optics = _fields(actor, dentine=True)
            for a, b in zip((tint, optics), _fields(actor, dentine=True), strict=True):
                np.testing.assert_array_equal(a, b)
                self.assertTrue(np.all((a >= 0) & (a <= 1)))
            for a, b in zip((rgb, layer), _fields(actor, dentine=False), strict=True):
                np.testing.assert_array_equal(a, b)

            fixed = [np.unique(actor.parts[2].faces)]
            ratios = []
            for part in actor.parts[:2]:
                groups = list(_shells(part.faces))
                gum = max(groups, key=lambda ids: np.ptp(actor.vertices[ids, 0]))
                fixed.append(gum)
                crowns = sorted(
                    (ids for ids in groups if ids is not gum), key=lambda ids: actor.vertices[ids, 0].mean()
                )
                exposed = []
                for ids in crowns[3:5]:
                    sign = 1 if part.name == "OralUpper" else -1
                    y = sign * actor.vertices[ids, 1]
                    face = actor.normals[ids, 2] > 0.75
                    edge = ids[face & (y - y.min() < 0.002)]
                    body = ids[face & (y - y.min() >= 0.003) & (y - y.min() < 0.005)]
                    gain = tint[:, 1] / rgb[:, 1]
                    self.assertLess(gain[edge].mean(), gain[body].mean())
                    self.assertGreater(optics[edge, 2].mean(), layer[edge, 2].mean())
                    exposed.extend(edge)
                ratios.append(gain[exposed].mean())
            self.assertLess(ratios[1], ratios[0])
            self.assertLess(ratios[0], 1)
            untouched = np.concatenate(fixed)
            np.testing.assert_array_equal(rgb[untouched], tint[untouched])
            np.testing.assert_array_equal(layer[untouched], optics[untouched])


if __name__ == "__main__":
    unittest.main()
