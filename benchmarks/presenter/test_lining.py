"""Stress nasal and oral support on the stock mesh without a portrait or detector."""

import unittest

import numpy as np

from head import SOURCE
from portrait.fit import ANCHORS, _basis, _guard_lining, _safe_blend, _support
from rig import template


class LiningGuard(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        q, poses = template(
            "mira", {}, refine=True, mandible=True, nasal_shape=True, alar_roll=True,
            smile_shape=True, sockets=True, chin_shape=True, incisor_contours=True,
            portrait_map=True, independent_cheeks=True,
        )
        cls.index = {i: k for k, i in enumerate(q)}
        cls.donor = np.array([[mesh[i] for i in q] for mesh in (q, *poses.values())]) * 100
        cls.open = list(poses).index("open") + 1
        weights, seam = _support(cls.donor[0], list(q), SOURCE)
        names, basis = _basis(cls.donor[0], weights, seam)
        cls.nose = basis[:, 1, names.index("noseLength")]
        quad = np.array([[cls.index[i] for i, _ in face] for face in SOURCE["f"]])
        cls.tri = quad[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)

    def shape(self, strength):
        result = self.donor.copy()
        result[:, :, 1] += strength * self.nose
        return result

    def ratios(self, meshes):
        def normal(m):
            a, b, c = m[:, self.tri].transpose(2, 0, 1, 3)
            return np.cross(b - a, c - a)

        base = normal(self.donor)
        return (normal(meshes) * base).sum(-1) / (base * base).sum(-1)

    def test_compressed_vowel_preserves_speech_and_all_external_vertices(self):
        strength = -1.0
        before = self.shape(strength)
        ratios = self.ratios(before)
        self.assertGreater(ratios[0].min(), 0.25)
        self.assertGreater(ratios.min(), 0)
        self.assertLess(ratios[self.open].min(), 0.25)
        after = before.copy()
        _guard_lining(after, self.donor, SOURCE, self.index)
        result = self.ratios(after)
        self.assertGreaterEqual(result.min(), 0.30)
        self.assertLessEqual(result.max(), 3)
        self.assertLessEqual(np.linalg.norm(after - before, axis=-1).max(), 0.35)
        np.testing.assert_allclose(after - after[0], before - before[0], atol=1e-12, rtol=0)
        fixed = set(SOURCE["neck"])
        fixed.update(i for row in ANCHORS.values() for i in row)
        fixed.update(i for row in SOURCE["rings"]["mouth"] for i in row)
        mouth = set(SOURCE["regions"]["mouth"])
        fixed.update(i for j, face in enumerate(SOURCE["f"]) if j not in mouth for i, _ in face)
        slots = [self.index[i] for i in fixed]
        np.testing.assert_array_equal(after[:, slots], before[:, slots])

    def test_motion_can_collapse_between_two_valid_targets(self):
        # One triangle rotates 180 degrees about the origin by blending
        # positions. Both normals agree but the midpoint has zero area.
        tri = np.array([[[0., 0, 0], [1., 0, 0], [0., 1, 0]]])
        donor = np.stack((tri, tri))
        self.assertTrue(_safe_blend(donor, donor, 0.30))
        self.assertFalse(_safe_blend(donor, np.stack((tri, -tri)), 0.30))
        self.assertFalse(_safe_blend(donor, 2 * donor, 0.30))
        self.assertFalse(_safe_blend(donor, np.full_like(donor, np.nan), 0.30))

    def test_guard_finds_compression_even_when_all_endpoint_areas_pass(self):
        strength = -0.8
        meshes = self.shape(strength)
        self.assertGreater(self.ratios(meshes).min(), 0.25)
        t = np.linspace(0, 1, 51)[:, None, None]
        lining = np.asarray(SOURCE["regions"]["mouth"])
        tri = self.tri.reshape(-1, 2, 3)[lining].reshape(-1, 3)

        def normal(shapes):
            position = shapes[0] + t * (shapes[self.open] - shapes[0])
            a, b, c = position[:, tri].transpose(2, 0, 1, 3)
            return np.cross(b - a, c - a)

        base = normal(self.donor)

        def minimum():
            return ((normal(meshes) * base).sum(-1) / (base * base).sum(-1)).min()

        self.assertLess(minimum(), 0.25)
        _guard_lining(meshes, self.donor, SOURCE, self.index)
        self.assertGreater(minimum(), 0.30)

    def test_horizontal_compression_without_nose_motion(self):
        square = np.array([[0., 0, 0], [1., 0, 0], [1., 1, 0], [0., 1, 0]])
        donor = np.stack((square, square + [0, 0, 1]))
        meshes = donor.copy()
        meshes[..., 0] *= 0.2
        index = dict(zip(range(-4, 0), range(4)))
        source = dict(regions={"mouth": [0]}, f=[[(k, 0) for k in index]], neck=[], rings={"mouth": []})
        tri = [[0, 1, 2], [0, 2, 3]]
        self.assertFalse(_safe_blend(donor[:, tri], meshes[:, tri], 0.25))
        _guard_lining(meshes, donor, source, index)
        self.assertTrue(_safe_blend(donor[:, tri], meshes[:, tri], 0.30))
        np.testing.assert_array_equal(meshes[..., 1:], donor[..., 1:])

    def test_uncorrectable_interior_collapse_fails_closed(self):
        # Good endpoints, collapsed midpoint. Repair would exceed the movement cap.
        square = np.array([[0., 0, 0], [10., 0, 0], [10., 10, 0], [0., 10, 0]])
        donor = np.stack((square, square))
        meshes = np.stack((-square, square))
        index = dict(zip(range(-4, 0), range(4)))
        source = dict(regions={"mouth": [0]}, f=[[(k, 0) for k in index]], neck=[], rings={"mouth": []})
        # A protected ring leaves no movable vertices. Certification still applies.
        for rings in ([], [list(index)]):
            source["rings"]["mouth"] = rings
            with self.assertRaisesRegex(ValueError, "between expression poses"):
                _guard_lining(meshes, donor, source, index)
            np.testing.assert_array_equal(meshes, np.stack((-square, square)))

    def test_passes_good_fits_through_and_does_not_mask_folds(self):
        for strength in (-0.25, -1.65):
            meshes = self.shape(strength)
            if strength == -1.65:
                self.assertLess(self.ratios(meshes).min(), 0)
            else:
                self.assertGreater(self.ratios(meshes).min(), 0.25)
            before = meshes.copy()
            _guard_lining(meshes, self.donor, SOURCE, self.index)
            np.testing.assert_array_equal(meshes, before)
