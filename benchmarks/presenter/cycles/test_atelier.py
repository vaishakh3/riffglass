"""Geometry checks for the optional room. The final test needs Blender, with no rendering."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import atelier


class AtelierTest(unittest.TestCase):
    def test_shade_on_the_presenter(self):
        for x in (-0.26, 0, 0.26):
            for y in (-0.19, 0, 0.18):
                for z in (0.18, 0.655, 0.96):
                    self.assertFalse(atelier.sunlit((x, y, z)))
        self.assertTrue(atelier.sunlit((-0.325, 1.17, 0.72)))
        self.assertTrue(atelier.sunlit((0.23, atelier.WALL, 0.70)))
        self.assertFalse(atelier.sunlit((0.23, atelier.WALL, 1.15)))

    def test_emitters_fit_their_openings(self):
        x, *main = atelier.WINDOW
        self.assertLess(atelier.FROSTED[1], main[0])
        panes = (*atelier.LIGHTS[:2], *atelier.WINDOW_LIGHTS[:3], ("Cloud", *atelier.CLOUD))
        for name, p, target, (width, height), power, _ in panes:
            lo, hi, sill, head = atelier.FROSTED if name == "Cloud" else main
            self.assertGreater(p[0], x)
            self.assertEqual(target[1:], p[1:])
            self.assertGreater(p[1] - width / 2, lo)
            self.assertLess(p[1] + width / 2, hi)
            self.assertGreater(p[2] - height / 2, sill)
            self.assertLess(p[2] + height / 2, head)
            self.assertGreater(power, 0)

    def test_reflector_setup(self):
        self.assertIs(atelier.lighting(False, False), atelier.LIGHTS)
        self.assertIs(atelier.lighting(True, False), atelier.WINDOW_LIGHTS)
        with self.assertRaisesRegex(ValueError, "split window"):
            atelier.lighting(False, True)
        lights = atelier.lighting(True, True)
        self.assertEqual([v[0] for v in lights].count("Bounce"), 1)
        self.assertEqual([v[1:] for v in lights].count(atelier.CLOUD), 1)
        self.assertNotIn(atelier.PANEL, [v[1:] for v in lights])
        self.assertLess(lights[0][4], atelier.WINDOW_LIGHTS[0][4])
        self.assertGreater(lights[-1][4], atelier.WINDOW_LIGHTS[-1][4])

    def test_blender_data(self):
        for window_light in (False, True):
            with self.subTest(window_light=window_light):
                self._install(window_light)

        self._install(True, fill=True)

    def _install(self, window_light, fill=False):
        try:
            import bpy
        except ImportError:
            self.skipTest("requires Blender")
        if not bpy.app.background:
            self.skipTest("only run this data test in background mode")
        from mathutils import Vector
        import numpy as np
        import look
        import eye_focus
        import tearfilm_soft as cornea

        window = bpy.context.window
        before = window.scene
        scene = bpy.data.scenes.new("Room data test")
        try:
            window.scene = scene
            lens = bpy.data.cameras.new("Phone")
            camera = bpy.data.objects.new("Shot", lens)
            scene.collection.objects.link(camera)
            scene.camera = camera
            camera.location = (0.045, -0.8, 0.753)
            look.aim(camera, (0, -0.079, 0.681))
            lens.dof.focus_distance = 0.678
            lens.dof.aperture_fstop = 7.1
            bpy.context.view_layer.update()
            pose = camera.matrix_world.copy()
            light = atelier.studio(scene, True, look.lamp, look.shader, look.box, window_light=window_light, fill=fill)
            spot = light(
                "Eye light", cornea._LIGHT, (0, -0.13, 0.73), cornea._SIZE, 1.24, (1, 0.976, 0.946)
            )
            bpy.context.view_layer.update()
            self.assertEqual(scene.camera, camera)
            self.assertEqual(pose, camera.matrix_world)
            self.assertAlmostEqual(lens.dof.focus_distance, 0.678)
            self.assertAlmostEqual(lens.dof.aperture_fstop, 7.1, places=5)
            meshes = [o.data for o in scene.objects if o.type == "MESH"]
            self.assertTrue(all(len(m.vertices) > 0 and len(m.polygons) > 0 for m in meshes))
            self.assertTrue(all(p.area > 0 for m in meshes for p in m.polygons))
            self.assertFalse(
                any(n.type == "TEX_IMAGE" for m in meshes for n in m.materials[0].node_tree.nodes)
            )
            cards = cornea._studio(scene, 0.38, spot)
            sky = atelier.lighting(window_light, fill)
            self.assertEqual(len(cards), len(sky))
            location, extent, power = (
                (atelier.CLOUD[0], atelier.CLOUD[2], atelier.CLOUD[3])
                if window_light
                else (cornea._LIGHT, cornea._SIZE, 1.24)
            )
            if fill:
                location, _, extent, power, _ = atelier.PANEL
            np.testing.assert_allclose(spot.location, location, atol=1e-5)
            np.testing.assert_allclose((spot.data.size, spot.data.size_y), extent, atol=1e-5)
            self.assertAlmostEqual(spot.data.energy, power, places=5)
            small = cornea._window(spot.matrix_world, extent, power, spot.data.color)
            _, _, key = eye_focus.diffuser(cards, small, np.array([0.0, -0.13, 0.73]))
            np.testing.assert_allclose(key[0][:3, 3], sky[0][1], atol=1e-5)
            rays = bpy.context.evaluated_depsgraph_get()
            sun, = (obj for obj in scene.objects if obj.type == "LIGHT" and obj.data.type == "SUN")
            toward = sun.matrix_world.to_3x3() @ Vector((0, 0, 1))
            self.assertLess((toward + Vector(atelier.RAY).normalized()).length, 1e-5)
            for x in (-0.23, 0.0, 0.23):
                for z in (0.51, 0.727, 0.92):
                    hit, _, _, _, obj, _ = scene.ray_cast(rays, Vector((x, -0.11, z)), toward)
                    self.assertTrue(hit)
                    shade = ("West pier", "Hall", "Window head")
                    if window_light:
                        shade += ("West mullion", "West apron", "West lintel", "Frosted pane")
                    self.assertIn(obj.name, shade)
            if fill:
                origin = Vector((0.0, -0.13, 0.73))
                ray = spot.location - origin
                hit = scene.ray_cast(rays, origin, ray.normalized(), distance=ray.length)[0]
                self.assertFalse(hit)
            elif window_light:
                origin = Vector((0.0, -0.13, 0.73))
                ray = (spot.location - origin).normalized()
                hit, point, _, _, obj, _ = scene.ray_cast(rays, origin, ray)
                self.assertTrue(hit)
                self.assertEqual(obj.name, "Frosted pane")
                self.assertGreater((point - origin).length, (spot.location - origin).length)
            # A patch of rear wall must see both the sun and real intervening leaves.
            leaves, lit = 0, 0
            for x in np.linspace(0.1, 0.39, 17):
                for z in np.linspace(0.42, 0.95, 24):
                    point = Vector((x, atelier.WALL - 0.001, z))
                    if not atelier.sunlit(point):
                        continue
                    hit, _, _, _, obj, _ = scene.ray_cast(rays, point, toward)
                    leaves += int(hit and obj.name.startswith("Leaf"))
                    lit += int(not hit)
            self.assertGreater(leaves, 0)
            self.assertGreater(lit, 0)
            print(
                "Room meshes",
                len(meshes),
                "polygons",
                sum(len(m.polygons) for m in meshes),
                "leaf-shadow probes",
                leaves,
                "sunlit probes",
                lit,
            )
        finally:
            window.scene = before
            # Release our test objects as well, so Blender does not suffix
            # the second room's landmark and light names with .001.
            for obj in tuple(scene.objects):
                if obj.users == 1:
                    bpy.data.objects.remove(obj, do_unlink=True)
            bpy.data.scenes.remove(scene)


if __name__ == "__main__":
    unittest.main(argv=["test_atelier"])
