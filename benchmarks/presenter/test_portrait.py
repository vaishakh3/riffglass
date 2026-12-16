"""Run from checkout with python3 -m unittest discover -s benchmarks/presenter."""

import hashlib
import json
from pathlib import Path
import struct
import tempfile
import unittest
import wave

import numpy as np
from build import construct, validate_speech
from complexion import face
from contact import check_contacts
from cues import cues
from direct import direct
from eye_check import check_eyes
from eyes import eyes
from head import expressions, neutral, SOURCE
from meshfile import glb, tangent_frame
from oral import oral
from test_cues import OTHER


class BuilderTests(unittest.TestCase):
    def test_new_destination(self):
        with tempfile.TemporaryDirectory() as directory:
            project = Path(directory)
            marker = project / "main.rg"
            marker.write_text("// existing source")
            with self.assertRaises(FileExistsError):
                construct(project)
            self.assertEqual(marker.read_text(), "// existing source")

    def test_audio_and_alignment(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory, "speech.wav")
            with wave.open(str(path), "wb") as audio:
                audio.setparams((1, 2, 48000, 240000, "NONE", "not compressed"))
                audio.writeframes(bytes(480000))
            data = dict(OTHER, sha256=hashlib.sha256(path.read_bytes()).hexdigest())
            validate_speech(path, data)
            for changes in (dict(sampleRate=44100), dict(sha256="0" * 64), dict(phones=[dict(word=-1)])):
                with self.subTest(changes=changes), self.assertRaises(ValueError):
                    validate_speech(path, {**data, **changes})
            path.write_bytes(path.read_bytes()[:-100])
            with self.assertRaisesRegex(ValueError, "Incomplete"):
                validate_speech(path, data)

    def test_editable_script(self):
        tracks = cues(OTHER)
        result = direct(tracks)
        self.assertEqual(result.count("meshFile("), 6)
        self.assertIn("control(1.0, min = 0, max = 1.2", result)
        self.assertIn("shapeKey(t, amount * smileAmount)", result)
        tracks["seal"] = [[0, 1], [1, 0], [1, 1], [5, 1]]
        with self.assertRaisesRegex(ValueError, "seal"):
            direct(tracks)

    def test_mirrored_tangents_and_collapsed_uv(self):
        positions = np.array(
            [[0, 0, 0], [1, 0, 0], [0, 1, 0], [-1, 0, 0], [3, 0, 0], [4, 0, 0], [3, 1, 0]], dtype=float
        )
        faces = np.array([[0, 1, 2], [0, 2, 3], [4, 5, 6]])
        uv = np.array([[0, 1], [1, 1], [0, 0], [1, 1], [0, 0], [0, 0], [0, 0]], dtype=float)
        n = np.tile([0.0, 0.0, 1.0], (7, 1))
        r = np.sqrt(3) / 2
        rotation = np.array([[0.5, 0, r], [0, 1, 0], [-r, 0, 0.5]])
        order, draw, hand, frame = tangent_frame(uv, faces)
        self.assertEqual(len(order), 9)
        np.testing.assert_array_equal(order[draw], faces)
        for matrix in (np.eye(3), rotation):
            normals = n @ matrix.T
            t = frame(positions @ matrix.T, normals)
            b = np.cross(normals[order], t) * hand[:, None]
            np.testing.assert_allclose(np.linalg.norm(t, axis=1), 1, atol=1e-6)
            np.testing.assert_allclose((t * normals[order]).sum(axis=1), 0, atol=1e-6)
            for i, sign in enumerate((1, -1)):
                np.testing.assert_allclose(hand[draw[i]], sign)
                np.testing.assert_allclose(t[draw[i]], np.tile(sign * matrix[:, 0], (3, 1)), atol=1e-6)
                np.testing.assert_allclose(b[draw[i]], np.tile(matrix[:, 1], (3, 1)), atol=1e-6)
        part = dict(
            name="Seam",
            positions=positions,
            triangles=faces,
            color="#ffffff",
            roughness=0.6,
            poses={"turn": positions @ rotation.T},
            normalMap=np.array([[[128, 221, 202]]], dtype=np.uint8),
        )
        with self.assertRaisesRegex(ValueError, "UVs"):
            glb([part])
        data = glb([dict(part, uv=uv)])
        magic, version, size, header = struct.unpack_from("<4sIII", data)
        self.assertEqual((magic, version, size), (b"glTF", 2, len(data)))
        doc = json.loads(data[20 : 20 + header])
        key = doc["meshes"][0]["primitives"][0]["targets"][0]["TANGENT"]
        self.assertEqual((doc["accessors"][key]["type"], doc["accessors"][key]["count"]), ("VEC3", 9))


class PerformanceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.head = neutral()
        cls.poses = expressions(cls.head)
        cls.tracks = cues(OTHER)
        cls.kits = dict(
            face=face(cls.head, cls.poses),
            eyes=eyes(cls.head, cls.poses["blink"], cls.poses["smile"]),
            oral=oral(cls.head, cls.poses),
        )

    def test_facial_topology_and_maps(self):
        self.assertEqual(len(self.head), 4244)
        self.assertEqual(len(SOURCE["neck"]), 46)
        surface = self.kits["face"][0]
        self.assertEqual(set(surface["poses"]), {"blink", "brow", "open", "round", "seal", "smile", "wide"})
        self.assertEqual(sum(len(p["triangles"]) for p in self.kits["face"]), 8440)
        for key in ("texture", "surface", "normalMap"):
            pixels = surface[key]
            self.assertEqual(pixels.shape, (512, 512, 3))
            self.assertEqual(pixels.dtype, np.uint8)
        normal = surface["normalMap"].astype(float) / 127.5 - 1
        np.testing.assert_allclose(np.linalg.norm(normal, axis=-1), 1, atol=0.008)
        self.assertGreater(np.ptp(surface["surface"][:, :, 1]), 40)

    def test_lens_and_reopening(self):
        report = check_eyes(self.head, self.poses, self.tracks, self.kits)["eyeGeometry"]
        for eye in ("EyeL", "EyeR"):
            self.assertEqual(len(report[eye]["blinks"]), 2)
        for tracks, camera in (
            (self.tracks, (0.32, 0.85, 1.31)),
            (dict(self.tracks, blink=[[0, 0], [5, 0]]), (0.001, 0.741, 1.31)),
        ):
            with self.assertRaises(ValueError):
                check_eyes(self.head, self.poses, tracks, self.kits, camera=camera)

    def test_seal_and_protruding_teeth(self):
        report = check_contacts(self.head, self.poses, self.tracks, self.kits)["lipContact"]
        self.assertGreaterEqual(len(report["fullSeals"]), 3)
        self.assertTrue(all(row["openingMm2"] == 0 for row in report["fullSeals"]))
        broken = [
            dict(p, positions=p["positions"] + [0.0, 0.0, 0.32]) if p["name"] == "OralUpper" else p
            for p in self.kits["oral"]
        ]
        with self.assertRaisesRegex(ValueError, "neutral"):
            check_contacts(self.head, self.poses, self.tracks, dict(self.kits, oral=broken))


if __name__ == "__main__":
    unittest.main()
