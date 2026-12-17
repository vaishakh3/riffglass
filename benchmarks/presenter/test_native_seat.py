"""Room geometry and source conservation, without Blender or rendering."""

from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np

from cycles.atelier import RAY, WALL, sunlit
from meshfile import glb
import native_seat as seat


HERE = Path(__file__).resolve().parent
STUDIO = (HERE / "studio.rg").read_text("utf-8")


class NativeSeatTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.parts = seat.build()
        cls.binary = glb(cls.parts)

    def test_room_has_depth_and_finite_indexed_geometry(self):
        self.assertLess(len(self.binary), 300 * 1024)
        self.assertLess(sum(len(p["triangles"]) for p in self.parts), 6500)
        self.assertEqual(len({p["name"] for p in self.parts}), len(self.parts))
        self.assertEqual(self.binary, glb(seat.build()))
        for part in self.parts:
            positions = part["positions"]
            a, b, c = positions[part["triangles"]].transpose(1, 0, 2)
            self.assertTrue(np.isfinite(positions).all())
            self.assertTrue((positions[:, 2] < -4.9).all())
            self.assertGreater(np.linalg.norm(np.cross(b - a, c - a), axis=1).min(), 0)
            self.assertNotIn("poses", part)
        depths = {p["name"]: -p["positions"][:, 2].mean() / 10 for p in self.parts}
        self.assertLess(depths["Blade0"], depths["Bow"])
        self.assertLess(depths["Bow"], depths["Plaster"])
        self.assertAlmostEqual(depths["Plaster"], WALL)

    def test_window_matches_the_offline_opening_and_sun(self):
        rng = np.random.default_rng(19)
        samples = rng.uniform([-0.75, 0.8, -0.3], [1, WALL, 1.5], (1000, 3))
        expected = [sunlit(xyz) for xyz in samples]
        self.assertTrue(any(expected) and not all(expected))
        np.testing.assert_array_equal(seat._lit(*samples.T), expected)
        wall = next(p for p in self.parts if p["name"] == "Plaster")
        encoded = wall["glow"]
        self.assertEqual(encoded.shape, (352, 256, 3))
        self.assertGreater(int(encoded.max()) - int(encoded.min()), 70)
        # A stationary upper leaf must shadow the opening at its geometric projection.
        leaf = next(p for p in self.parts if p["name"] == "Blade0")
        xyz = leaf["positions"].reshape(-1, 7, 3)[:, 3]
        xyz = xyz[:, [0, 2, 1]] * [0.1, -0.1, 0.1]
        projected = xyz + ((WALL - xyz[:, 1:2]) / RAY[1]) * RAY
        projected = projected[seat._lit(*projected.T)]
        self.assertGreater(len(projected), 0)
        bounds = wall["positions"][:, [0, 1]] / 10
        uv = (projected[:, [0, 2]] - bounds.min(0)) / np.ptp(bounds, axis=0)
        i, j = np.floor(uv * encoded.shape[1::-1]).astype(int).T
        self.assertLess(encoded[-1 - j, i, 1].mean(), 110)

    def test_seat_corners_are_immune_to_the_head_rig(self):
        from validate_portrait import static_room, world

        with TemporaryDirectory() as temp:
            folder = Path(temp)
            _, record = seat.install(STUDIO, folder)
            parts = {}
            static_room(folder, parts, record)
            self.assertEqual(len(parts), len(self.parts))
            for (actor, name), (base, triangles, shapes) in parts.items():
                self.assertEqual(actor, "windowSeat")
                self.assertFalse(shapes)
                moved = world(base, shapes, actor, None, 21, name)
                np.testing.assert_array_equal(base[triangles], moved[triangles])
            with self.assertRaisesRegex(ValueError, "triangle count"):
                static_room(folder, {}, dict(record, triangles=0))

    def test_generated_stage_remains_separate(self):
        from native_window import stage as window

        with TemporaryDirectory() as temp:
            folder = Path(temp)
            before = window(STUDIO, "mira", fill=True)
            (folder / "face.glb").write_bytes(b"cached face")
            script, receipt = seat.install(before, folder)
            self.assertEqual(receipt["sha256"], sha256(self.binary).hexdigest())
            self.assertEqual(receipt["bytes"], len(self.binary))
            self.assertEqual(receipt["triangles"], sum(len(p["triangles"]) for p in self.parts))
            self.assertEqual((folder / "seat.glb").read_bytes(), self.binary)
            self.assertEqual((folder / "face.glb").read_bytes(), b"cached face")
            self.assertIn('object3d("windowSeat", seatGeometry, seatOrigin)', script)
            self.assertEqual(script.replace(seat.DECLARATION, "").replace(", windowSeat", ""), before)
            with self.assertRaises(FileExistsError):
                seat.install(before, folder)
            with self.assertRaises(ValueError):
                seat.stage(script)
