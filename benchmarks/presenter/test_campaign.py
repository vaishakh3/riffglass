"""Build a tiny two-take cache with genuine stage keys. No renderer or speech engine."""

from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import campaign
import pair
import sequence as seq
from test_assemble import _png, _receipts, _voice
from test_sequence import fixture, save


def native(directory, count, name, *, take=None, project=None, pictures=0):
    directory.mkdir()
    _receipts(directory, count=count, take=take, project=project)
    record = directory / "native.json"
    recipe = seq._json(record)[0]
    recipe["shot"]["name"] = name
    save(record, recipe)
    ledger(directory, record, ".native", pictures, 2 if name == "Insert" else 3)


def ledger(directory, manifest, folder, count, lane):
    key = seq._file(manifest)
    for i in range(count):
        file = directory / f"{i:04}.png"
        file.write_bytes(_png(i, lane))
        save(directory / folder / f"{i:04}.json", dict(render=key, files={file.name: seq._file(file)}))


class CampaignTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(prefix="neroli ")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.cache = self.root / "pair"
        pair.initialize(self.cache)
        self.plan = self.root / "plan.json"
        self.output = self.root / "movie"
        self.insert, self.card = self.root / "insert", self.root / "card"
        self.identity = dict(
            id="mara", format="riffglass.portrait/v1", rig="adult-hm08-split/v1",
            sha256="1" * 64, neutralSha256="2" * 64, guidesSha256=seq._digest(b"guides"),
        )

    def build(self, *, cycles=False, media=False):
        rows, audits, self.projects, self.presenters = [], [], [], []
        for i, line in enumerate(campaign.LINES):
            def compile_take(out):
                out.mkdir()
                project = out / "project"
                fixture(project, line, i + 1, pcm=_voice(i) if media else None)
                (project / "guides.npz").write_bytes(b"guides")
                meta = project / "performance.json"
                save(meta, {**seq._json(meta)[0], "identity": self.identity})

            def capture(out):
                out.mkdir()
                (out / "shot.bin").write_bytes(bytes([20 + i]))

            with redirect_stderr(StringIO()):
                reading = pair.cached(self.cache, "readings", dict(identity=self.identity["sha256"], line=line),
                                      compile_take)
                stream = pair.cached(self.cache, "captures", dict(reading=pair.receipt(reading)), capture)
            project = reading / "project"
            proof, _, _, _, pcm = seq._project(project)
            self.projects.append(project)
            digest = seq._file(stream / "shot.bin")
            check = dict(line=line, take=proof["take"], alignmentSha256=proof["alignmentSha256"],
                         stereoPcmSha256=seq._digest(pcm), seek=dict(sdkSha256=digest))
            audits.append(check)
            entry = dict(**check, reading=str(reading.relative_to(self.cache)),
                         capture=str((stream / "shot.bin").relative_to(self.cache)), captureSha256=digest)
            if cycles:
                directory = self.cache / "frames" / digest
                (directory / ".frames").mkdir(parents=True, exist_ok=True)
                manifest = directory / "render.json"
                shot = dict(name="Mira", take=proof["take"], frames=120, fps=24, width=162, height=288, seconds=5)
                save(manifest, dict(version=1, shot=shot, capture=digest))
                entry.update(frames=str(directory.relative_to(self.cache)), renderSha256=seq._file(manifest))
                self.presenters.append(directory)
            rows.append(entry)
        self.index = dict(format="riffglass.portrait-pair/1", identity=self.identity["sha256"],
                          neutral=self.identity["neutralSha256"], models=proof["geometry"], takes=rows)
        self.check = dict(schema="presenter.reconstruction/1", identity=self.identity, checkedCache=True,
                          models=proof["geometry"], takes=audits, camera="phone", performer=proof["performer"])
        self.publish()

    def publish(self):
        def write(out):
            out.mkdir()
            save(out / "pair.json", self.index)
            save(out / "validation.json", self.check)

        keys = dict(index=pair.asset.fingerprint(self.index), validation=pair.asset.fingerprint(self.check))
        with redirect_stderr(StringIO()):
            self.path = pair.cached(self.cache, "pairs", keys, write) / "pair.json"

    def prepare(self, **options):
        return campaign.plan(self.path, self.plan, **options)

    def deliver(self, **options):
        return campaign.deliver(self.path, self.plan, self.insert, self.output, **options)

    def test_four_cuts_use_alignment_and_preserve_narration(self):
        self.build()
        audio = set()
        for first, last in ((False, False), (True, False), (False, True), (True, True)):
            with self.subTest(glass=first, difference=last):
                self.plan = self.root / f"{first}-{last}.json"
                summary = self.prepare(glass=first, difference=last)
                plan = seq._json(self.plan)[0]
                self.assertTrue(seq.verify(plan, *self.projects))
                self.assertEqual((summary["frames"], summary["samples"]), (360, 720000))
                expected = dict(hook=[0, 70 if first else 120], detail=[0, 170 if first else 120],
                                close=[0, 70 if last else 120])
                if last:
                    expected["card"] = [13, 63]
                    self.assertEqual(plan["frames"][-1]["localFrame"], 62)
                self.assertEqual(summary["ranges"], expected)
                audio.add(plan["cache"]["narration"])
        self.assertEqual(len(audio), 1)
        with self.assertRaises(FileExistsError):
            self.prepare()

    def test_changed_reading_pair_and_capture(self):
        self.build()
        for file in (self.projects[0] / "main.rg", self.cache / self.index["takes"][1]["capture"], self.path):
            data = file.read_bytes()
            file.write_bytes(data + b" ")
            with self.assertRaisesRegex(ValueError, "Changed .* cache"):
                self.prepare()
            file.write_bytes(data)
        self.index["takes"][0]["reading"] = "../outside"
        self.publish()
        with self.assertRaisesRegex(ValueError, "cached readings"):
            self.prepare()

    def test_changed_pcm_even_when_index_matches_report(self):
        self.build()
        self.index["takes"][0]["stereoPcmSha256"] = self.check["takes"][0]["stereoPcmSha256"] = "8" * 64
        self.publish()
        with self.assertRaisesRegex(ValueError, "Stale hook"):
            self.prepare()
        self.assertFalse(self.plan.exists())

    def test_mismatched_validation_and_dialogue(self):
        self.build()
        self.index["takes"][1]["alignmentSha256"] = "8" * 64
        self.publish()
        with self.assertRaisesRegex(ValueError, "validated performance"):
            self.prepare()
        self.index["takes"].reverse()
        self.publish()
        with self.assertRaisesRegex(ValueError, "campaign"):
            self.prepare()

    def test_outputs_outside_cache_and_no_linked_stages(self):
        self.build()
        with self.assertRaisesRegex(ValueError, "outside"):
            campaign.plan(self.path, self.cache / "unexpected.json")
        path = self.projects[0].parent
        moved = self.root / "extra"
        path.rename(moved)
        path.symlink_to(moved, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "cache link"):
            self.prepare()

    def test_changed_plan_and_absent_receipts_do_not_start_encoding(self):
        self.build()
        self.prepare(glass=True)
        with patch.object(campaign.assemble, "assemble") as render:
            with self.assertRaisesRegex(ValueError, "presenters"):
                self.deliver()
            with self.assertRaisesRegex(ValueError, "card"):
                self.deliver(card=self.card)
            self.insert.mkdir()
            with self.assertRaisesRegex(ValueError, "recipe"):
                self.deliver(presenters=[self.insert, self.insert])
            saved = seq._json(self.plan)[0]
            saved["frames"][70]["sample"] -= 1
            save(self.plan, saved)
            with self.assertRaisesRegex(ValueError, "Stale"):
                self.deliver()
            render.assert_not_called()

    def test_default_cycles_receipts_and_explicit_native_paths(self):
        self.build(cycles=True)
        self.prepare(glass=True)
        native(self.insert, 199, "Insert")
        explicit = []
        for i, row in enumerate(self.index["takes"]):
            folder = self.root / str(i)
            native(folder, 120, "Mira", take=row["take"], project=self.projects[i])
            explicit.append(folder)
        with patch.object(campaign.assemble, "assemble", side_effect=ValueError("reached assembler")) as render:
            for choice, frames in ((None, self.presenters), (explicit, explicit)):
                with self.assertRaisesRegex(ValueError, "reached assembler"):
                    self.deliver(presenters=choice)
                self.assertEqual(render.call_args.args[:5], (*self.projects, frames[0], self.insert, frames[1]))
                self.assertEqual(render.call_args.kwargs["detail_frames"], 170)
                self.assertTrue(render.call_args.kwargs["trim_hook"])
        (self.presenters[0] / "render.json").write_text("{}")
        with self.assertRaisesRegex(ValueError, "render receipt"):
            self.deliver()
        native(self.card, 63, "EndCard")
        with self.assertRaisesRegex(ValueError, "Insert"):
            campaign.deliver(self.path, self.plan, self.card, self.output, presenters=explicit)

    @unittest.skipUnless(os.getenv("RIFFGLASS_MEDIA_TEST") == "1", "set RIFFGLASS_MEDIA_TEST=1 for FFmpeg")
    def test_receipt_bound_movie(self):
        self.build(cycles=True, media=True)
        for i, folder in enumerate(self.presenters):
            ledger(folder, folder / "render.json", ".frames", 70, i)
        native(self.insert, 199, "Insert", pictures=170)
        native(self.card, 63, "EndCard", pictures=63)
        with redirect_stdout(StringIO()):
            campaign.main(["plan", str(self.path), str(self.plan), "--glass", "--difference"])
            campaign.main(["deliver", str(self.path), str(self.plan), str(self.insert), str(self.output),
                           "--card", str(self.card), "--review"])
        report = seq._json(self.output / "check.json")[0]
        self.assertEqual((report["frames"], report["seconds"]), (360, 15))
        self.assertEqual([c["frame"] for c in report["cuts"]], [70, 310])
        self.assertEqual(report["picture"][-1]["sourceStartFrame"], 13)
        self.assertEqual(report["aac"]["presentedSamples"], 720000)
        self.assertEqual(sorted(seq._json(self.output / "delivery.json")[0]["native"]), ["card", "detail"])

    @unittest.skipUnless(os.getenv("RIFFGLASS_MEDIA_TEST") == "1", "set RIFFGLASS_MEDIA_TEST=1 for FFmpeg")
    def test_explicit_native_movie_and_bad_frame_receipt(self):
        self.build(media=True)
        self.prepare()
        native(self.insert, 199, "Insert", pictures=120)
        explicit = []
        for i, row in enumerate(self.index["takes"]):
            folder = self.root / str(i)
            native(folder, 120, "Mira", take=row["take"], project=self.projects[i])
            ledger(folder, folder / "native.json", ".native", 120, i)
            explicit.append(str(folder))
        stamp = self.insert / ".native/0100.json"
        original = stamp.read_bytes()
        save(stamp, {})
        with self.assertRaisesRegex(ValueError, "Stale native picture"):
            self.deliver(presenters=explicit, review=True)
        self.assertFalse(self.output.exists())
        stamp.write_bytes(original)
        with redirect_stdout(StringIO()):
            campaign.main(["deliver", str(self.path), str(self.plan), str(self.insert), str(self.output),
                           "--presenters", *explicit, "--review", "--burn"])
        report = seq._json(self.output / "check.json")[0]
        self.assertEqual((report["frames"], report["aac"]["presentedSamples"]), (360, 720000))
        self.assertTrue(report["burn"])
        self.assertEqual(report["cuts"], [])
        self.assertEqual(sorted(seq._json(self.output / "delivery.json")[0]["native"]), ["close", "detail", "hook"])


if __name__ == "__main__":
    unittest.main()
