"""Check chin profiles and articulation on both adult portraits."""

import unittest

import numpy as np

from affect import split_smile
from cast import CAST
from chin_shape import fit
from head import SOURCE, expressions, neutral
from mandible import sculpt as jaw
from nasal_shape import sculpt as nose
from proportions import sculpt as balance
from smile_shape import sculpt as smile
from sockets import fit as sockets
from structure import sculpt as structure
from test_proportions import _cross
from test_structure import _fit as scalp_samples


def _fit_head(name, actor, full):
    head = neutral(actor=actor, refine=full)
    if full:
        for sculpt in (structure, balance, jaw, nose):
            head = sculpt(head, SOURCE, name)
    poses = expressions(head)
    if full:
        poses = smile(head, poses, SOURCE, name)
        head, poses = sockets(head, poses, SOURCE, name)
    return head, poses


def _shapes(head, poses):
    shapes = split_smile(head, poses, SOURCE)
    return {
        key: np.array([shape[i] for i in head])
        for key, shape in dict(rest=head, full=poses["smile"], **shapes).items()
    }


class ChinTest(unittest.TestCase):
    def test_unknown_identity(self):
        with self.assertRaisesRegex(ValueError, "presenter"):
            fit({}, {}, {}, "unknown")

    def test_profile_and_speech(self):
        pins = {558, 575, 592, 725, 521, 524, 436, 7196}
        for name in ("mouth", "l-eye", "r-eye", "neck"):
            pins.update(i for row in SOURCE["rings"].get(name, ()) for i in row)
            pins.update(i for f in SOURCE["regions"][name] for i, _ in SOURCE["f"][f])
        projection = {}
        for name, actor in CAST.items():
            for full in (False, True):
                with self.subTest(performer=name, fitted=full):
                    head, poses = _fit_head(name, actor, full)
                    old = _shapes(head, poses)
                    moved, targets = fit(head, poses, SOURCE, name)
                    self.assertEqual(list(head), list(moved))
                    self.assertEqual(list(poses), list(targets))
                    np.testing.assert_array_equal(scalp_samples(head), scalp_samples(moved))
                    for key, shape in _shapes(head, poses).items():
                        np.testing.assert_array_equal(shape, old[key])
                    new = _shapes(moved, targets)

                    # Check the underside slope and the two lobes bracketing
                    # the central depression on the fitted portrait.
                    def rise(h):
                        return 100 * (h[7624][1] - h[733][1])

                    self.assertGreater(rise(moved) - rise(head), 1.2)
                    if full:
                        projection[name] = 100 * moved[5163][2]
                        pad = 50 * (moved[5158][2] + moved[11772][2])
                        self.assertGreater(pad - projection[name], 0.1 if name == "mira" else 0.85)

                    order = {i: j for j, i in enumerate(head)}
                    hold = [order[i] for i in pins]
                    quads = np.array([[order[i] for i, _ in row] for row in SOURCE["f"]])
                    tri = quads[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
                    for key in old:
                        with self.subTest(shape=key):
                            a, b = old[key], new[key]
                            np.testing.assert_array_equal(a[hold], b[hold])
                            c, d = _cross(a, tri), _cross(b, tri)
                            u, v = np.linalg.norm(c, axis=1), np.linalg.norm(d, axis=1)
                            self.assertGreater(((c * d).sum(1) / (u * v)).min(), 0.9)
                            self.assertGreater((v / u).min(), 0.75)
                            self.assertLess((v / u).max(), 1.36)
                            delta = (b - new["rest"]) - (a - old["rest"])
                            travel = 100 * delta[order[5163]]
                            if key == "round":
                                self.assertGreater(travel[2], 0.75)
                                self.assertLess(travel[1], -0.3)
                            elif key == "seal":
                                self.assertGreater(travel[1], 0.4)
                                self.assertGreater(travel[2], 0.2)
                            else:
                                np.testing.assert_allclose(delta, 0, rtol=0, atol=1.0e-13)
        self.assertGreater(projection["mira"] - projection["ines"], 1.5)


if __name__ == "__main__":
    unittest.main()
