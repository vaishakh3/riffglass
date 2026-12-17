"""No browser required. Exercise the same page consumed by portrait/check-trace.mjs."""

from base64 import b64decode, b64encode
from hashlib import sha256
from importlib.util import module_from_spec, spec_from_file_location
from io import BytesIO
import json
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from PIL import Image
from PIL.PngImagePlugin import PngInfo

from portrait import source


# Avoid collision with the Python standard library's trace module.
spec = spec_from_file_location("portrait_trace", Path(__file__).with_name("trace.py"))
trace = module_from_spec(spec)
spec.loader.exec_module(trace)
MARA = Path(source.__file__).parent / "fixtures" / "mara"


def payload(html):
    raw = html.split('<script type="application/json" id="payload">', 1)[1].split("</script>", 1)[0]
    return json.loads(raw)


def png(data):
    prefix = "data:image/png;base64,"
    assert data["image"].startswith(prefix)
    return Image.open(BytesIO(b64decode(data["image"][len(prefix):], validate=True)))


class TraceTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.out = self.root / "mara.html"
        self.photo = MARA / "mara.png"
        self.marks = self.root / "landmarks.json"
        self.marks.write_bytes((MARA / "landmarks.json").read_bytes())
        self.ann = json.loads(self.marks.read_bytes())

    def test_mara_embeds_source_pixels_original_marks_and_signed_template(self):
        trace.emit_page(self.photo, self.marks, self.out)
        html = self.out.read_text(encoding="utf-8")
        self.assertNotIn(trace.TOKEN, html)
        self.assertNotIn(str(self.photo), html)
        if os.name == "posix":
            self.assertEqual(self.out.stat().st_mode & 0o077, 0)
        data = payload(html)
        self.assertEqual(data["marks"], self.ann)
        self.assertEqual(data["review"], [])
        with png(data) as im:
            rgb, _ = source.image(self.photo.read_bytes())
            self.assertEqual((im.mode, im.size), ("RGB", (1122, 1402)))
            self.assertEqual(im.tobytes(), rgb.tobytes())
            self.assertEqual(im.info, {})
        for tag in ("script", "style"):
            body = re.search(f"<{tag}>(.*?)</{tag}>", html, re.DOTALL).group(1)
            digest = b64encode(sha256(body.encode()).digest()).decode()
            self.assertIn(f"{tag}-src 'sha256-{digest}'", html)
        self.assertIn("default-src 'none'", html)

    def test_oriented_metadata_stripped_notes_not_markup(self):
        # A synthetic, rotated source with an identifiable top-right corner.
        photo = self.root / "test.png"
        im = Image.new("RGB", (1402, 1122), "#223344")
        im.putpixel((0, 0), (255, 0, 0))
        info = PngInfo()
        info.add_text("Comment", "private-camera-note")
        exif = Image.Exif()
        exif[274] = 6
        im.save(photo, pnginfo=info, exif=exif)
        self.ann["image"]["sha256"] = sha256(photo.read_bytes()).hexdigest()
        self.ann.pop("groom")
        note = '</ScRiPt><img src=x onerror="alert(1)">\n☀︎'
        self.ann["draft"] = {"review": [note, 4, None, {"tip": "ignored"}], "version": "test"}
        self.marks.write_text(json.dumps(self.ann), encoding="utf-8")
        trace.emit_page(photo, self.marks, self.out)
        html = self.out.read_text(encoding="utf-8")
        self.assertNotIn("<img", html.lower())
        data = payload(html)
        self.assertEqual(data["review"], [note])
        self.assertEqual(data["marks"], self.ann)
        with png(data) as out:
            self.assertEqual(out.size, (1122, 1402))
            self.assertEqual(out.getpixel((1121, 0)), (255, 0, 0))
            self.assertEqual(out.info, {})

    def test_notes_reject_malformed_optional_fields(self):
        for draft in (None, 2, "text", [], {"review": {}}, {"review": "string"}, {"review": [None, "  "]}):
            with self.subTest(draft=draft):
                self.assertEqual(trace._notes({"draft": draft}), [])
        self.assertEqual(trace._notes({"draft": {"review": ["a" * 1025] + ["ok"] * 50}}), ["ok"] * 32)

    def test_failure_does_not_create_or_overwrite_any_file(self):
        self.ann["image"]["sha256"] = "0" * 64
        self.marks.write_text(json.dumps(self.ann), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            trace.emit_page(self.photo, self.marks, self.out)
        self.assertFalse(self.out.exists())
        self.marks.write_bytes((MARA / "landmarks.json").read_bytes())
        other = self.root / "bad.html"
        other.write_text(trace.TOKEN * 2)
        with patch.object(trace, "TEMPLATE", other), self.assertRaisesRegex(ValueError, "exactly one"):
            trace.emit_page(self.photo, self.marks, self.out)
        self.assertFalse(self.out.exists())
        self.out.write_bytes(b"retained")
        with self.assertRaises(FileExistsError):
            trace.emit_page(self.photo, self.marks, self.out)
        self.assertEqual(self.out.read_bytes(), b"retained")
