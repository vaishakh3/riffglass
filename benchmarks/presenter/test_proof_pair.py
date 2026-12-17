"""Two short synthetic excerpts. RIFFGLASS_MEDIA_TEST=1 exercises FFmpeg."""

import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import proof_pair as pair
import sequence as seq
import sequence_check as qa
from test_assemble import _png, _voice
from test_sequence import fixture, save


def _reading(path, line, seed, *, end=72000):
    pcm = _voice(seed)[:4 * end] + bytes(4 * (seq.BLOCK - end))
    fixture(path, line, seed, pcm=pcm)
    (path / "guides.npz").write_bytes(b"shared groom")
    meta = seq._json(path / "performance.json")[0]
    meta.update(
        alignmentSha256=seq._file(path / "speech.json"),
        mediaSha256=next((path / "media/objects").iterdir()).stem,
        identity=dict(id="test", format="riffglass.portrait/v1", rig="adult-hm08-split/v1",
                      sha256="a" * 64, neutralSha256="b" * 64, guidesSha256=seq._file(path / "guides.npz")),
    )
    save(path / "performance.json", meta)
    return pcm


def _frames(path, project, shot):
    path.mkdir()
    (path / ".frames").mkdir()
    take = seq._project(project)[0]["take"]
    clock = dict(name="Mira", take=take, width=162, height=288, frames=120, fps=24, seconds=5)
    save(path / "render.json", dict(version=1, capture=str(shot) * 64, shot=clock))
    for i in range(60):
        _frame(path, i, _png(i, shot))


def _frame(path, i, data):
    name = f"{i:04}.png"
    (path / name).write_bytes(data)
    save(path / ".frames" / f"{i:04}.json",
         dict(render=seq._file(path / "render.json"), files={name: seq._digest(data)}))


class ProofPairTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.a, self.b, self.fa, self.fb, self.out = (Path(temp.name) / s for s in ("a", "b", "fa", "fb", "out"))
        self.args = (self.a, self.b, self.fa, self.fb)
        self.left = _reading(self.a, "Maybe Bob prefers blue.", 2, end=101729)
        self.right = _reading(self.b, "We were really early.", 7)

    def frames(self):
        _frames(self.fa, self.a, 1)
        _frames(self.fb, self.b, 2)

    def test_exact_two_prefixes_and_order(self):
        self.frames()
        (self.fb / "0060.png").write_bytes(b"unused")
        plan, files, master = pair._inputs(*self.args, 60)
        self.assertEqual((plan["hardCutFrame"], plan["frames"]), (60, 120))
        self.assertEqual(master, self.left[:480000] + self.right[:480000])
        self.assertEqual(len(master), 960000)
        self.assertEqual([files[r["shot"]][r["localFrame"]] for r in pair._rows(60)[59:61]],
                         [self.fa / "0059.png", self.fb / "0000.png"])
        self.assertEqual(plan["sources"]["b"]["png"][-1], seq._file(self.fb / "0059.png"))

    def test_reject_unaligned_or_truncated_speech(self):
        speech = seq._json(self.a / "speech.json")[0]
        speech["words"][-1]["endSample"] = speech["phones"][-1]["endSample"] = 120001
        save(self.a / "speech.json", speech)
        with self.assertRaisesRegex(ValueError, "Stale performance alignment"):
            pair._reading(self.a, 60)
        meta = seq._json(self.a / "performance.json")[0]
        meta["alignmentSha256"] = seq._file(self.a / "speech.json")
        save(self.a / "performance.json", meta)
        with self.assertRaisesRegex(ValueError, "past the"):
            pair._reading(self.a, 60)

    def test_earliest_cut_preserves_every_nonzero_sample(self):
        for bad in (-1, 0, 9, 61, True, 51.0):
            with self.assertRaisesRegex(ValueError, "10–60"):
                pair._inputs(*self.args, bad)
        for bad in (46, 50):
            with self.assertRaisesRegex(ValueError, "non-silent"):
                pair._inputs(*self.args, bad)
        self.frames()
        plan, _, master = pair._inputs(*self.args, 51)
        self.assertEqual(plan["sourceSamples"], [0, 102000])
        self.assertEqual(master, self.left[:408000] + self.right[:408000])

    def test_different_actor_or_reused_speech(self):
        with self.assertRaisesRegex(ValueError, "different performances"):
            pair._inputs(self.a, self.a, self.fa, self.fb, 60)
        meta = seq._json(self.b / "performance.json")[0]
        meta["identity"]["neutralSha256"] = "c" * 64
        save(self.b / "performance.json", meta)
        with self.assertRaisesRegex(ValueError, "same fitted"):
            pair._inputs(*self.args, 60)

    def test_missing_or_changed_portrait_id_before_render(self):
        meta = seq._json(self.b / "performance.json")[0]
        meta["identity"]["id"] = "other"
        save(self.b / "performance.json", meta)
        with self.assertRaisesRegex(ValueError, "same fitted portrait ID"):
            pair._inputs(*self.args, 51)
        meta["identity"] = None
        save(self.b / "performance.json", meta)
        with self.assertRaisesRegex(ValueError, "aligned portrait"):
            pair._inputs(*self.args, 51)

    def test_missing_stale_or_repeated_frame(self):
        self.frames()
        file = self.fb / "0059.png"
        file.unlink()
        with self.assertRaisesRegex(ValueError, "Requested 60"):
            pair.assemble(*self.args, self.out)
        file.write_bytes(_png(15, 1))
        with self.assertRaisesRegex(ValueError, "Stale Cycles"):
            pair.assemble(*self.args, self.out)
        _frame(self.fb, 59, file.read_bytes())
        with self.assertRaisesRegex(ValueError, "Repeated source pixels"):
            pair.assemble(*self.args, self.out)
        self.assertFalse(self.out.exists())

    def test_swapped_or_missing_ledger_and_stale_take(self):
        self.frames()
        with self.assertRaisesRegex(ValueError, "Stale Cycles"):
            pair._inputs(self.a, self.b, self.fb, self.fa, 60)
        (self.fb / ".frames/0012.json").unlink()
        with self.assertRaisesRegex(ValueError, "Missing Cycles"):
            pair._inputs(*self.args, 60)
        with (self.a / "performance.json").open("a") as f:
            f.write("\n")
        with self.assertRaisesRegex(ValueError, "Stale Cycles"):
            pair._inputs(*self.args, 60)

    def test_second_half_lag_detected_independently(self):
        a, b = self.left[:480000], self.right[:480000]
        with self.assertRaisesRegex(ValueError, "b AAC waveform"):
            qa._clips(a + b, a + bytes(40) + b[:-40], (("a", 0), ("b", 120000)), length=120000)

    @unittest.skipUnless(os.environ.get("RIFFGLASS_MEDIA_TEST") == "1", "opt-in media test")
    def test_tighter_cuts_keep_exact_packet_durations(self):
        self.frames()
        for n in (51, 52):
            out = self.out / str(n)
            report = pair.assemble(*self.args, out, frames_per_take=n)
            self.assertEqual(report["aac"]["presentedSamples"], n * 4000)
            self.assertEqual(report["frames"], n * 2)
            with self.assertRaisesRegex(ValueError, "Stale sample"):
                pair.verify(*self.args, out)

    @unittest.skipUnless(os.environ.get("RIFFGLASS_MEDIA_TEST") == "1", "opt-in media test")
    def test_verify_delivery_from_originals(self):
        self.frames()
        report = pair.assemble(*self.args, self.out)
        self.assertEqual(report["aac"]["presentedSamples"], 240000)
        self.assertEqual(report, pair.verify(*self.args, self.out))
        with self.assertRaises(FileExistsError):
            pair.assemble(*self.args, self.out)
        log = self.out / "input.sha256"
        log.write_bytes(log.read_bytes().replace(seq._file(self.fb / "0000.png").encode(), b"e" * 64))
        # Even a fresh file digest must still prove the encoder received the correct source.
        path = self.out / "sample.json"
        info = seq._json(path)[0]
        info["files"][log.name] = seq._file(log)
        save(path, info)
        with self.assertRaisesRegex(ValueError, "Encoder input order"):
            pair.verify(*self.args, self.out)
