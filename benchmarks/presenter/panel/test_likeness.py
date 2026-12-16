"""Synthetic files and scripted returns only. No participants."""

import base64
from copy import deepcopy
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from PIL import Image
from PIL.PngImagePlugin import PngInfo

import likeness as review
from panel import digest, encode


class LikenessTests(unittest.TestCase):
    def setUp(self):
        scratch = TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.base = Path(scratch.name)
        self.spec = self.base / "input.json"
        self.results = self.base / "private"
        self.reply = self.base / "response.json"
        self.frames = self.base / "frames"
        (self.frames / ".frames").mkdir(parents=True)
        self.original = self.base / "secret-reference.png"
        note = PngInfo()
        note.add_text("Author", "secret-credit")
        Image.new("RGB", (48, 60), "green").save(self.original, pnginfo=note)
        Image.new("RGB", (24, 30), "blue").save(self.frames / "0000.png", pnginfo=note)
        self.info = {"source": {"sha256": digest(self.original.read_bytes())},
                     "sha256": "f" * 64, "sourceCamera": {"f": 150}}
        self.recipe = {
            "inspection": {"identity": {"id": "secret-id", "sha256": self.info["sha256"]},
                           "sourceCamera": self.info["sourceCamera"], "sourceSize": [48, 60],
                           "poses": ["neutral", "open"]},
            "shot": {"width": 24, "height": 30},
            "settings": {"yaw": 0, "pitch": 0},
        }
        self.seal()
        self.spec.write_bytes(encode({"stills": [[self.original.name, ".", "frames"]]}))
        manifest = patch.object(review.asset, "manifest", return_value=self.info)
        manifest.start()
        self.addCleanup(manifest.stop)

    def seal(self):
        render = encode(self.recipe)
        (self.frames / "render.json").write_bytes(render)
        files = {"0000.png": digest((self.frames / "0000.png").read_bytes())}
        (self.frames / ".frames/0000.json").write_bytes(encode({"files": files, "render": digest(render)}))

    def packet(self):
        result = review.issue(self.spec, self.results)
        html = (self.results / "view.html").read_bytes()
        self.assertNotIn(b"secret-", html)
        self.assertNotIn(b"__SCRIPT_HASH__", html)
        self.assertIn(b"connect-src 'none'", html)
        public = review.source.decode(html.split(b'id="packet">')[1].split(b"</script>")[0])
        self.assertEqual(result["session"], public["session"])
        return public

    def test_matching_raster_and_private_ledger(self):
        packet = self.packet()
        pair = packet["trials"][0]
        self.assertEqual(set(pair), {"trial", "block", "media"})
        self.assertCountEqual([role for role, _ in pair["media"]], ["source", "render"])
        for _, data in pair["media"]:
            with Image.open(BytesIO(base64.b64decode(data))) as im:
                self.assertEqual(im.size, (24, 30))
                self.assertNotIn("Author", im.info)
        with self.assertRaises(FileExistsError):
            review.issue(self.spec, self.results)

    def test_mismatched_source_camera_identity_or_frame(self):
        self.recipe["settings"]["yaw"] = 15
        self.seal()
        with self.assertRaisesRegex(ValueError, "neutral"):
            self.packet()
        self.recipe["settings"]["yaw"] = 0
        self.seal()
        self.info["sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "match"):
            self.packet()
        self.info["sha256"] = "f" * 64
        (self.frames / "0000.png").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "Changed"):
            self.packet()
        Image.new("RGB", (48, 60), "red").save(self.original)
        with self.assertRaisesRegex(ValueError, "match"):
            self.packet()

    def test_mismatched_audit(self):
        folder = self.base / "project"
        folder.mkdir()
        (folder / "performance.json").write_bytes(b"{}")
        (self.base / "audit.json").write_bytes(encode({
            "format": "presenter-audit/1", "timingMatch": "audio only"}))
        with patch.object(review.filmcheck, "archive", return_value=(None, "", {"renderer": {}}, b"")), \
                patch.object(review.filmcheck, "motion"), self.assertRaisesRegex(ValueError, "project-bound"):
            review.speech(self.base, self.base, self.base)

    def test_separate_ratings_skips_and_reordered_or_invalid_responses(self):
        still = [self.original.name, ".", "frames"]
        self.spec.write_bytes(encode({"stills": [still, still], "speech": [["a", "b", "c"]]}))
        with patch.object(review, "speech", return_value=({"clip": b"mock"}, {})):
            packet = self.packet()
        self.assertEqual([t["block"] for t in packet["trials"]], ["stills", "stills", "speech"])
        answers = [{"trial": t["trial"], "ratings": None} for t in packet["trials"]]
        answers[0]["ratings"] = dict(likeness=4, realism=1, confidence=3, first="Unsure", frame=None)
        answers[2]["ratings"] = dict(sync=2, expression=3, realism=1, confidence=4, first="Timing", frame=119)

        def submit(items, session=packet["session"]):
            self.reply.write_bytes(encode({"format": review.FORMAT, "session": session, "answers": items}))
            return review.reveal(self.results, self.reply)

        result = submit(answers)
        self.assertEqual([row["ratings"] for row in result["trials"]], [a["ratings"] for a in answers])
        with self.assertRaises(ValueError):
            submit(answers, "different")
        for bad in (answers[::-1], answers[:1], [answers[0], answers[0], answers[2]]):
            with self.assertRaises(ValueError):
                submit(bad)
        for which, changes in ((0, {"frame": 0}), (2, {"frame": 120}), (2, {"sync": False}),
                               (2, {"likeness": 3}), (2, {"first": "None noticed"})):
            invalid = deepcopy(answers)
            invalid[which]["ratings"].update(changes)
            with self.assertRaises(ValueError):
                submit(invalid)
        (self.results / "view.html").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "page changed"):
            submit(answers)

    def test_reject_escaping_media(self):
        self.spec.write_bytes(encode({"speech": [["a", "../out", "b"]]}))
        with self.assertRaisesRegex(ValueError, "beneath"):
            self.packet()


if __name__ == "__main__":
    unittest.main()
