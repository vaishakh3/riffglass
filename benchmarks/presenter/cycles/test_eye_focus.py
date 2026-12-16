"""Shader math for the portrait camera. No Blender or generated project is needed."""

import unittest

import numpy as np

from eye_focus import chamber, diffuser, _solid_angle


def _fixture(x, z, size, color):
    m = np.eye(4)
    m[:3, 3] = [x, 0, z]
    return m, np.array(size) * 0.5, np.array(color, float)


class FocusTests(unittest.TestCase):
    def test_finite_diffuser_conserves_projected_energy(self):
        front = _fixture(-0.32, 0.86, (0.90, 1.25), (4.3, 5.2, 6.1))
        back = _fixture(0.32, -0.94, (0.24, 0.96), (530, 350, 230))
        spot = _fixture(-0.20, 0.91, (0.118, 0.068), (49, 46, 42))
        camera = np.array([0.034, 0.012, 0.0])
        original = [back, front]
        saved = [[np.array(field) for field in card] for card in original + [spot]]

        def budget(windows, lamp):
            return sum(_solid_angle(card, camera) * card[2] for card in windows + [lamp])

        cards, result, donor = diffuser(original, spot, camera)
        self.assertIs(donor, front)
        self.assertIs(cards[0], back)
        self.assertTrue(np.all(result[1] > spot[1]))
        self.assertTrue(np.all(result[2] < spot[2]))
        self.assertTrue(np.all(cards[1][2] >= 0.84 * front[2]))
        np.testing.assert_allclose(budget(cards, result), budget(original, spot), rtol=1e-10)
        fine, glint, source = diffuser(original, spot, camera, portrait=True)
        self.assertIs(source, front)
        self.assertTrue(np.all(spot[1] < glint[1]) and np.all(glint[1] < result[1]))
        self.assertTrue(np.all(glint[2] > result[2]))
        self.assertTrue(np.all(fine[1][2] >= 0.84 * front[2]))
        np.testing.assert_allclose(budget(fine, glint), budget(original, spot), rtol=1e-10)
        for fields, copied in zip(original + [spot], saved):
            for value, before in zip(fields, copied):
                np.testing.assert_array_equal(value, before)

    def test_frosted_pane_limits_the_diffuser(self):
        import atelier

        def upright(location, _, extent, power, tint):
            m = np.eye(4)
            m[:3, :3] = [[0, 0, -1], [-1, 0, 0], [0, 1, 0]]
            m[:3, 3] = location
            return m, np.array(extent) / 2, power * np.array(tint) / (np.pi * np.prod(extent))

        key = upright(*atelier.WINDOW_LIGHTS[0][1:])
        spot = upright(*atelier.CLOUD)
        eye = np.array([0, -0.13, 0.73])
        cards, lamp, _ = diffuser([key], spot, eye, opening=atelier.FROSTED)
        old = diffuser([key], spot, eye)[1]
        self.assertTrue((lamp[1] < old[1]).all() and (lamp[1] > spot[1]).all())
        near, far, low, high = atelier.FROSTED
        y, z = lamp[0][1:3, 3]
        self.assertLessEqual(lamp[1][0], min(y - near, far - y))
        self.assertLessEqual(lamp[1][1], min(z - low, high - z))

        def flux(a, b):
            return _solid_angle(a, eye) * a[2] + _solid_angle(b, eye) * b[2]

        np.testing.assert_allclose(flux(key, spot), flux(cards[0], lamp), rtol=1e-12)
        self.assertTrue(np.all(cards[0][2] <= key[2]))
        cards, lamp, _ = diffuser([key], spot, eye, opening=atelier.FROSTED, portrait=True)
        self.assertLessEqual(lamp[1][0], min(y - near, far - y))
        self.assertLessEqual(lamp[1][1], min(z - low, high - z))
        np.testing.assert_allclose(flux(key, spot), flux(cards[0], lamp), rtol=1e-12)

    def test_off_switches_and_weak_donor(self):
        empty = _fixture(-0.30, 0.9, (0.118, 0.068), (0, 0, 0))
        active = _fixture(-0.30, 0.9, (0.118, 0.068), (49, 46, 42))
        weak = _fixture(0.30, 0.9, (0.42, 0.38), (0.004, 0.006, 0.005))
        camera = np.zeros(3)
        self.assertIs(diffuser([weak], empty, camera)[1], empty)
        self.assertIs(diffuser([], active, camera)[1], active)
        windows, _, _ = diffuser([weak], active, camera)
        np.testing.assert_allclose(windows[0][2], 0.84 * weak[2])

    def test_window_refraction_is_directional_and_bounded(self):
        pivot, apex = np.array([0, 0, -0.01253]), np.zeros(3)
        radii = np.array([0, 1.86, 2.6, 3.2, 4.25, 5.66, 6.5]) * 0.001
        plate = np.column_stack((radii, radii * 0, radii * 0 - 0.00281))
        original = plate.copy()
        toward = np.array([0.67, 0.12, 0.39])
        near = chamber(plate, apex, pivot, toward)
        far = chamber(plate, apex, pivot, toward * [-1, 1, 1])
        self.assertTrue(np.all(near >= 1) and np.all(far <= 1.2))
        self.assertTrue(near[4] < far[4])
        np.testing.assert_array_equal(near[[0, 1, 5, 6]], [1, 1, 1, 1])
        np.testing.assert_array_equal(plate, original)
        np.testing.assert_array_equal(chamber(plate, apex, pivot, -toward), np.ones(len(plate)))
        np.testing.assert_array_equal(chamber(plate, apex, pivot, toward), near)


if __name__ == "__main__":
    unittest.main()
