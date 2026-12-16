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

    def test_both_emitters_fit_the_same_opening(self):
        x, lo, hi, sill, head = atelier.WINDOW
        for _, p, target, (width, height), power, _ in atelier.LIGHTS[:2]:
            self.assertGreater(p[0], x)
            self.assertEqual(target[1:], p[1:])
            self.assertGreater(p[1] - width / 2, lo)
            self.assertLess(p[1] + width / 2, hi)
            self.assertGreater(p[2] - height / 2, sill)
            self.assertLess(p[2] + height / 2, head)
            self.assertGreater(power, 0)

    def test_blender_data(self):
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
            atelier.studio(scene, True, look.lamp, look.shader, look.box)
            spot = look.lamp(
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
            self.assertEqual(len(cards), 3)
            small = cornea._window(spot.matrix_world, cornea._SIZE, 1.24, spot.data.color)
            _, _, key = eye_focus.diffuser(cards, small, np.array([0.0, -0.13, 0.73]))
            np.testing.assert_allclose(key[0][:3, 3], atelier.LIGHTS[0][1], atol=1e-5)
            rays = bpy.context.evaluated_depsgraph_get()
            sun = scene.objects["Late sun"]
            toward = sun.matrix_world.to_3x3() @ Vector((0, 0, 1))
            self.assertLess((toward + Vector(atelier.RAY).normalized()).length, 1e-5)
            for x in (-0.23, 0.0, 0.23):
                for z in (0.51, 0.727, 0.92):
                    hit, _, _, _, obj, _ = scene.ray_cast(rays, Vector((x, -0.11, z)), toward)
                    self.assertTrue(hit)
                    self.assertIn(obj.name, ("West pier", "Hall", "Window head"))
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
            bpy.data.scenes.remove(scene)


if __name__ == "__main__":
    unittest.main(argv=["test_atelier"])
