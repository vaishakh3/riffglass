"""Analytic eye checks with a small synthetic opening. No actor data or rendering."""

from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import eye_glint as glint
import tearfilm_soft as film


def _lamp(x, y, z, size, power):
    matrix = np.eye(4)
    matrix[:3, 3] = [x, -z, y]
    w = film._unit(matrix[:3, 3])
    u = film._unit(np.cross([0, 0, 1], w))
    matrix[:3, :3] = np.column_stack((u, np.cross(w, u), w))
    return film._window(matrix, size, power, [1.0, 0.95, 0.88])


def _opening(blink, *, with_grid=False):
    x, y = np.meshgrid(np.linspace(-0.0162, 0.0162, 49), np.linspace(-0.0095, 0.0095, 21))

    def globe(u, v):
        return -(u * u / 0.034 + v * v / 0.026)

    grid = np.stack((x, y, globe(x, y)), -1)
    u = np.linspace(-0.0135, 0.0135, 14)
    height = 0.0043 * (1.0 - (u / 0.0135) ** 2)
    lids = np.array(
        [np.stack((u, v, globe(u, v) + 0.00058), -1) for v in (height * (1 - 2 * blink), -height)]
    )
    if with_grid:
        return lids, grid
    strip, _ = film._strip(lids, None, grid)
    return strip, lids


