"""Verify the inspection pinhole, SDK morph isolation and resume bindings without Blender."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

import numpy as np

from bridge import Actor
from render_log import Frames, MODELS
from source_view import Inspection, Lens, POSES, arguments, validate, _aim


def camera():
    c, s = np.cos(0.13), np.sin(0.13)
    return dict(
        R=[[c, 0, s], [0, 1, 0], [-s, 0, c]],
        t=[2.25, -7, -730],
        principal=[489.2, 716.125],
        f=3631.0,
    )


def actor(shapes):
    model = Actor.__new__(Actor)
    model.index, model.shapes = 0, shapes
    model.vertices = np.array([[0.03, 0.735, 0.15]], dtype=np.float32)
    model.normals = np.array([[0, 0, 1]], dtype=np.float32)
    model.defaults = np.ones(len(shapes))
    model.deltas = [(np.eye(3)[:1] * (i + 1), np.zeros((1, 3))) for i in range(len(shapes))]
    model.joints = {"head": 2}
    model.shares = [np.ones((1, 1))]
    model.inverse = np.eye(4)[None, ...]
    model.inverse[0, :3, 3] = [0, -0.69, -0.032]
    return model


class InspectionTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = p = Path(temp.name)
        (p / "guides.npz").write_bytes(b"guide")
        self.fit = dict(sourceCamera=camera())
        (p / "fit.json").write_text(json.dumps(self.fit))
        models = {k: k for k in MODELS}
        key = dict(
            format="riffglass.portrait/v1", id="test", rig="adult-hm08-split/v1",
            neutralSha256="bind", guidesSha256=sha256(b"guide").hexdigest(),
        )
        meta = dict(
            key, sourceCamera=camera(), source=dict(width=1122, height=1402),
            models={**models, "eyes-studio": "other"},
        )
        body = json.dumps(meta, sort_keys=True, separators=(",", ":")).encode()
        key["sha256"] = meta["sha256"] = sha256(body).hexdigest()
        (p / "identity.json").write_text(json.dumps(meta))
        self.take = dict(performer="mira", identity=key, camera="phone", models=models)
        actors = dict(
            face=actor([k for k in POSES if k != "neutral"]),
            hair=actor([]), brows=actor(["brow"]), outfit=actor(["inhale"]),
            eyes=actor(["look", "up", "blink", "cheek"]),
            oral=actor(["open", "smile", "wide", "round", "seal"]),
        )
        actors["outfit"].joints = {}
        self.src = SimpleNamespace(actors=actors, gltf={}, view=None, fps=24)
        self.cfg = SimpleNamespace(
            source_view=p, project=p, source_height=None, source_pose=list(POSES),
            source_smooth=False, source_light_yaw=0, source_fixate=False,
        )

    def test_project_pixel_centres(self):
        cam = camera()
        p = np.array([[12, 670, 130], [-25, 725, 160], [-46, 745, 120]], float)
        q = (p - [0, 727, 130]) @ np.array(cam["R"]).T + cam["t"]
        expected = cam["principal"] + [cam["f"], -cam["f"]] * q[:, :2] / -q[:, 2:]
        size = (1122, 1402)
        for height in (None, 701, 413):
            lens = Lens(cam, size, height)
            view = np.c_[p * 0.001, np.ones(len(p))] @ np.linalg.inv(lens.camera).T
            focal = 0.5 / np.tan(lens.optics["yfov"] / 2)
            box = view[:, :2] * focal / -view[:, 2:3] - lens.shift
            ratio = lens.aspect[1] / lens.aspect[0]
            dims = np.array([lens.width, lens.height])
            raster = dims / 2 + lens.height * box * [ratio, -1]
            np.testing.assert_allclose(raster * size / dims - 0.5, expected, atol=1e-9, rtol=0)
        for bad in ({"f": -1}, {"R": np.diag([1, 1, -1])}, {"t": [1, np.inf, 2]}):
            with self.assertRaises(ValueError):
                Lens(dict(cam, **bad), size)

    def test_bind_pose_and_cross_actor_targets(self):
        shot = Inspection(self.src, self.take, self.cfg)
        first = shot.at(0)
        first.camera[:] = 0
        for i, label in enumerate(shot.poses):
            frame = shot.at(i)
            self.assertEqual(frame.camera[3, 3], 1)
            for name, pose in frame.poses.items():
                model = shot.actors[name]
                keys = {key for key, value in pose.weights.items() if value}
                self.assertEqual(keys, set(model.shapes) & set(POSES[label]))
                expected = model.vertices.astype(float)
                for key in keys:
                    expected += model.deltas[model.shapes.index(key)][0]
                np.testing.assert_array_equal(expected, pose.vertices)
                for joint in pose.joints.values():
                    np.testing.assert_allclose(joint @ model.inverse[0], np.eye(4))
        self.assertEqual(shot.at(shot.poses.index("smile")).poses["eyes"].weights["cheek"], 1)
        with self.assertRaises(ValueError):
            shot.at(0.5)

    def test_identity_camera_assets_and_guide_must_match(self):
        for key in ("sha256", "neutralSha256"):
            bad = dict(self.take, identity={**self.take["identity"], key: "wrong"})
            with self.assertRaises(ValueError):
                Inspection(self.src, bad, self.cfg)
        studio = dict(self.take, camera="studio")
        with self.assertRaises(ValueError):
            Inspection(self.src, studio, self.cfg)
        studio["models"] = dict(studio["models"], eyes="other")
        Inspection(self.src, studio, self.cfg)
        (self.path / "fit.json").write_text(json.dumps(dict(sourceCamera=dict(camera(), f=1700))))
        with self.assertRaises(ValueError):
            Inspection(self.src, self.take, self.cfg)
        (self.path / "fit.json").write_text(json.dumps(self.fit))
        (self.path / "guides.npz").write_bytes(b"changed")
        with self.assertRaises(ValueError):
            Inspection(self.src, self.take, self.cfg)

    def test_pivots_are_bound_to_identity_and_used_for_fixation(self):
        from unittest.mock import patch
        from tearfilm_soft import _pivot

        x = np.linspace(0.014, 0.041, 15)
        rims = np.array([np.column_stack((x, x * 0 + y, x * 0 + 0.130)) for y in (0.734, 0.726)])
        np.testing.assert_allclose(_pivot(rims, 1.25) - _pivot(rims), [0, 0.00125, 0], atol=1e-12)
        path = self.path / "identity.json"
        meta = json.loads(path.read_bytes())
        del meta["sha256"]
        lifts = meta["eyePivotLiftMm"] = [1.25, 0.62]
        meta["irisScale"] = 0.925
        folds = meta["upperLidFold"] = dict(
            method="upper-lid-ridge/v1", heightMm=[[2, 2, 2.5], [3, 2.5, 3]],
            confidence=[0.86, 0.75],
        )
        crease = meta["lowerLidCrease"] = dict(
            method="lower-lid-trough/v1", belowMm=[[6.0] * 5, [6.5] * 5], contrast=[0.16, 0.13]
        )
        body = json.dumps(meta, sort_keys=True, separators=(",", ":")).encode()
        self.take["identity"]["sha256"] = meta["sha256"] = sha256(body).hexdigest()
        path.write_text(json.dumps(meta))
        with self.assertRaisesRegex(ValueError, "identity"):
            Inspection(self.src, self.take, self.cfg)
        self.take["identity"]["eyePivotLiftMm"] = lifts
        with self.assertRaisesRegex(ValueError, "identity"):
            Inspection(self.src, self.take, self.cfg)
        self.take["identity"]["upperLidFold"] = folds
        with self.assertRaisesRegex(ValueError, "identity"):
            Inspection(self.src, self.take, self.cfg)
        self.take["identity"]["lowerLidCrease"] = crease
        with self.assertRaisesRegex(ValueError, "identity"):
            Inspection(self.src, self.take, self.cfg)
        self.take["identity"]["irisScale"] = 0.925
        self.cfg.source_fixate = True
        with patch("source_view._fixation", return_value={"weights": {}}) as fn:
            Inspection(self.src, self.take, self.cfg)
            self.assertEqual(fn.call_args.args[2], lifts)

    def test_stills_are_separate_from_film_and_other_recipes(self):
        base = dict(version=1, shot=dict(name="Mira", frames=120), settings=dict(compare=False))
        folder = self.path / "stills"

        def job(**fields):
            cfg = SimpleNamespace(**{**vars(self.cfg), **fields})
            return Inspection(self.src, self.take, cfg).record(base)

        self.assertNotEqual(job()["version"], 1)
        self.assertEqual(job()["captureShot"], base["shot"])
        self.assertEqual(job()["shot"]["frames"], len(POSES))
        Frames(folder, job(), False)
        Frames(folder, job(), True)
        for other in (
            base, job(source_pose=list(reversed(POSES))), job(source_height=531),
            job(source_light_yaw=30), job(source_smooth=True),
        ):
            with self.assertRaises(ValueError):
                Frames(folder, other, True)

    def test_binocular_fixation_is_bounded(self):
        pivot = np.array([[-0.03, 0.72, 0.12], [0.03, 0.72, 0.12]])
        target = np.array([0.01, 0.69, 0.88])
        move = np.broadcast_to(np.eye(3, 2) * 0.001, (2, 3, 2))
        on_axis = pivot + (target - pivot) * 0.016
        for weights in ([0.46, -0.72], [1.4, -0.3]):
            apex = on_axis - move @ weights
            solution = _aim(pivot, apex, move, target)
            self.assertEqual(solution["limited"], weights[0] > 1)
            w = list(solution["weights"].values())
            self.assertLessEqual(max(map(abs, w)), 1)
            for side in ("right", "left"):
                self.assertLess(solution["correctedDegrees"][side], solution["neutralDegrees"][side])
            if not solution["limited"]:
                np.testing.assert_allclose(w, weights, atol=1e-11)
        with self.assertRaises(ValueError):
            _aim(pivot, apex, np.zeros_like(move), target)

    def test_fixation_only_changes_eye_weights_and_survives_orbits(self):
        from unittest.mock import patch

        solution = dict(weights=dict(look=-0.43, up=0.51))
        self.cfg.source_fixate = True
        with patch("source_view._fixation", return_value=solution):
            shot = Inspection(self.src, self.take, self.cfg)
        for i, name in enumerate(shot.poses):
            state = shot.at(i)
            np.testing.assert_allclose(state.camera, shot.lens.camera)
            state.camera[0, 3] += 0.04
            eyes = state.poses["eyes"].weights
            self.assertEqual(eyes["look"], -0.43)
            self.assertEqual(eyes["up"], 0.51)
            self.assertEqual(eyes["blink"], float(name == "blink"))
            self.assertEqual(eyes["cheek"], float(name in ("smile", "cheek")))
            self.assertEqual(state.poses["outfit"].weights["inhale"], 0)
        self.assertEqual(shot.info["fixation"], solution)

    def test_default_flags_do_not_change_film(self):
        parser = argparse.ArgumentParser()
        parser.set_defaults(
            taps=3, phone_sensor=False, lid_follow=False, lid_fit=False, atelier=False,
            window_light=False, pane_glint=False,
        )
        arguments(parser)
        film = parser.parse_args([])
        validate(parser, film)
        self.assertEqual(film.taps, 3)
        still = parser.parse_args(["--source-view", str(self.path)])
        validate(parser, still)
        self.assertEqual((still.taps, still.source_pose), (1, ["neutral"]))


if __name__ == "__main__":
    unittest.main()
