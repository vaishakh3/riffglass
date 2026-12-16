"""Keep nasal projection, openings and speech intact on the fitted adult portraits."""

import unittest

import numpy as np

from affect import split_smile
from alar_roll import fit
from cast import CAST
from head import SOURCE, expressions, neutral
from mandible import sculpt as jaw
from nasal_shape import sculpt as nose
from proportions import sculpt as balance
from smile_shape import sculpt as smile
from structure import sculpt as structure
from test_nasal_shape import _normals


# Each inner ring follows the lip of a nostril down to its floor and back.
_OPENINGS = np.array(
    [
        [349, 350, 351, 352, 353, 354, 355, 345, 348, 347, 346, 367],
        [7110, 7111, 7112, 7113, 7114, 7115, 7116, 7106, 7109, 7108, 7107, 7127],
    ]
)


def _aperture(points):
    # Vector area of the non-planar ring and shortest opposing chord, in mm.
    p = points - points.mean(axis=1, keepdims=True)
    area = 0.5 * np.linalg.norm(np.cross(p, np.roll(p, -1, axis=1)).sum(1), axis=1)
    span = np.linalg.norm(p[:, :6] - p[:, 6:], axis=2).min(axis=1)
    return area, span


def _turn(shape, a, b, c):
    u, v = shape[b] - shape[a], shape[c] - shape[b]
    return np.degrees(np.arccos(u @ v / (np.linalg.norm(u) * np.linalg.norm(v))))


class AlarRollTests(unittest.TestCase):
    def test_unknown_presenter(self):
        with self.assertRaisesRegex(ValueError, "presenter"):
            fit({}, {}, {}, "unknown")

    def test_profile_and_clearance(self):
        pins = set(SOURCE["neck"]) | {521, 524, 558, 575, 592}
        for key in ("mouth", "l-eye", "r-eye"):
            pins.update(i for row in SOURCE["rings"][key] for i in row)
            pins.update(i for f in SOURCE["regions"][key] for i, _ in SOURCE["f"][f])
        widths = {}
        for name, actor in CAST.items():
            for full in (False, True):
                with self.subTest(name=name, full=full):
                    head = neutral(actor=actor, refine=full)
                    if full:
                        for sculpt in (structure, balance, jaw):
                            head = sculpt(head, SOURCE, name)
                    head = nose(head, SOURCE, name)
                    poses = expressions(head)
                    if full:
                        poses = smile(head, poses, SOURCE, name)
                        poses = split_smile(head, poses, SOURCE)
                    states = dict(rest=head, **poses)
                    before = {k: np.array(list(v.values())) for k, v in states.items()}
                    moved, targets = fit(head, poses, SOURCE, name)
                    self.assertEqual(list(moved), list(head))
                    self.assertEqual(list(targets), list(poses))
                    shift = np.array(list(moved.values())) - before["rest"]
                    self.assertLess(100 * np.linalg.norm(shift, axis=1).max(), 1.6)
                    if full:
                        widths[name] = 100 * (moved[11673][0] - moved[5056][0])
                        groove = 100 * (0.5 * (moved[5075][2] + moved[11690][2]) - moved[5073][2])
                        self.assertTrue(1.0 < groove < 1.5)
                        for vault, rim, shoulder in ((396, 349, 5051), (7156, 7110, 11669)):
                            self.assertGreater(100 * (moved[vault][1] - moved[rim][1]), 2.1)
                            self.assertGreater(100 * (moved[298][2] - moved[shoulder][2]), 5.8)

                    ix = {i: j for j, i in enumerate(head)}
                    holes = np.array([[ix[i] for i in row] for row in _OPENINGS])
                    quads = np.array([[ix[i] for i, _ in row] for row in SOURCE["f"]])
                    touch = np.isin(quads, [ix[i] for i in pins]).any(axis=1)
                    held = np.unique(quads[touch])
                    tri = quads[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
                    for key, shape in dict(rest=moved, **targets).items():
                        with self.subTest(target=key):
                            np.testing.assert_array_equal(list(states[key].values()), before[key])
                            a, b = before[key], np.array(list(shape.values()))
                            np.testing.assert_array_equal(a[held], b[held])
                            np.testing.assert_allclose(b - a, shift, rtol=0, atol=1e-13)
                            n, u = _normals(a, tri)
                            m, v = _normals(b, tri)
                            self.assertGreater((n * m).sum(axis=1).min(), 0.93)
                            self.assertGreater((v / u).min(), 0.77)
                            self.assertLess((v / u).max(), 1.3)
                            old, _ = _aperture(100 * a[holes])
                            area, width = _aperture(100 * b[holes])
                            self.assertTrue(np.all((0.91 * old < area) & (area < 1.09 * old)))
                            self.assertGreater(width.min(), 4.5)
                            if full:
                                for arc in ((277, 276, 275), (7046, 7045, 7044)):
                                    self.assertLess(_turn(shape, *arc), _turn(states[key], *arc) - 8)
        self.assertGreater(widths["ines"] - widths["mira"], 4.0)


if __name__ == "__main__":
    unittest.main()
