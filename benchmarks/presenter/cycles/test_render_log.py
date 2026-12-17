"""Restart rules for expensive Cycles captures, independent of Blender."""

import json
from pathlib import Path
import tempfile
import unittest

from types import SimpleNamespace
from render_log import Frames, verify_models, MODELS, digest, recipe


class RestartTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.job = dict(settings=dict(compare=False), samples=12, take="a")
        self.run = Frames(self.folder, self.job, False)

    def publish(self):
        with self.run.drawing(29) as path:
            path.write_bytes(b"frame")
            self.assertFalse(self.run.paths(29)[0].exists())
        self.assertTrue(self.run.ready(29))

    def test_optical_settings_cannot_mix_between_frames(self):
        fixed = dict(
            samples=15,
            taps=3,
            density=0.55,
            filter=0.8,
            fstop=7.1,
            yaw=0,
            pitch=0,
            compare=False,
            oidn=None,
        )

        def job(threads=1, mode="FIXED", **options):
            return recipe(
                SimpleNamespace(**fixed, **options), b"same", {}, "cpu",
                threads=threads, threads_mode=mode,
            )

        baseline = job()
        folder = self.folder / "fixed"
        Frames(folder, baseline, False)
        self.assertEqual(baseline["settings"]["threads"], 1)
        self.assertEqual(baseline["settings"]["threads_mode"], "FIXED")
        for count, mode in [(2, "FIXED"), (1, "AUTO"), (4, "AUTO")]:
            with self.assertRaisesRegex(ValueError, "renderer changed"):
                Frames(folder, job(count, mode), True)
        for count, mode in [(False, "AUTO"), (0, "FIXED"), (1, "unknown")]:
            with self.assertRaisesRegex(ValueError, "thread count"):
                job(count, mode)
        Frames(folder, job(), True)
        box = [0.25, 0.125, 0.75, 0.68]
        with self.assertRaises(ValueError):
            Frames(folder, job(subject_box=box, outer_samples=1), True)
        focus = self.folder / "focus"
        Frames(focus, job(subject_box=box, outer_samples=1), False)
        with self.assertRaises(ValueError):
            Frames(focus, job(subject_box=box, outer_samples=2), True)
        with self.assertRaises(ValueError):
            Frames(focus, job(subject_box=[0.2, *box[1:]], outer_samples=1), True)
        for light in ("front", "left", "right", "overhead", "warm", "cool", "rim"):
            alternative = job(portrait_light=light)
            self.assertEqual(alternative["settings"]["portrait_light"], light)
            with self.assertRaises(ValueError):
                Frames(folder, alternative, True)
        for name in (
            "detail",
            "portrait_surface",
            "portrait_fill",
            "skin_finish",
            "specialize_skin",
            "skin_signal",
            "skin_balance",
            "dentine",
            "tongue_surface",
            "atelier",
            "window_light",
            "phone_sensor",
            "guide_detail",
            "lid_follow",
            "lid_fit",
            "round_rim",
            "brow_fibres",
            "brow_detail",
            "lash_fan",
            "parting",
            "fine_locks",
            "hair_breakup",
            "portrait_hair",
            "settle_crown",
            "waterline_tint",
            "trough_balance",
            "duct_balance",
            "weathering",
            "eye_glint",
            "iris_light",
            "pane_glint",
            "soft_limbus",
            "lip_film",
            "perfusion",
            "fabric",
            "neck_drape",
            "neck_balance",
        ):
            with self.subTest(option=name):
                self.assertEqual(job(**{name: False}), baseline)
                alternative = job(**{name: True})
                self.assertIs(alternative["settings"][name], True)
                with self.assertRaises(ValueError):
                    Frames(folder, alternative, True)

    def test_restart_after_draw_failure(self):
        with self.assertRaises(InterruptedError):
            with self.run.drawing(29) as path:
                path.write_bytes(b"partial")
                raise InterruptedError
        self.assertFalse(self.run.ready(29))
        self.publish()
        other = Frames(self.folder, self.job, True)
        self.assertTrue(other.ready(29))
        with self.assertRaises(FileExistsError):
            Frames(self.folder, self.job, False)
        for change in (dict(samples=24), dict(take="changed")):
            with self.assertRaises(ValueError):
                Frames(self.folder, self.job | change, True)

    def test_modified_image_and_wrong_ledger(self):
        self.publish()
        (final,) = self.run.paths(29)
        final.write_bytes(b"altered")
        with self.assertRaisesRegex(ValueError, "Changed image"):
            self.run.ready(29)
        final.write_bytes(b"frame")
        receipt = self.run.receipt(29)
        doc = json.loads(receipt.read_text())
        receipt.write_text(json.dumps(doc | dict(render="stale")))
        with self.assertRaisesRegex(ValueError, "Wrong receipt"):
            self.run.ready(29)
        receipt.unlink()
        with self.assertRaisesRegex(ValueError, "Missing receipt"):
            self.run.ready(29)

    def test_never_replaces_a_conflict(self):
        self.publish()
        with self.assertRaisesRegex(ValueError, "Recomputed"):
            with self.run.drawing(29) as path:
                path.write_bytes(b"other")
        self.assertTrue(self.run.ready(29))
        self.run.paths(29)[0].unlink()
        self.assertFalse(self.run.ready(29))
        self.publish()

    def test_dual_outputs_and_missing_comparison(self):
        pair = Frames(self.folder / "pair", {"settings": {"compare": True}}, False)

        def draw():
            with pair.drawing(10) as path:
                path.write_bytes(b"primary")
                Path(str(path) + ".rg.png").write_bytes(b"reference")

        draw()
        final, other = pair.paths(10)
        old = final.stat()
        self.assertTrue(pair.ready(10))
        other.unlink()
        self.assertFalse(pair.ready(10))
        draw()
        self.assertEqual(final.stat().st_ino, old.st_ino)
        self.assertEqual(other.read_bytes(), b"reference")

    def test_models_are_bound_to_the_take(self):
        models = {}
        for name in MODELS:
            p = self.folder / f"{name}.glb"
            p.write_bytes(name.encode())
            models[name] = dict(bytes=len(name), sha256=digest(p))
        verify_models(self.folder, dict(models=models))
        (self.folder / "eyes.glb").write_bytes(b"nose")
        with self.assertRaisesRegex(ValueError, "eyes.glb"):
            verify_models(self.folder, dict(models=models))
        del models["eyes"]
        with self.assertRaisesRegex(ValueError, "six"):
            verify_models(self.folder, dict(models=models))


if __name__ == "__main__":
    unittest.main()
