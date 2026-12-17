"""Check finite-window illumination without Blender or a project."""

import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import iris_light as light
import tearfilm_soft as film


def _globe():
    x, y = np.meshgrid(np.linspace(-0.0162, 0.0162, 49), np.linspace(-0.0095, 0.0095, 21))
    z = -((x * x + y * y) / (2 * 0.0084))
    grid = np.stack((x, y, z), -1)
    normals = film._unit(np.stack((x, y, np.full_like(x, 0.0084)), -1))
    pivot = np.array([0, 0, -0.01253])
    u = np.linspace(-0.013, 0.013, 15)
    height = 0.0045 * (1 - (u / 0.013) ** 2)
    lids = np.array([np.stack((u, v, 0 * v), 1) for v in (height, -height)])
    return film._PLATE.copy(), grid, normals, pivot, lids


def _window():
    matrix = np.eye(4)
    matrix[:3, :3] = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]])
    matrix[:3, 3] = [-0.76, -0.9, 0.42]
    light = SimpleNamespace(
        type="AREA", shape="RECTANGLE", energy=12.0, color=[0.8, 0.9, 1.0],
        diffuse_factor=0.7, size=0.88, size_y=1.14,
    )
    return SimpleNamespace(
        type="LIGHT", hide_render=False, visible_diffuse=True, matrix_world=matrix, data=light
    )


