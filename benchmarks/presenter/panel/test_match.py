"""Offline portrait matching, only fabricated images and responses."""

from base64 import b64decode
from copy import deepcopy
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from PIL import Image
from PIL.PngImagePlugin import PngInfo

import match
from panel import digest, encode
from panel_stats import interval


class MatchTests(unittest.TestCase):
    def setUp(self):
        scratch = TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.spec = self.root / "input.json"
        self.out = self.root / "packet"
        self.answer = self.root / "answers.json"
        self.rows, self.assets = [], {}
        note = PngInfo()
        note.add_text("Author", "secret-name")
        for row in range(3):
            name = f"fictional-{row}"
            folder = self.root / name
            folder.mkdir()
            path = folder / "source.png"
            Image.new("RGB", (80, 100), (100, row, 60)).save(path, pnginfo=note)
            image = digest(path.read_bytes())
            info = dict(id=name, sha256=digest(name.encode()), neutralSha256="a" * 64, guidesSha256="b" * 64)
            self.assets[name] = dict(info, source={"sha256": image}, sourceCamera={"f": row + 200})
            (folder / "identity.json").write_bytes(encode({"id": name}))
            fit = encode({"sourceCamera": self.assets[name]["sourceCamera"]})
            (folder / "fit.json").write_bytes(fit)
            view = dict(identity=info, poses=["neutral"], targets=[[]], smooth=True, lightYaw=0,
                        fitSha256=digest(fit), sourceCamera=self.assets[name]["sourceCamera"], sourceSize=[80, 100])
            dirs = []
            for idx, yaw in enumerate(match.ANGLES):
                part = folder / str(idx)
                dirs.append(f"{name}/{idx}")
                (part / ".frames").mkdir(parents=True)
                raw = part / "0000.png"
                Image.new("RGB", (40, 50), (row, idx, 80)).save(raw, pnginfo=note)
                recipe = dict(version="riffglass.portrait-inspection/v1", capture="c" * 64,
                              scripts={"look": "d" * 64}, blender="4", oidn=None, shot=dict(width=40, height=50),
                              inspection=view, settings=dict(yaw=yaw, pitch=0, samples=12))
                self.seal(part, recipe)
            self.rows.append([f"{name}/source.png", name, *dirs])
        self.spec.write_bytes(encode(dict(stills=self.rows)))
        stub = patch.object(match.asset, "resources", side_effect=lambda p, name: (self.assets[name], {}, b""))
        stub.start()
        self.addCleanup(stub.stop)

    def seal(self, part, recipe):
        body = encode(recipe)
        (part / "render.json").write_bytes(body)
        receipt = {"render": digest(body), "files": {"0000.png": digest((part / "0000.png").read_bytes())}}
        (part / ".frames/0000.json").write_bytes(encode(receipt))

    def issue(self, live=False):
        match.issue(self.spec, self.out, 3, live=live, seed="3" * 64)
        self.key = match.document(self.out / "key.json")
        html = (self.out / "view-001.html").read_bytes()
        for name in (b"fictional-", b"secret-name", b"__SCRIPT_HASH__", b"source.png"):
            self.assertNotIn(name, html)
        return match.source.decode(html.split(b'id="packet">')[1].split(b"</script>")[0])

    def response(self, seat=0, *, automated=False):
        session, rows = match.schedule(self.key, seat)
        answers = []
        for row in rows:
            value = 4
            if row["options"]:
                slot = row["options"].index(row["cell"] // 3)
                choice = match.LETTERS[slot]
                wrong = match.LETTERS[(slot+1)%3]
                value = {"choice": {4: wrong, 6: "none", 7: "unsure"}.get(row["cell"], choice),
                         "confidence": 2}
            if row["cell"] == 8:
                value = None
            answers.append({"trial": row["trial"], "ratings": value})
        return dict(format=match.FORMAT, mode=self.key["mode"], session=session, answers=answers,
                    automated=automated)

    def save(self, data, name="answers.json"):
        path = self.root / name
        path.write_bytes(encode(dict(data, sha256=digest(encode(data)))))
        return path

    def test_reproducible_pages_and_hidden_identity(self):
        packet = self.issue()
        repeat = self.root / "again"
        match.issue(self.spec, repeat, 3, seed="3" * 64)
        self.assertEqual(match.document(repeat / "key.json"), self.key)
        self.assertEqual(len(set(self.key["pages"])), 3)
        self.assertEqual(set(packet), {"format", "mode", "trials", "media", "session"})
        self.assertEqual(len(packet["media"]), 12)
        session, rows = match.schedule(self.key, 0)
        hashes = self.key["manifest"]["displayed"]
        self.assertEqual(session, packet["session"])
        for data in packet["media"]:
            with Image.open(BytesIO(b64decode(data))) as image:
                self.assertNotIn("Author", image.info)
                self.assertEqual(image.size, (30, 35))
        for start in (0, 9):
            self.assertCountEqual([r["cell"] for r in rows[start:start+9]], range(9))
        for row, trial in zip(rows, packet["trials"], strict=True):
            self.assertEqual(set(trial), {"trial", "target", "options"})
            self.assertEqual(trial["trial"], row["trial"])
            person, angle = divmod(row["cell"], 3)
            shown = lambda i: digest(b64decode(packet["media"][i]))
            self.assertEqual(shown(trial["target"]), hashes[4*person + angle + 1])
            self.assertEqual([shown(i) for i in trial["options"]], [hashes[4*i] for i in row["options"]])
        with self.assertRaisesRegex(ValueError, "fresh"):
            match.issue(self.spec, self.out)

    def test_exclude_rehearsals_and_automation(self):
        self.issue()
        result = match.report(self.out, [self.save(self.response())])
        self.assertEqual(result["excluded"], 1)
        self.assertIsNone(result["results"])
        self.assertIsNone(match.report(self.out, [])["results"])

    def test_summary_and_partial_returns(self):
        self.issue(live=True)
        bot = self.save(self.response(1, automated=True), "bot.json")
        self.assertIsNone(match.report(self.out, [bot])["results"])
        summary = match.report(self.out, [bot, self.save(self.response())])
        self.assertEqual([summary[k] for k in ("issued", "missing", "included", "excluded")], [3, 1, 1, 1])
        tr = summary["results"]
        self.assertEqual([r["passed"] for r in tr["allAngles"]], [1, 0, 0])
        self.assertEqual([r["failed"] for r in tr["allAngles"]], [0, 1, 1])
        self.assertEqual(tr["allAngles"][0]["match95"], interval(2, 1, 0, 12))
        for i, row in enumerate(tr["cells"]):
            choice = {4: "wrong", 6: "none", 7: "unsure", 8: "skip"}.get(i, "correct")
            self.assertEqual(row["counts"][choice], 1)
            self.assertEqual(row["counts"]["missing"], 1)
            self.assertEqual(row["yaw"], match.ANGLES[i % 3])
            self.assertEqual(row["confidence"][1], int(i != 8))
            self.assertEqual(row["human"][3], int(i != 8))
        self.assertEqual(tr["cells"][8]["match95"], [0, 1])
        self.assertEqual(tr["cells"][6]["match95"], interval(2, 0, 1, 12))

    def test_tampering_and_crossed_responses(self):
        self.issue()
        data = self.response()
        path = self.save(data)
        with self.assertRaisesRegex(ValueError, "duplicate"):
            match.report(self.out, [path, path])
        path.write_bytes(path.read_bytes().replace(b'"ratings":4', b'"ratings":1'))
        with self.assertRaisesRegex(ValueError, "Changed"):
            match.report(self.out, [path])
        invalid = [dict(data, session="unknown"), dict(data, mode="live"),
                   dict(data, answers=data["answers"][:-1]), dict(data, answers=data["answers"][::-1])]
        for i, value in ((0, True), (0, 6), (9, {"choice": "A", "confidence": 0}),
                         (9, {"choice": "D", "confidence": 3}), (9, {"choice": "A", "confidence": True})):
            copy = deepcopy(data)
            copy["answers"][i]["ratings"] = value
            invalid.append(copy)
        for bad in invalid:
            with self.assertRaises(ValueError):
                match.report(self.out, [self.save(bad)])
        (self.out / "view-002.html").write_bytes(b"foreign page")
        with self.assertRaisesRegex(ValueError, "Changed study page"):
            match.report(self.out, [])
        (self.out / "key.json").write_bytes(encode(dict(self.key, mode="live")))
        with self.assertRaisesRegex(ValueError, "Changed file"):
            match.report(self.out, [])

    def test_mixed_renders_and_stale_input(self):
        part = self.root / self.rows[0][3]
        recipe = match.document(part / "render.json")
        for change in (dict(yaw=15), dict(pitch=15), dict(samples=1)):
            self.seal(part, dict(recipe, settings=recipe["settings"] | change))
            with self.assertRaises(ValueError):
                match.inputs(self.spec)
        for change in (dict(poses=["open"]), dict(fitSha256="0" * 64), dict(lightYaw=20)):
            self.seal(part, dict(recipe, inspection=recipe["inspection"] | change))
            with self.assertRaises(ValueError):
                match.inputs(self.spec)
        self.seal(part, recipe)
        self.spec.write_bytes(encode(dict(stills=[self.rows[0]]*3)))
        with self.assertRaisesRegex(ValueError, "distinct"):
            match.inputs(self.spec)
        self.spec.write_bytes(encode(dict(stills=self.rows)))
        (part / "0000.png").write_bytes(b"bad")
        with self.assertRaisesRegex(ValueError, "Changed render"):
            match.inputs(self.spec)


if __name__ == "__main__":
    unittest.main()