class GlintTest(unittest.TestCase):
    camera = np.array([0.0, 0.002, 0.68])
    cards = [
        _lamp(-0.805, 0.36, 0.52, (1.05, 1.286), 34.85),
        _lamp(0.238, -0.074, 0.69, (1.14, 0.942), 1.08),
        _lamp(-0.244, 0.22, 0.79, (0.118, 0.068), 1.24),
    ]

    def light(self, blink, camera=None):
        eye = self.camera if camera is None else camera
        return glint._meniscus(*_opening(blink), eye, np.eye(3), np.zeros(3), self.cards)

    def test_energy_direction_and_local_closure(self):
        open_eye = self.light(0.0)
        self.assertEqual(open_eye.shape, (67, 7, 3))
        self.assertTrue((open_eye >= 0).all() and open_eye.max() < 1.0)
        self.assertGreater(open_eye.max(), 0.01)
        self.assertGreater(open_eye[:20].sum(), 2 * open_eye[-20:].sum())
        np.testing.assert_allclose(open_eye[:, :, 2], open_eye[:, :, 0] * 0.88, atol=1e-10)
        self.assertLess(self.light(0.93).sum(), 0.2 * open_eye.sum())
        np.testing.assert_array_equal(self.light(1.0), 0)
        np.testing.assert_array_equal(self.light(0.0), open_eye)

    def test_darkness_symmetry_and_no_geometry_edits(self):
        strip, lids = _opening(0.2)
        before = [a.copy() for a in (strip, lids, self.camera)]
        args = self.camera, np.eye(3), np.zeros(3)
        dark = glint._meniscus(strip, lids, *args, [])
        reverse = glint._meniscus(strip[::-1], lids[:, ::-1], *args, self.cards)
        np.testing.assert_array_equal(dark, 0)
        np.testing.assert_allclose(reverse[::-1], self.light(0.2), atol=1e-12)
        for a, b in zip(before, (strip, lids, self.camera)):
            np.testing.assert_array_equal(a, b)

    def test_portrait_wet_margin(self):
        def evaluate(blink, side, cards):
            lids, grid = _opening(blink, with_grid=True)
            if not side:
                lids = lids[:, ::-1]
            rim, _ = film._strip(lids, None, grid, portrait=True)
            corner = film._duct(lids, grid, side, portrait=True)
            end = rim[:, -1]
            np.testing.assert_allclose(end[:, 2], film._front(grid, end[:, 0], end[:, 1]) - 0.000031)
            self.assertEqual(corner.shape, (23, 13, 3))
            self.assertTrue(np.isfinite(corner).all())
            tail = corner[:, (0, -1)]
            self.assertTrue((tail[..., 2] < film._front(grid, tail[..., 0], tail[..., 1])).all())
            args = lids, self.camera, np.eye(3), np.zeros(3), cards
            return glint._meniscus(rim, *args, portrait=True), glint._corner_return(corner, *args)

        for side in (0, 1):
            lit = evaluate(0, side, self.cards)
            dark = evaluate(0, side, [])
            closed = evaluate(1, side, self.cards)
            again = evaluate(0, side, self.cards)
            for a, b, c, d in zip(lit, dark, closed, again):
                self.assertTrue(np.isfinite(a).all() and a.min() >= 0)
                self.assertGreater(a.max(), 0.0)
                np.testing.assert_array_equal(b, 0)
                np.testing.assert_array_equal(c, 0)
                np.testing.assert_array_equal(d, a)

    def test_smooth_camera_motion(self):
        a = self.light(0.1)
        b = self.light(0.1, self.camera + [0.0002, 0, 0])
        c = self.light(0.1, self.camera + [0.025, 0, 0])
        self.assertLess(np.abs(a - b).max(), 0.001)
        self.assertGreater(np.abs(a - c).max(), 0.003)

    def test_sky_follows_world_vertical_under_roll(self):
        angles = np.linspace(-0.37, 0.37, 11)
        normals = np.column_stack((angles * 0, np.sin(angles), np.cos(angles)))
        points = normals * 0.0084
        camera = np.array([0.0, 0.0, 0.68])
        before = normals.copy()
        scale = glint._skylight(points, normals, camera, np.eye(3))
        self.assertTrue((scale > 0).all() and (scale <= 1.0).all())
        self.assertTrue((np.diff(scale) >= 0).all() and scale[0] < scale[-1])
        roll = np.array([[0, -1, 0], [1, 0, 0], [0, 0, 1]])
        turned = glint._skylight(points @ roll, normals @ roll, camera @ roll, roll)
        np.testing.assert_allclose(turned, scale)
        np.testing.assert_array_equal(normals, before)

    def test_indoor_card_screening(self):
        from types import SimpleNamespace

        def source(name, hidden=False):
            data = SimpleNamespace(
                type="AREA", shape="RECTANGLE", size=1.0, size_y=0.5, energy=6.0, color=[1, 1, 1]
            )
            return SimpleNamespace(
                type="LIGHT", name=name, hide_render=hidden, visible_glossy=True,
                data=data, matrix_world=np.eye(4),
            )

        objects = [source("Upper sky"), source("Bounce"), source("Bounce", True)]
        scene = SimpleNamespace(objects=objects)
        all_cards = film._studio(scene, 0.38)
        room = film._studio(scene, 0.38, room_only=True)
        self.assertEqual(len(all_cards), 2)
        self.assertEqual(len(room), 1)
        np.testing.assert_allclose(room[0][2], 0.38 * all_cards[0][2])
        np.testing.assert_array_equal(room[0][2], all_cards[1][2])

    def test_blender_water_shader(self):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        for portrait, duct in ((False, False), (True, False), (True, True)):
            with self.subTest(portrait=portrait, duct=duct):
                self.check_water(bpy, portrait, duct)

    def check_water(self, bpy, portrait, duct):
        mat = film._material(duct, portrait=portrait)
        try:
            tree = mat.node_tree
            surface = tree.nodes.get("Material Output").inputs["Surface"]
            original = surface.links[0].from_socket
            glint._water_shader(tree, portrait=portrait, duct=duct)
            added = surface.links[0].from_node
            self.assertEqual(added.type, "ADD_SHADER")
            self.assertEqual(added.inputs[0].links[0].from_socket, original)
            emission = added.inputs[1].links[0].from_node
            self.assertEqual(emission.inputs["Color"].links[0].from_node.attribute_name, "tear_reflection")
            camera = emission.inputs["Strength"].links[0].from_node.inputs["Value"].links[0].from_node
            self.assertEqual(camera.inputs[0].links[0].from_socket.name, "Is Camera Ray")
            self.assertEqual(camera.inputs[1].links[0].from_node.attribute_name, "tear_fluid")
        finally:
            bpy.data.materials.remove(mat)


if __name__ == "__main__":
    unittest.main(argv=["test_eye_glint"])