class IrisLightTest(unittest.TestCase):
    def test_portrait_pupil_and_projected_aperture(self):
        plate, grid, normals, pivot, lids = _globe()
        physical, uv, faces = film._disc(portrait=True)
        np.testing.assert_array_equal(film._UV, uv)
        self.assertEqual(film._TRIANGLES, faces)
        radius = np.linalg.norm(plate[:, :2], axis=1)
        pupil = (radius > 0) & (radius <= 0.00194)
        np.testing.assert_allclose(physical[pupil, :2], plate[pupil, :2] * 0.835)
        np.testing.assert_array_equal(physical[radius >= 0.00476], plate[radius >= 0.00476])
        # Every ring retains positive area and a distinct depth behind the globe.
        iris = film._iris(grid, pivot, physical)
        self.assertTrue(np.all(iris[:, 2] < film._front(grid, *iris[:, :2].T)))
        for k in (3, 4):
            indices = np.asarray([face for face in faces if len(face) == k])
            p = iris[indices, :2]
            q = np.roll(p, -1, axis=1)
            area = (p[..., 0] * q[..., 1] - p[..., 1] * q[..., 0]).sum(axis=1)
            self.assertTrue((area > 0).all())
        # Integral of the cubic aperture over the annulus, projected onto XY.
        a, b = film.aperture(True)
        target = np.pi * 0.0061**2 * (((a + b) / 2) ** 2 + (b - a) ** 2 / 20)
        _, n, area = light._surface(grid, normals, portrait=True)
        self.assertAlmostEqual((area * n[:, 2]).sum() / target, 1, delta=0.002)
        rays = np.array([[0.04, 0.35, 0.9359]])
        gain = light.gain(iris, grid, normals, pivot, lids, rays, np.ones(1), portrait=True)
        self.assertGreater(np.ptp(gain), 0.05)
        np.testing.assert_array_equal(gain[pupil], 1)
        for side in (-1, 1):
            pigment = film._stroma(side, portrait=True)
            self.assertTrue(np.isfinite(pigment).all() and np.min(pigment) > 0)
            np.testing.assert_array_equal(pigment, film._stroma(side, portrait=True))

    def test_baked_scale_keeps_optics_concentric_and_preserves_iris_depth(self):
        _, grid, normals, _, _ = _globe()
        for portrait in (False, True):
            original, uv, faces = film._disc(portrait=portrait)
            a, b = film.aperture(portrait)
            for scale in (0.91, 0.95, 1.04):
                disc, tuned, topology = film._disc(portrait=portrait, iris_scale=scale)
                np.testing.assert_array_equal(disc, original)
                np.testing.assert_array_equal(tuned[:96 * 8], uv[:96 * 8])
                self.assertEqual(faces, topology)
                radius = np.linalg.norm((tuned - 0.5) * [32.4, 19], axis=1)
                self.assertAlmostEqual(radius.max(), 5.66 * scale)
                goal = np.pi * (0.0061 * scale)**2 * (((a + b) / 2)**2 + (b - a)**2 / 20)
                _, n, area = light._surface(grid, normals, portrait=portrait, iris_scale=scale)
                self.assertAlmostEqual((area * n[:, 2]).sum() / goal, 1, delta=0.002)

    def test_snell_and_fresnel(self):
        angle = np.deg2rad([0, 30, 60, 80, 90])
        toward = np.stack((np.sin(angle), angle * 0, np.cos(angle)), 1)
        bent, transmitted = light._snell(toward, np.array([0, 0, 1]), toward[:, 2])
        np.testing.assert_allclose(np.linalg.norm(bent, axis=1), 1)
        np.testing.assert_allclose(1.336 * bent[:, 0], toward[:, 0])
        self.assertAlmostEqual(transmitted[0], 1.0 - (0.336 / 2.336) ** 2)
        self.assertTrue(np.all(np.diff(transmitted) < 0))
        self.assertAlmostEqual(transmitted[-1], 0)

    def test_flux_preserves_projected_energy(self):
        _, grid, normals, _, _ = _globe()
        points, normal, area = light._surface(grid, normals)
        projected = area * normal[:, 2]
        expected = np.pi * (0.0061 * (0.962 + 0.885) / 2) ** 2
        self.assertAlmostEqual(projected.sum() / expected, 1.0, delta=0.002)
        ray = np.array([[[0, 0, 1]]])
        field = light._flux(points, ray, projected[:, None])
        self.assertAlmostEqual(field.sum() * light._CELL**2 / projected.sum(), 1.0)
        bent, transmitted = light._snell(ray, normal[:, None], normal[:, 2:3])
        focused = light._flux(points, bent, projected[:, None] * transmitted)
        total = (projected * transmitted[:, 0]).sum()
        self.assertAlmostEqual(focused.sum() * light._CELL**2 / total, 1.0)
        center = len(field) // 2
        self.assertGreater(focused[center], field[center])

    def test_window_projection_and_darkness(self):
        lamp = _window()
        scene = SimpleNamespace(objects=[SimpleNamespace(type="MESH"), lamp])
        args = scene, np.zeros(3), np.eye(3), np.zeros(3)
        rays, weights = light.windows(*args)
        self.assertEqual(rays.shape, (9, 3))
        self.assertTrue(np.all(weights > 0))
        np.testing.assert_allclose(rays[4], film._unit(np.array([-0.76, 0.42, 0.9])))
        for owner, key, disabled in (
            (lamp, "hide_render", True),
            (lamp, "visible_diffuse", False),
            (lamp.data, "diffuse_factor", 0),
            (lamp.data, "energy", 0),
            (lamp.data, "type", "SUN"),
        ):
            original = getattr(owner, key)
            setattr(owner, key, disabled)
            dark = light.windows(*args)
            self.assertEqual(len(dark[0]), 0)
            np.testing.assert_array_equal(light.gain(*_globe(), *dark), 1)
            setattr(owner, key, original)

    def test_direction_lids_continuity_and_replay(self):
        rig = _globe()
        iris, grid, normals, _, lids = rig
        scene = SimpleNamespace(objects=[_window()])
        rays, weights = light.windows(scene, np.zeros(3), np.eye(3), np.zeros(3))
        before = [a.copy() for a in (*rig, rays, weights)]
        gain = light.gain(*rig, rays, weights)
        self.assertTrue(np.all((gain >= 0.5) & (gain <= 1.85)))
        radius = np.linalg.norm(iris[:, :2], axis=1)
        np.testing.assert_array_equal(gain[(radius < 0.0019) | (radius > 0.0057)], 1.0)
        other = light.gain(*rig, rays * [-1, 1, 1], weights)
        self.assertGreater(abs(gain - other).max(), 0.10)
        mirror = iris * [-1, 1, 1]
        reflected = light.gain(mirror, *rig[1:], rays * [-1, 1, 1], weights)
        np.testing.assert_allclose(gain, reflected, atol=1e-12)
        moved = light.gain(*rig, film._unit(rays + [0.0001, 0, 0]), weights)
        self.assertLess(abs(gain - moved).max(), 0.005)
        hidden = lids.copy()
        hidden[0, :, 1] = hidden[1, :, 1] - 0.001
        np.testing.assert_array_equal(light.gain(*rig[:-1], hidden, rays, weights), 1.0)
        np.testing.assert_array_equal(light.gain(*rig, rays, weights), gain)
        for saved, arr in zip(before, (*rig, rays, weights)):
            np.testing.assert_array_equal(arr, saved)


if __name__ == "__main__":
    unittest.main(argv=["test_iris_light"])
