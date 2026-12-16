"""Check the nasal profile, surrounding seams and all face targets."""

import unittest

import numpy as np

from affect import split_smile
from cast import CAST
from head import SOURCE, expressions, neutral
from mandible import sculpt as mandible
from nasal_shape import sculpt
from proportions import sculpt as balance
from structure import sculpt as structure


def _targets(head):
    poses = expressions(head)
    split = split_smile(head, poses, SOURCE)
    return dict(rest=head, **poses, corners=split["smile"], cheek=split["cheek"])


def _normals(points, tri):
    a, b, c = points[tri].transpose(1, 0, 2)
    n = np.cross(b - a, c - a)
    length = np.linalg.norm(n, axis=1)
    return n / length[:, None], length


class NasalShapeTests(unittest.TestCase):
    def test_profile_and_attachments(self):
        fixed = set(SOURCE["neck"])
        for key in ("mouth", "l-eye", "r-eye"):
            fixed.update(i for row in SOURCE["rings"][key] for i in row)
            fixed.update(i for f in SOURCE["regions"][key] for i, _ in SOURCE["f"][f])
        width = {}
        for name, actor in CAST.items():
            with self.subTest(performer=name):
                before = neutral(actor=actor, refine=True)
                for fit in (structure, balance, mandible):
                    before = fit(before, SOURCE, name)
                p = np.array(list(before.values()))
                after = sculpt(before, SOURCE, name)
                self.assertEqual(list(before), list(after))
                np.testing.assert_array_equal(p, list(before.values()))
                self.assertLess(100 * np.linalg.norm(list(after.values()) - p, axis=1).max(), 2.6)

                # Measure both vestibules above the rim and the relief of
                # the dome over each shoulder in this performer's own fit.
                width[name] = 100 * (after[11673][0] - after[5056][0])
                for vault, rim, shoulder in ((396, 349, 5051), (7156, 7110, 11669)):
                    self.assertGreater(100 * (after[vault][1] - after[rim][1]), 2.1)
                    self.assertGreater(100 * (after[298][2] - after[shoulder][2]), 5.8)

                index = {i: j for j, i in enumerate(before)}
                quads = np.array([[index[i] for i, _ in face] for face in SOURCE["f"]])
                tri = quads[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
                # Hold the one-ring as well, for normals and subdivision.
                touch = np.isin(quads, [index[i] for i in fixed]).any(axis=1)
                held = np.unique(quads[touch])
                old, new = _targets(before), _targets(after)
                for tag in old:
                    with self.subTest(target=tag):
                        a, b = (np.array(list(target[tag].values())) for target in (old, new))
                        np.testing.assert_array_equal(a[held], b[held])
                        n, u = _normals(a, tri)
                        m, v = _normals(b, tri)
                        self.assertGreater((n * m).sum(axis=1).min(), 0.93)
                        self.assertGreater((v / u).min(), 0.78)
                        self.assertLess((v / u).max(), 1.36)
        self.assertGreater(width["ines"] - width["mira"], 4.0)

    def test_unknown_performer(self):
        with self.assertRaises(ValueError):
            sculpt({}, {}, "unknown")


if __name__ == "__main__":
    unittest.main()
