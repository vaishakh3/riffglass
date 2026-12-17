"""Small 15-second checks. RIFFGLASS_MEDIA_TEST=1 includes a synthetic 162×288 movie."""

from hashlib import sha256
import json
import os
from pathlib import Path
import struct
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import zlib

from assemble import _cycles, _inspect, _native, assemble, pictures
import sequence as seq
import sequence_check as qa
from test_sequence import difference, fixture, glass, save


def _png(i, shot):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    w, h = 162, 288
    x, y = (13 + 3 * i) % 141, 29 + i
    header = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    base = bytes([47 + 17 * shot, 18 + 13 * shot, 50 + 34 * shot])
    bg = b"\0" + base * w
    row = b"\0" + base * x + bytes([225, 137, 69]) * 20 + base * (w - x - 20)
    rgb = bg * y + row * 26 + bg * (h - y - 26)
    data = chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rgb)) + chunk(b"IEND", b"")
    return b"\x89PNG\r\n\x1a\n" + data


def _receipts(folder, *, count=199, take=None, project=None):
    shot = dict(name="Insert" if take is None else "Mira", take=take, frames=count, fps=24,
                seconds=count / 24, width=162, height=288)
    recipe = dict(
        schema="presenter.native/1", sdk="a" * 64, fingerprint="b" * 64, shot=shot,
        project=qa._native_project(project) if project else "c" * 64, version="0.1.0",
        runtime=dict(node="v22", zlib="1.3", platform="linux", arch="x64"),
        settings=dict(backend="software", spatial=2, temporal=1),
    )
    save(folder / "native.json", recipe)
    digest = seq._file(folder / "native.json")
    ledger = folder / ".native"
    ledger.mkdir()
    for file in folder.glob("*.png"):
        save(ledger / (file.stem + ".json"), dict(render=digest, files={file.name: seq._file(file)}))


def _voice(seed):
    """Distinct, band-limited deterministic speech-like test signals for the lag probe."""
    import numpy as np

    rng = np.random.default_rng(seed)
    mono = np.convolve(rng.standard_normal(seq.BLOCK), np.hanning(15), mode="same") * 1950
    mono[:19200] = mono[180000:] = 0
    return np.repeat(mono.astype("<i2"), 2).tobytes()


class AssemblyTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)

    def test_resolution_counts_duplicates_and_no_overwrite(self):
        qa.dimensions(1080, 1920, False)
        qa.dimensions(162, 288, True)
        for args in ((162, 288, False), (160, 284, True), (81, 144, True), (0, 0, True)):
            with self.assertRaises(ValueError):
                qa.dimensions(*args)
        p = self.root / "0000.png"
        p.write_bytes(_png(0, 0))
        self.assertEqual(_inspect(pictures(self.root), None)[0], (162, 288))
        with self.assertRaises(ValueError):
            _inspect([p], (1080, 1920))
        with self.assertRaises(FileExistsError):
            assemble(None, None, None, None, None, self.root)
        with self.assertRaisesRegex(ValueError, "exactly 120"):
            assemble(None, None, self.root, self.root, self.root, self.root / "out")
        (self.root / "002.png").write_bytes(p.read_bytes())
        with self.assertRaisesRegex(ValueError, "consecutive"):
            pictures(self.root)
        (self.root / "0.png").write_bytes(p.read_bytes())
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            pictures(self.root)

    def test_transparent_or_duplicate_pixels_before_encoding(self):
        from PIL import Image
        from assemble import _distinct_frames

        a, b = self.root / "a.png", self.root / "b.png"
        dims = (72, 128)
        files = {"hook": [a, b]}
        rows = [dict(shot="hook", localFrame=n) for n in range(2)]
        Image.new("RGB", dims, (20, 85, 55)).save(a, compress_level=1)
        # Distinct compressed bytes and color type, same visible RGB.
        Image.new("RGBA", dims, (20, 85, 55, 255)).save(b, compress_level=9)
        with self.assertRaisesRegex(ValueError, "Repeated source pixels"):
            _distinct_frames(files, rows, dims)
        Image.new("RGBA", dims, (19, 85, 55, 254)).save(b)
        with self.assertRaisesRegex(ValueError, "Transparent"):
            _distinct_frames(files, rows, dims)
        Image.new("RGBA", dims, (19, 85, 55, 255)).save(b)
        _distinct_frames(files, rows, dims)

    def test_bind_cycles_render_to_take_and_frames(self):
        p = self.root / "0000.png"
        p.write_bytes(_png(0, 0))
        dims, digests = _inspect([p], None)
        take = "0" * 64
        self.assertIsNone(_cycles([p], digests, take, dims))
        shot = dict(name="Mira", take=take, frames=120, fps=24, seconds=5, width=162, height=288)
        recipe = self.root / "render.json"
        save(recipe, dict(version=1, capture="a" * 64, shot=shot))
        (self.root / ".frames").mkdir()
        stamp = sha256(recipe.read_bytes()).hexdigest()
        save(self.root / ".frames/0000.json", dict(render=stamp, files={p.name: digests[0]}))
        self.assertEqual(_cycles([p], digests, take, dims), stamp)
        with self.assertRaisesRegex(ValueError, "Stale Cycles"):
            _cycles([p], digests, "1" * 64, dims)
        with self.assertRaisesRegex(ValueError, "Stale Cycles"):
            _cycles([p], ["2" * 64], take, dims)
        save(recipe, dict(version=1, capture="a" * 64, shot={**shot, "name": "Other"}))
        with self.assertRaisesRegex(ValueError, "Stale Cycles"):
            _cycles([p], digests, take, dims)

    def test_product_prefix_checks_only_selected_native_ids(self):
        folder = self.root / "product"
        folder.mkdir()
        file = folder / "0000.png"
        file.write_bytes(_png(0, 1))
        _receipts(folder)
        (folder / "0198.png").write_bytes(b"unfinished")
        files = pictures(folder, 1)
        self.assertEqual(files, [file])
        with self.assertRaisesRegex(ValueError, "consecutive"):
            pictures(folder)
        with self.assertRaisesRegex(ValueError, "Requested"):
            pictures(folder, 2)
        for n in (-1, 0, True):
            with self.assertRaisesRegex(ValueError, "positive"):
                pictures(folder, n)
        dims, hashes = _inspect(files, None)
        name = _native(self.root, "detail", files, hashes, dims, None, None)
        self.assertEqual((self.root / name).read_bytes(), (folder / "native.json").read_bytes())
        with self.assertRaisesRegex(ValueError, "Stale native picture"):
            _native(self.root, "detail", files, ["f" * 64], dims, None, None)
        with self.assertRaisesRegex(ValueError, "Stale native project"):
            _native(self.root, "detail", files, hashes, (1080, 1920), None, None)
        (folder / ".native/0000.json").unlink()
        with self.assertRaisesRegex(ValueError, "Missing native receipt"):
            _native(self.root, "detail", files, hashes, dims, None, None)

    def test_bind_native_presenter_project_and_take(self):
        folder, project = self.root / "hook", self.root / "project"
        folder.mkdir()
        fixture(project, "Watch the light move across the glass.", 14)
        (folder / "0000.png").write_bytes(_png(0, 0))
        _receipts(folder, count=120, take="3" * 64, project=project)
        files = pictures(folder)
        dims, hashes = _inspect(files, None)
        with self.assertRaisesRegex(ValueError, "Stale native"):
            _native(self.root, "hook", files, hashes, dims, project, "2" * 64)
        self.assertEqual(_native(self.root, "hook", files, hashes, dims, project, "3" * 64), "native-hook.json")
        (project / "alignment.json").write_text("{}")
        with self.assertRaisesRegex(ValueError, "differs from presenter"):
            _native(self.root, "hook", files, hashes, dims, project, "3" * 64)

    def trimmed(self):
        hook, close = self.root / "hook", self.root / "close"
        fixture(hook, "Watch the light move across the glass.", 14, pcm=_voice(14))
        fixture(close, "That little detail makes all the difference.", 22, pcm=_voice(22))
        (hook / "guides.npz").write_bytes(b"guide fixture")
        take = seq.resolve(hook, close)["sources"]["hook"]["take"]
        intro, detail, end = (self.root / name for name in ("intro", "product", "end"))
        for shot, (folder, count) in enumerate(((intro, 70), (detail, 170), (end, 120))):
            folder.mkdir()
            for i in range(count):
                (folder / f"{i:04}.png").write_bytes(_png(i, shot))
        shot = dict(name="Mira", take=take, frames=120, fps=24, seconds=5, width=162, height=288)
        save(intro / "render.json", dict(version=1, capture="a" * 64, shot=shot))
        (intro / ".frames").mkdir()
        stamp = seq._file(intro / "render.json")
        for file in intro.glob("*.png"):
            save(intro / ".frames" / (file.stem + ".json"),
                 dict(render=stamp, files={file.name: seq._file(file)}))
        return hook, close, intro, detail, end, self.root / "output"

    def test_trimming_requires_a_real_cut_and_complete_displayed_pictures(self):
        args = self.trimmed()
        with self.assertRaisesRegex(ValueError, "exactly 120"):
            assemble(*args, review=True, edit=glass())
        with self.assertRaisesRegex(ValueError, "word-relative"):
            assemble(*args, trim_hook=True, review=True)
        with self.assertRaisesRegex(ValueError, "end of the hook"):
            assemble(*args, trim_hook=True, review=True, edit=dict(glass(), offsetSamples=96000))
        with self.assertRaisesRegex(ValueError, "short by 1"):
            assemble(*args, trim_hook=True, review=True, edit=glass(), detail_frames=169)
        with self.assertRaisesRegex(ValueError, "Unknown word"):
            assemble(*args, trim_hook=True, review=True, edit=dict(glass(), anchor=dict(
                glass()["anchor"], occurrence=2)))
        (args[2] / "0069.png").unlink()
        with self.assertRaisesRegex(ValueError, "Requested 70 hook frames"):
            assemble(*args, trim_hook=True, review=True, edit=glass())
        self.assertFalse(args[-1].exists())

    @unittest.skipUnless(os.environ.get("RIFFGLASS_MEDIA_TEST") == "1", "opt-in media test")
    def test_trimmed_cycles_hook_rechecks_full_narration_and_archived_recipe(self):
        args = self.trimmed()
        hook, close, intro, _, _, out = args
        # The same render folder may already have out-of-order samples past the cut.
        (intro / "0119.png").write_bytes(b"unselected")
        result = assemble(*args, review=True, burn=True, edit=glass(), trim_hook=True)
        self.assertEqual(result["aac"]["presentedSamples"], 720000)
        self.assertEqual(result["cuts"][0]["frame"], 70)
        self.assertEqual(result, qa.check(out, hook, close))
        delivery = out / "delivery.json"
        info = json.loads(delivery.read_bytes())
        self.assertEqual(info["schema"], "presenter.delivery/2")
        self.assertEqual(len(info["png"]["hook"]), 70)
        archive = out / "cycles-hook.json"
        self.assertEqual(archive.read_bytes(), (intro / "render.json").read_bytes())
        for flag in (False, 1, "yes"):
            save(delivery, dict(info, trimHook=flag))
            with self.assertRaisesRegex(ValueError, "hook"):
                qa.check(out, hook, close)
        rows = info["png"]["hook"]
        for wrong in (rows[:-1], rows + ["f" * 64]):
            save(delivery, dict(info, png=dict(info["png"], hook=wrong)))
            with self.assertRaisesRegex(ValueError, "hook frame coverage"):
                qa.check(out, hook, close)
        save(delivery, info)
        stale = json.loads(archive.read_bytes())
        stale["shot"]["take"] = "0" * 64
        save(archive, stale)
        with self.assertRaisesRegex(ValueError, "cycles-hook"):
            qa.check(out, hook, close)
        info["files"]["cycles-hook.json"] = seq._file(archive)
        save(delivery, info)
        with self.assertRaisesRegex(ValueError, "Changed Cycles recipe"):
            qa.check(out, hook, close)
        info["cycles"]["hook"] = seq._file(archive)
        save(delivery, info)
        with self.assertRaisesRegex(ValueError, "Stale Cycles"):
            qa.check(out, hook, close)

    def test_card_needs_its_own_picture_source_and_original_closing_frames(self):
        args = self.trimmed()
        folder = self.root / "card"
        kw = dict(review=True, edit=glass(), trim_hook=True)
        for missing in (dict(end_png=folder), dict(end_edit=difference())):
            with self.assertRaisesRegex(ValueError, "both"):
                assemble(*args, **kw, **missing)
        folder.mkdir()
        for i in range(49):
            (folder / f"{i:04}.png").write_bytes(_png(i, 3))
        with self.assertRaisesRegex(ValueError, "End card needs 50"):
            assemble(*args, **kw, end_edit=difference(), end_png=folder)
        (folder / "0049.png").write_bytes(_png(49, 3))
        (args[4] / "0069.png").unlink()
        with self.assertRaisesRegex(ValueError, "Requested 70 closing"):
            assemble(*args, **kw, end_edit=difference(), end_png=folder)
        self.assertFalse(args[-1].exists())

    @unittest.skipUnless(os.environ.get("RIFFGLASS_MEDIA_TEST") == "1", "opt-in media test")
    def test_native_card_ends_at_last_frame_and_revalidates_against_stereo(self):
        args = self.trimmed()
        hook, close, _, _, ending, out = args
        folder = self.root / "card"
        folder.mkdir()
        for i in range(63):
            (folder / f"{i:04}.png").write_bytes(_png(i, 3))
        _receipts(folder, count=63)
        # Frame 70 is outside the presenter picture interval. Its audio must survive.
        (ending / "0070.png").write_bytes(b"unused")
        kw = dict(review=True, edit=glass(), trim_hook=True, end_edit=difference(), end_png=folder)
        result = assemble(*args, **kw)
        self.assertEqual([c["frame"] for c in result["cuts"]], [70, 310])
        self.assertEqual(result["aac"]["presentedSamples"], seq.SAMPLES)
        self.assertEqual(result["picture"][-1]["sourceStartFrame"], 13)
        self.assertEqual(result, qa.check(out, hook, close))
        self.assertEqual((out / "native-card.json").read_bytes(), (folder / "native.json").read_bytes())
        receipt = out / "delivery.json"
        data = json.loads(receipt.read_bytes())
        self.assertEqual(data["schema"], "presenter.delivery/3")
        rgb = data["png"]
        self.assertEqual(len(rgb["close"]), 70)
        self.assertEqual(len(rgb["card"]), 63)
        for bad in (
            dict(schema="presenter.delivery/2"),
            dict(png=dict(rgb, close=rgb["close"][:-1])),
            dict(png=dict(rgb, card=rgb["card"][1:])),
            dict(png=dict(rgb, card=list(reversed(rgb["card"])))),
        ):
            save(receipt, dict(data, **bad))
            with self.assertRaises(ValueError):
                qa.check(out, hook, close)

    def test_caption_boundaries_and_plain_text(self):
        cue = dict(id="hook.caption.1", text="&<Hello>", startSample=2001, endSample=5999)
        plan = dict(captions=[cue])
        self.assertIn("00:00:00.042 --> 00:00:00.125\n&amp;&lt;Hello&gt;", qa.sidecar(plan))
        self.assertIn("0:00:00.08,0:00:00.12", qa.subtitles(plan))
        cue["text"] = r"{\fs2}Text"
        with self.assertRaises(ValueError):
            qa.subtitles(plan)

    def test_vtt_keeps_exact_displayed_frame_set(self):
        for n in (1, 2, 3, 97, 255, 357):
            for shift in (-1, 0, 1):
                start = n * seq.STEP + shift
                end = (n + 2) * seq.STEP - shift
                cue = dict(id="test", text="sample", startSample=start, endSample=end)
                times = qa.sidecar(dict(captions=[cue])).splitlines()[3].split(" --> ")
                a, b = [int(t[6:].replace(".", "")) * 48 for t in times]
                self.assertLess(max(abs(a - start), abs(b - end)), 48)
                for frame in range(n - 1, n + 4):
                    sample = frame * seq.STEP
                    self.assertEqual(a <= sample < b, start <= sample < end)

    def test_reject_audio_shift_and_silent_interval_contamination(self):
        clip = _voice(12)
        bed = clip + bytes(4 * seq.BLOCK) + clip
        with self.assertRaisesRegex(ValueError, "waveform"):
            qa._audio(bed, bytes(16) + bed[:-16])
        with self.assertRaisesRegex(ValueError, "silent"):
            qa._audio(bed, clip * 3)
        for sample in (seq.BLOCK, 2 * seq.BLOCK - 1):
            contaminated = bytearray(bed)
            contaminated[4 * sample : 4 * sample + 2] = b"\xff\x7f"
            with self.assertRaisesRegex(ValueError, "silent"):
                qa._audio(bed, contaminated)
        with self.assertRaisesRegex(ValueError, "Missing audio"):
            qa._audio(bed, bed[:-4])
        with self.assertRaisesRegex(ValueError, "padding"):
            qa._audio(bed, bed + bytes(4096))

    def test_picture_inputs_follow_pixels_and_only_burned_text(self):
        info = dict(width=162, height=288, renderer="native/1", encoder="ffmpeg", burn=False, files={})
        selected = ["1" * 64, "2" * 64]
        clean = qa._picture_inputs(info, selected)
        self.assertNotEqual(clean, qa._picture_inputs(info, selected[::-1]))
        for key, value in (("renderer", "cycles/1"), ("height", 1920), ("width", 1080)):
            self.assertNotEqual(clean, qa._picture_inputs({**info, key: value}, selected))
        info["files"]["captions.vtt"] = "3" * 64
        self.assertEqual(clean, qa._picture_inputs(info, selected))
        info["burn"] = True
        info["files"]["captions.ass"] = "4" * 64
        burned = qa._picture_inputs(info, selected)
        self.assertNotEqual(clean, burned)
        info["files"]["captions.ass"] = "5" * 64
        self.assertNotEqual(burned, qa._picture_inputs(info, selected))

    def test_reject_freezes_and_duplicates_on_decode(self):
        row = b"0, 0, 0, 1, 123, " + b"e" * 64 + b"\n"
        for log in (b"lavfi.freezedetect.freeze_start=3.6", row * seq.FRAMES, row * 359):
            with patch.object(qa, "_pipe", return_value=log), self.assertRaises(ValueError):
                qa._decoded([])

    @unittest.skipUnless(os.environ.get("RIFFGLASS_MEDIA_TEST") == "1", "opt-in media test")
    def test_full_sequence_delivery(self):
        hook, close, out = (self.root / name for name in ("hook", "close", "output"))
        fixture(hook, "Watch the light move across the glass.", 14, pcm=_voice(14))
        fixture(close, "That little detail makes all the difference.", 22, pcm=_voice(22))
        folders = [self.root / name for name in ("intro", "product", "end")]
        for shot, folder in enumerate(folders):
            folder.mkdir()
            for i in range(170 if shot == 1 else 120):
                (folder / f"{i:04}.png").write_bytes(_png(i, shot))
        _receipts(folders[1])
        (folders[1] / "0198.png").write_bytes(b"unfinished")
        result = assemble(hook, close, *folders, out, review=True, burn=True, edit=glass(), detail_frames=170)
        self.assertEqual(result["frames"], 360)
        self.assertEqual(result["aac"]["presentedSamples"], 720000)
        self.assertEqual(result["captions"], 4)
        self.assertEqual(result["cuts"][0]["frame"], 70)
        self.assertEqual(json.loads((out / "check.json").read_bytes()), qa.check(out, hook, close))
        # The original complete, digest-only delivery format remains readable.
        path = out / "delivery.json"
        current = json.loads(path.read_bytes())
        legacy = dict(current, schema="presenter.delivery/1")
        legacy.pop("trimHook")
        save(path, legacy)
        self.assertEqual(qa.check(out, hook, close), result)
        save(path, current)
        (out / "native-detail.json").write_text("changed")
        with self.assertRaisesRegex(ValueError, "native-detail"):
            qa.check(out, hook, close)
        (out / "native-detail.json").write_bytes((folders[1] / "native.json").read_bytes())
        (out / "captions.vtt").write_text("changed")
        with self.assertRaisesRegex(ValueError, "captions"):
            qa.check(out, hook, close)
        (folders[0] / "0001.png").write_bytes(_png(0, 0))
        with self.assertRaisesRegex(ValueError, "Repeated"):
            assemble(hook, close, *folders, self.root / "repeat", review=True, detail_frames=120)


if __name__ == "__main__":
    unittest.main()
