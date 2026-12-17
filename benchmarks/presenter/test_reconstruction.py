"""Tests for the portrait input, camera, identity cache and actual adult template."""

from copy import deepcopy
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import tempfile
import unittest

import numpy as np
from PIL import Image, features

import read
import rig
from head import SOURCE
from portrait import asset, source
from portrait.diagnostics import geometry, measure
from portrait.fit import ANCHORS, _basis, _samples, _support, _width, fit, project

MARA = Path(__file__).resolve().parent / "portrait" / "fixtures" / "mara"


class Annotation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rgb, cls.camera, cls.ann = source.load(MARA / "mara.png", MARA / "landmarks.json")

    def test_original(self):
        self.assertEqual(self.rgb.shape, (1402, 1122, 3))
        self.assertEqual(self.camera["cropXYXY"], [278, 286, 861, 1105])
        self.assertEqual(self.ann["identity"], "mara")
        self.assertEqual(
            self.camera["sha256"], "875ad516e00a20f54b47aba1bf6089cec343ccafb13e1484d8278b1f7179ab53"
        )
        self.assertEqual(
            self.camera["landmarksSha256"], sha256((MARA / "landmarks.json").read_bytes()).hexdigest()
        )

    def test_oriented_centres(self):
        for fmt in ["JPEG", "PNG"] + (["WEBP"] if features.check("webp") else []):
            with self.subTest(fmt=fmt):
                raw = Image.new("RGB", (20, 10), "#cccccc")
                raw.paste((30, 45, 60), (0, 0, 10, 10))
                exif = raw.getexif()
                exif[274] = 6
                buf = BytesIO()
                raw.save(buf, format=fmt, exif=exif.tobytes())
                rgb, info = source.image(buf.getvalue())
                self.assertEqual(info["sourceSize"], [20, 10])
                self.assertEqual(info["orientation"], 6)
                self.assertEqual(rgb.shape, (20, 10, 3))
                self.assertLess(rgb[2].mean(), rgb[-3].mean())

    def test_reject_unflattened_alpha(self):
        buf = BytesIO()
        Image.new("RGBA", (25, 24)).save(buf, format="PNG")
        with self.assertRaisesRegex(ValueError, "opaque"):
            source.image(buf.getvalue())

    def test_json(self):
        for payload in (b'{"x":3,"x":0}', b'{"x":NaN}', b"[1e9999]", b"[[Infinity]]"):
            with self.assertRaises(ValueError):
                source.decode(payload)

    def test_bad_correspondence(self):
        for path, value, message in [
            (("identity",), "../mara", "identity"),
            (("image", "width"), 10, "dimensions"),
            (("image", "sha256"), "0" * 64, "source"),
            (("focalPixels",), 1, "lens"),
            (("points", "leftCorner", "confidence"), False, "leftCorner"),
            (("points", "tip", "set"), "hold", "visible"),
            (("points", "leftInnerEye", "visible"), False, "visible"),
            (("points", "seam", "xy"), [10, 100], "eye, nose"),
            (("points", "leftRim", "xy"), [1121.5, 409], "leftRim"),
            (("contours", "iris"), [[400, 608], [450, 609]], "upright"),
            (("contours", "nose"), None, "nose"),
            (("contours", "nostrils", 1), [[1, 1]] * 3, "nostrils"),
            (("contours", "seam"), [[3, 8], [3, 9]], "seam"),
            (("contours", "lips", 3), [8, 1401.3], "lips"),
            (("contours", "eyes", 1), [], "eyes"),
            (("groom",), "missing", "groom"),
            (("crew",), True, "crew"),
            (("crew",), {"raise": 1}, "crew"),
            (("crew",), {"rise": True}, "crew"),
            (("crew",), {"band": -1}, "crew"),
        ]:
            with self.subTest(path=path):
                ann = deepcopy(self.ann)
                item = ann
                for k in path[:-1]:
                    item = item[k]
                item[path[-1]] = value
                with self.assertRaisesRegex(ValueError, message):
                    source.validate(ann, self.camera)

    def test_require_independent_evaluation(self):
        ann = deepcopy(self.ann)
        for point in ann["points"].values():
            point["set"] = "fit"
        with self.assertRaisesRegex(ValueError, "Reserve"):
            source.validate(ann, self.camera)


class Registration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        _, _, cls.ann = source.load(MARA / "mara.png", MARA / "landmarks.json")
        cls.head, cls.basis = rig.template(
            "mira",
            {},
            refine=True,
            mandible=True,
            nasal_shape=True,
            alar_roll=True,
            smile_shape=True,
            sockets=True,
            chin_shape=True,
            incisor_contours=True,
            portrait_map=True,
            independent_cheeks=True,
        )
        cls.candidate = fit(cls.head, cls.basis, SOURCE, cls.ann)

    def test_ear_relief_is_static_across_expressions(self):
        from portrait.pinna import sculpt
        from test_structure import _fit as scalp_samples

        head, poses, _, _, _, params = self.candidate[:6]
        keys = list(self.head)
        index = {i: j for j, i in enumerate(keys)}
        q = np.array(list(self.head.values())) * 100
        support = _support(q, keys, SOURCE)
        _, matrix = _basis(q, *support)
        raw = q + matrix @ params[7:]
        before = dict(zip(keys, raw / 100, strict=True))
        np.testing.assert_array_equal(scalp_samples(before), scalp_samples(head))
        fixed = set(SOURCE["neck"]) | {i for row in ANCHORS.values() for i in row}
        trial = raw[None].copy()
        sculpt(trial, q, keys, SOURCE)
        offset = trial[0] - raw
        np.testing.assert_array_equal(offset[[index[i] for i in fixed]], 0)
        self.assertLess(np.linalg.norm(offset, axis=1).max(), 2.8)
        self.assertFalse(offset[q[:, 2] > 60].any())
        for rim, ridge, bowl in ((5414, 5507, 5542), (12013, 12106, 12141)):
            # More height on the helix and more depth between the inner
            # ridge and the bowl. Verify on the actual fitted head.
            self.assertGreater(offset[index[rim], 1], 1.5)
            self.assertGreater(offset[index[ridge], 2] - offset[index[bowl], 2], 0.8)
        moved = np.flatnonzero(offset.any(1))
        fitted = np.array(list(head.values()))[moved] * 100
        np.testing.assert_allclose(fitted, trial[0, moved], atol=1e-10, rtol=0)
        for name, pose in poses.items():
            start = np.asarray([self.basis[name][i] for i in keys]) * 100
            _, basis = _basis(q, *support, posed=start)
            shift = np.asarray([pose[i] for i in keys]) * 100 - (start + basis @ params[7:])
            np.testing.assert_allclose(shift[moved], offset[moved], atol=1e-10, rtol=0)

    def test_perspective_projection(self):
        cam = dict(principal=[511, 400], R=np.eye(3), t=np.array([0, 0, -800]), f=4000)
        uv, depth = project(np.array([[1, 730, 130], [1, 730, 230]]), cam)
        np.testing.assert_allclose(depth, [0.8, 0.7])
        np.testing.assert_allclose(uv, [[516, 385], [511 + 40 / 7, 400 - 120 / 7]])

    def test_mara_fit(self):
        head, poses, cam, names, p1, p2, before, after = self.candidate
        report = measure(self.ann, SOURCE, self.head, cam, names, p1, p2, before, after)
        for key, count in [("fit", 22), ("held", 7)]:
            self.assertEqual(report["fitted"][key]["n"], count)
            self.assertLess(report["fitted"][key]["meanPx"], report["cameraOnly"][key]["meanPx"])
        self.assertLess(report["fitted"]["fit"]["nme"], 0.022)
        self.assertLess(report["fitted"]["held"]["nme"], 0.042)
        self.assertLess(report["fitted"]["outlineHeldMAE"], report["cameraOnly"]["outlineHeldMAE"])
        self.assertEqual(len(head), 4244)
        self.assertEqual(poses.keys(), self.basis.keys())
        for before, after in [(self.head, head)] + [(self.basis[k], poses[k]) for k in poses]:
            stats = geometry((before, after), SOURCE)
            self.assertEqual(stats["triangles"], 8440)
            self.assertLess(stats["neckShiftMm"], 1e-8)
            self.assertGreater(stats["minProjectedAreaRatio"], 0.25)

    def test_independent_globe_pivots_preserve_gaze_and_lid_motion(self):
        from unittest.mock import patch

        from cast import CAMERAS, MAX_EYE_LIFT_MM, eye_lifts
        from eye_check import _centre
        from eyes import _Cornea, eyes, fit_eye_lifts
        from lid_rings import SEAMS

        head, poses = self.candidate[:2]
        pivots = fit_eye_lifts(head)
        self.assertTrue(all(0 < v <= MAX_EYE_LIFT_MM for v in pivots))
        self.assertEqual(eye_lifts({}), (0, 0))
        narrow = {k: p * [1, 0.5, 1] for k, p in head.items()}
        self.assertEqual(fit_eye_lifts(narrow), [0, 0])
        for view in CAMERAS.values():
            def generate(**kwargs):
                with patch.object(_Cornea, "texture", return_value=None):
                    parts = eyes(
                        head, poses["blink"], poses["cheek"], camera=view.eye,
                        lift="cheek", sockets=True, **kwargs
                    )
                return {part["name"]: part for part in parts}

            original, raised = generate(), generate(pivots=pivots)
            for tag, rows, mm in zip(("R", "L"), SEAMS, pivots, strict=True):
                for names in ("EyeUpper", "EyeLower"):
                    raw, fit = original[names + tag], raised[names + tag]
                    np.testing.assert_array_equal(raw["positions"], fit["positions"])
                    for k in ("blink", "cheek"):
                        np.testing.assert_array_equal(raw["poses"][k], fit["poses"][k])
                globe = raised["Eye" + tag]
                (i,) = np.flatnonzero((globe["uv"] == 0.5).all(axis=1))
                rim = np.array([[head[j] for j in row] for row in rows[:2]])
                pivot = _centre(rim, mm)
                axis = globe["positions"][i] - pivot
                lens = np.asarray(view.eye) * 10 - pivot
                np.testing.assert_allclose(axis / 0.1253, lens / np.linalg.norm(lens), atol=1e-11)
                self.assertGreater(globe["positions"][i, 1], original["Eye" + tag]["positions"][i, 1])

    def test_visible_fold_deforms_only_mobile_upper_lid(self):
        from types import SimpleNamespace

        from cycles.face_subdivision import FaceSubdivision, _REGIONS
        from cycles.orbit import Tissue
        from portrait.eyelid import fit_folds

        head, poses, camera = self.candidate[:3]
        rgb, _, _ = source.load(MARA / "mara.png", MARA / "landmarks.json")
        folds = fit_folds(rgb, self.ann, camera)
        ids = np.asarray(sorted(head))
        quads = np.searchsorted(ids, np.asarray(SOURCE["f"])[:, :, 0])
        parts = []
        for name, regions in _REGIONS.items():
            rows = [i for region in regions for i in SOURCE["regions"][region]]
            faces = quads[rows][:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
            parts.append(SimpleNamespace(name=name, faces=faces))

        def vertices(model):
            return np.asarray([model[i] for i in ids]) * 0.1

        p = vertices(head)
        face = SimpleNamespace(
            name="face", parts=parts, vertices=p, normals=np.zeros_like(p), colors=None,
            uvs=np.zeros_like(p[:, :2]), shares=[], deltas=[], joints={"head": np.eye(4)},
            inverse=np.eye(4)[None],
        )
        detail = FaceSubdivision(face, MARA.parents[2] / "source" / "portrait.json.gz")
        empty = SimpleNamespace(rows=[], faces=[])
        stock = Tissue(detail, face, empty, empty, "mira")
        fitted = Tissue(detail, face, empty, empty, "mira", folds=folds)
        pinned = np.r_[detail.rings["r-eye"][:5], detail.rings["l-eye"][:5]].ravel()
        for name, weights in (("neutral", {}), ("brow", {"brow": 1}), ("blink", {"blink": 1})):
            face.vertices = vertices(poses.get(name, head))
            face.weights = weights
            a, b = stock.deform(face), fitted.deform(face)
            np.testing.assert_array_equal(a[pinned], b[pinned])
            np.testing.assert_array_equal(a[stock.lower != 0], b[stock.lower != 0])
            if name == "blink":
                np.testing.assert_array_equal(a, b)
                continue
            changed = np.any(a != b, axis=1)
            triangles = detail.faces[changed[detail.faces].any(1)]
            self.assertGreater(changed.sum(), 100)
            self.assertLess(abs(a - b).max(), 0.0007)
            normals = []
            for surface in (a, b):
                u, v, w = surface[triangles].transpose(1, 0, 2)
                normals.append(np.cross(v - u, w - u))
            self.assertTrue((np.sum(normals[0] * normals[1], axis=1) > 0).all())

    def test_withheld_and_unseen_points_do_not_steer_the_camera_or_identity(self):
        ann = deepcopy(self.ann)
        for point in ann["points"].values():
            if point["set"] == "hold":
                point["xy"] = [88, 120]
        for tag in ["rightEar", "rightLobe"]:
            ann["points"][tag]["visible"] = False
        unobserved = fit(self.head, self.basis, SOURCE, ann)
        for tag in ["rightEar", "rightLobe"]:
            ann["points"][tag]["xy"] = [500, 500]
        for tag, p in self.ann["points"].items():
            if p["set"] == "hold":
                ann["points"][tag] = deepcopy(p)
        moved = fit(self.head, self.basis, SOURCE, ann)
        for ix in (4, 5):
            np.testing.assert_array_equal(moved[ix], unobserved[ix])
        np.testing.assert_array_equal(list(moved[0].values()), list(unobserved[0].values()))

    def test_held_outline_abscissas_do_not_move_the_jaw(self):
        ann = deepcopy(self.ann)
        contours = ann["contours"]
        outline = contours["outline"]
        samples = _samples(SOURCE, list(self.head), 100 * np.array(list(self.head.values())), contours)
        held = {tuple(row) for row in samples[1][1::2]}
        changed = 0
        for point in outline[len(contours["hairline"]) :]:
            if tuple(point) in held:
                point[0] += 50
                changed += 1
        self.assertGreater(changed, 1)
        candidate = fit(self.head, {}, SOURCE, ann)
        np.testing.assert_array_equal(candidate[5], self.candidate[5])
        np.testing.assert_array_equal(list(candidate[0].values()), list(self.candidate[0].values()))

    def test_outer_contour_leaves_landmarks_and_oral_rig_fixed(self):
        _, _, cam, names, _, params, _, after = self.candidate
        q = 100 * np.array(list(self.head.values()))
        keys = list(self.head)
        index = {i: j for j, i in enumerate(keys)}
        columns = [names.index(k) for k in ("jawContourShift", "cheekContourWidth")]
        support = _support(q, keys, SOURCE)
        _, modes = _basis(q, *support)
        lateral = modes[:, :, columns]
        fixed = {i for j in SOURCE["regions"]["mouth"] for i, _ in SOURCE["f"][j]}
        fixed.update(i for row in SOURCE["rings"]["mouth"] for i in row)
        fixed.update(i for row in ANCHORS.values() for i in row)
        fixed.update(SOURCE["neck"])
        np.testing.assert_array_equal(lateral[[index[i] for i in fixed]], 0)
        np.testing.assert_array_equal(lateral[:, 1:], 0)
        for pose in self.basis.values():
            posed = 100 * np.array([pose[i] for i in keys])
            _, shape = _basis(q, *support, posed=posed)
            np.testing.assert_array_equal(shape[:, :, columns], lateral)

        controls = params[7:].copy()
        controls[columns] = 0
        edges, scan, sense, *_ = _samples(SOURCE, keys, q, self.ann["contours"])
        before = _width(project(q + modes @ controls, cam)[0], edges, scan, sense) - scan[:, 0]
        for group in (slice(None, None, 2), slice(1, None, 2)):
            self.assertLess(abs(after[2][group]).mean(), abs(before[group]).mean())

    def test_neck_and_fold_guards(self):
        original = self.head
        moved = deepcopy(original)
        moved[SOURCE["neck"][0]] += 0.001
        with self.assertRaises(ValueError):
            geometry((original, moved), SOURCE)
        moved = deepcopy(original)
        a, b, *_ = SOURCE["f"][0]
        moved[a[0]] = moved[b[0]]
        with self.assertRaises(ValueError):
            geometry((original, moved), SOURCE)


class IdentityCache(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.output = self.root / "stage"
        self.output.mkdir()
        parts = {}
        for key in (*asset.NAMES, "eyes-studio"):
            data = key.encode()
            (self.root / (key + ".glb")).write_bytes(data)
            parts[key] = dict(bytes=len(data), sha256=sha256(data).hexdigest(), triangles=42)
        (self.root / "guides.npz").write_bytes(b"groom")
        self.info = asset.complete(
            self.root,
            dict(
                id="mara",
                models=parts,
                textureSize=1024,
                guidesSha256=sha256(b"groom").hexdigest(),
                neutralSha256="2" * 64,
                template="3" * 64,
            ),
        )

    def test_calibrations_and_bindings(self):
        shot = dict(performer="portrait", identity="mara")
        key = read.binding(shot, self.root, False)
        self.assertEqual(key, self.info["sha256"])
        for lens, file in (("phone", "eyes"), ("studio", "eyes-studio")):
            performance = {}
            actual = asset.instantiate(self.root, "mara", lens, self.output, performance)
            self.assertEqual(set(actual), set(asset.NAMES))
            self.assertEqual(actual["eyes"], self.info["models"][file])
            self.assertEqual((self.output / "eyes.glb").read_bytes(), file.encode())
            self.assertEqual(performance["identity"]["sha256"], key)
            self.assertTrue(performance["portraitMap"])
        for actor, path, stock in [
            (shot, None, False),
            (dict(performer="ines"), self.root, False),
            (shot, self.root, True),
            (dict(shot, identity="other"), self.root, False),
        ]:
            with self.assertRaises(ValueError):
                read.binding(actor, path, stock)

    def test_cache_binds_optional_iris_scale_for_both_lenses(self):
        from validate_portrait import bind_identity

        seed = {k: v for k, v in self.info.items() if k not in ("format", "rig", "sha256")}
        for invalid in (None, True, "1.0", 0.9, 1.05, [0.95]):
            asset.complete(self.root, dict(seed, irisScale=invalid))
            with self.assertRaisesRegex(ValueError, "iris scale"):
                asset.instantiate(self.root, "mara", "phone", self.output, {})
            self.assertFalse(list(self.output.iterdir()))
        baked = asset.complete(self.root, dict(seed, irisScale=0.95))
        self.assertNotEqual(baked["sha256"], self.info["sha256"])
        for lens in ("studio", "phone"):
            performance = {}
            asset.instantiate(self.root, "mara", lens, self.output, performance)
            self.assertEqual(performance["identity"]["irisScale"], 0.95)
            bind_identity(self.root, dict(geometry={}), performance, baked["guidesSha256"])
            del performance["identity"]["irisScale"]
            with self.assertRaisesRegex(ValueError, "Stale iris"):
                bind_identity(self.root, dict(geometry={}), performance, baked["guidesSha256"])

    def test_cache_binds_only_valid_pivot_offsets(self):
        seed = {k: v for k, v in self.info.items() if k not in ("format", "rig", "sha256")}
        for invalid in (None, "1", [0], [0, True], [0, -0.01], [1.4, 0], [1, 1, 1]):
            asset.complete(self.root, dict(seed, eyePivotLiftMm=invalid))
            with self.assertRaisesRegex(ValueError, "eye pivot"):
                asset.instantiate(self.root, "mara", "phone", self.output, {})
            self.assertFalse(list(self.output.iterdir()))
        shifts = [1.3, 0.96]
        baked = asset.complete(self.root, dict(seed, eyePivotLiftMm=shifts))
        self.assertNotEqual(baked["sha256"], self.info["sha256"])
        for lens in ("studio", "phone"):
            performance = {}
            asset.instantiate(self.root, "mara", lens, self.output, performance)
            self.assertEqual(performance["identity"]["eyePivotLiftMm"], shifts)

    def test_cache_binds_only_bounded_upper_lid_folds(self):
        from cast import FOLD_METHOD

        seed = {k: v for k, v in self.info.items() if k not in ("format", "rig", "sha256")}
        folds = dict(
            method=FOLD_METHOD, heightMm=[[2, 2, 2.5], [3, 2.5, 3]], confidence=[0.86, 0.75]
        )
        for invalid in (
            None, {}, dict(folds, method="unknown"), dict(folds, confidence=[0.8, True]),
            dict(folds, confidence=[0.8, 1.1]), dict(folds, heightMm=[[3] * 3]),
            dict(folds, heightMm=[[2, 3.5, 3], [3] * 3]), dict(folds, heightMm=[[1] * 3] * 2),
            dict(folds, heightMm=[[6] * 3] * 2), dict(folds, heightMm=[[2] * 3, [5] * 3]),
        ):
            asset.complete(self.root, dict(seed, upperLidFold=invalid))
            with self.assertRaisesRegex(ValueError, "upper lid"):
                asset.instantiate(self.root, "mara", "phone", self.output, {})
            self.assertFalse(list(self.output.iterdir()))
        baked = asset.complete(self.root, dict(seed, upperLidFold=folds))
        self.assertNotEqual(baked["sha256"], self.info["sha256"])
        for lens in ("phone", "studio"):
            performance = {}
            asset.instantiate(self.root, "mara", lens, self.output, performance)
            self.assertEqual(performance["identity"]["upperLidFold"], folds)

    def test_cache_binds_both_lower_creases_or_neither(self):
        from validate_portrait import bind_identity

        seed = {k: v for k, v in self.info.items() if k not in ("format", "rig", "sha256")}
        values = dict(
            method="lower-lid-trough/v1", belowMm=[[6.0] * 5, [6.5] * 5], contrast=[0.15, 0.19]
        )
        asset.complete(self.root, dict(seed, lowerLidCrease=dict(values, contrast=[0.19])))
        with self.assertRaisesRegex(ValueError, "lower lid"):
            asset.instantiate(self.root, "mara", "phone", self.output, {})
        self.assertFalse(list(self.output.iterdir()))
        baked = asset.complete(self.root, dict(seed, lowerLidCrease=values))
        self.assertNotEqual(self.info["sha256"], baked["sha256"])
        for camera in ("phone", "studio"):
            performance = {}
            asset.instantiate(self.root, "mara", camera, self.output, performance)
            self.assertEqual(performance["identity"]["lowerLidCrease"], values)
            proof = dict(geometry={})
            bind_identity(self.root, proof, performance, baked["guidesSha256"])
            del performance["identity"]["lowerLidCrease"]
            with self.assertRaisesRegex(ValueError, "Stale lower lid"):
                bind_identity(self.root, proof, performance, baked["guidesSha256"])

    def test_check_every_playback_file_before_use(self):
        for name in ("hair.glb", "eyes-studio.glb", "guides.npz"):
            path = self.root / name
            raw = path.read_bytes()
            path.write_bytes(b"x" * len(raw))
            with self.assertRaisesRegex(ValueError, "Changed"):
                read.binding(dict(performer="portrait", identity="mara"), self.root, False)
            with self.assertRaisesRegex(ValueError, "Changed"):
                asset.instantiate(self.root, "mara", "phone", self.output, {})
            self.assertFalse(list(self.output.iterdir()))
            path.write_bytes(raw)

    def test_symlinks(self):
        link = self.root / "pointer"
        link.symlink_to(self.root / "identity.json")
        with self.assertRaisesRegex(ValueError, "regular file"):
            source.read_bytes(link, 262144)

    def test_cache_and_incompatible_rig(self):
        for changes, match in [
            ({"id": "other"}, "ID"),
            ({"rig": "other"}, "format"),
            ({"textureSize": 512}, "changed"),
        ]:
            asset.record(self.root / "identity.json", dict(self.info, **changes))
            with self.assertRaisesRegex(ValueError, match):
                asset.manifest(self.root, "mara")
        del self.info["sha256"]
        self.info["models"]["eyes"]["triangles"] = True
        asset.complete(self.root, {k: v for k, v in self.info.items() if k not in ("format", "rig")})
        with self.assertRaisesRegex(ValueError, "asset record"):
            asset.manifest(self.root, "mara")


if __name__ == "__main__":
    unittest.main()
