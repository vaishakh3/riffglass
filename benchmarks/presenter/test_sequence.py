"""Synthetic stereo fixtures. No renderer, TTS, model loader or network."""

from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from sequence import (
    BLOCK, FRAMES, MODELS, SAMPLES, STEP,
    caption_at, frame_at, narration, resolve, soundtrack, verify, visual_cut,
)


def save(path, data):
    path.write_text(json.dumps(data), encoding="utf-8")


def fixture(path, line, level, *, pcm=None):
    path.mkdir()
    audio = sha256(bytes([level])).hexdigest()
    words = []
    for i, token in enumerate(line.split()):
        start = (19200, 28111, 41000, 64000, 82000, 101200, 144000)[i]
        words.append(dict(word=token.rstrip("."), startSample=start, endSample=start + 8000))
    save(path / "speech.json", dict(
        line=line, sampleRate=48000, samples=BLOCK, words=words, sha256=audio,
        phones=[dict(word=i, phone="ay", startSample=w["startSample"], endSample=w["endSample"])
                for i, w in enumerate(words)],
    ))
    models = {}
    for name in MODELS:
        data = name.encode()
        (path / f"{name}.glb").write_bytes(data)
        models[name] = dict(sha256=sha256(data).hexdigest())
    save(path / "performance.json", dict(
        models=models, audio=audio, frames=120, fps=24, performer="ines", camera="phone",
        handheld=dict(seed=1489), refocus=dict(screen=dict(timesMs=[225, 287])),
        glance=dict(timesMs=[1519, 1574, 1854, 1924]),
    ))
    header = dict(format="riffglass.media/1", kind="audio", source=audio, width=0, height=0, frames=0, samples=BLOCK)
    if pcm is None:
        pcm = bytes([level, 0, level + 1, 0]) * BLOCK
    media = json.dumps(header).encode() + b"\n" + pcm
    voice = f"media/objects/{sha256(media).hexdigest()}.rgmedia"
    (path / voice).parent.mkdir(parents=True)
    (path / voice).write_bytes(media)
    bindings = ''.join(f'input {k}Base: Mesh = meshFile("{k}.glb")\n' for k in MODELS)
    (path / "main.rg").write_text(
        bindings +
        f'input voice: Media = mediaFile("{voice}")\n'
        'video Mira { sequence [sceneShot(portrait(lens), 5s).narrate(voice, at = 0s)] }\n'
        'export Mira to "mira.mp4" at 24fps\n'
    )


def glass():
    return visual_cut("glass", occurrence=1, edge="start", offset_samples=-3840)


class SequenceTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.hook, self.close = (Path(temp.name) / name for name in ("hook", "close"))
        fixture(self.hook, "Watch the light move across the glass.", 3)
        fixture(self.close, "That little detail makes all the difference.", 17)

    def plan(self, **kwargs):
        return resolve(self.hook, self.close, **kwargs)

    def test_three_intervals_no_terminal_picture_or_product_sound(self):
        p = self.plan()
        self.assertEqual(len(p["frames"]), FRAMES)
        for index, name, local in (
            (0, "hook", 0), (119, "hook", 119), (120, "detail", 0), (239, "detail", 119),
            (240, "close", 0), (359, "close", 119),
        ):
            row = frame_at(p, index)
            self.assertEqual((row["shot"], row["localFrame"], row["sample"]), (name, local, index * STEP))
        pcm = soundtrack(self.hook, self.close)
        self.assertEqual(len(pcm), 4 * SAMPLES)
        self.assertEqual(pcm[:4 * BLOCK], narration(self.hook))
        self.assertFalse(any(pcm[4 * BLOCK : 8 * BLOCK]))
        self.assertEqual(pcm[8 * BLOCK :], narration(self.close))
        self.assertEqual(pcm[:4], bytes([3, 0, 4, 0]))
        self.assertEqual(pcm[-4:], bytes([17, 0, 18, 0]))
        for index in (-1, 360, False, 2.0):
            with self.assertRaises(ValueError):
                frame_at(p, index)
        for t in (-1, SAMPLES, 1.0, True):
            with self.assertRaises(ValueError):
                caption_at(p, t)

    def test_word_lead_is_picture_only_and_must_have_coverage(self):
        with self.assertRaisesRegex(ValueError, r"needs 170.*short by 50"):
            self.plan(edit=glass())
        a = self.plan(detail_frames=170)
        b = self.plan(edit=glass(), detail_frames=170)
        self.assertEqual(b["cuts"][0], dict(
            id="show-glass", anchorSample=144000, wordIndex=6, requestedSample=140160,
            frame=70, resolvedSample=140000, errorSamples=-160,
        ))
        self.assertEqual(frame_at(b, 69)["shot"], "hook")
        self.assertEqual(frame_at(b, 70)["localFrame"], 0)
        self.assertEqual(frame_at(b, 239)["localFrame"], 169)
        self.assertEqual(frame_at(b, 240)["localFrame"], 0)
        self.assertEqual(frame_at(b, 73)["shot"], "detail")
        self.assertEqual(frame_at(b, 73)["speaker"], "hook")
        self.assertEqual(frame_at(b, 73)["caption"], "move across the glass.")
        self.assertIsNone(frame_at(b, 120)["speaker"])
        for key in ("captions", "audio", "silence"):
            self.assertEqual(a[key], b[key])
        self.assertEqual(a["frames"][240:], b["frames"][240:])

    def test_occurrence_edges_and_half_frame_tie(self):
        edit = visual_cut("THE", occurrence=2, edge="end", offset_samples=-200)
        plan = self.plan(edit=edit, detail_frames=240)
        cut = plan["cuts"][0]
        self.assertEqual(cut["anchorSample"], 109200)
        self.assertEqual((cut["requestedSample"], cut["frame"], cut["errorSamples"]), (109000, 55, 1000))
        edit["anchor"]["word"] = "changed"
        self.assertEqual(plan["edit"]["anchor"]["word"], "THE")

    def test_caption_time_is_sample_accurate_and_text_only_edits_stay_local(self):
        source = "0" * 64
        raw = self.plan(detail_hash=source)
        new = self.plan(detail_hash=source, captions={"close.caption.1": "A little detail"})
        self.assertIsNone(caption_at(raw, 19199))
        self.assertEqual(caption_at(raw, 19200)["text"], "Watch the light")
        self.assertIsNone(caption_at(raw, 49000))
        self.assertEqual(caption_at(new, 480000 + 19200)["text"], "A little detail")
        self.assertEqual(frame_at(raw, 9)["caption"], None)
        self.assertEqual(frame_at(new, 250)["caption"], "A little detail")
        self.assertEqual(raw["cache"]["picture"], new["cache"]["picture"])
        self.assertEqual(raw["cache"]["narration"], new["cache"]["narration"])
        self.assertNotEqual(raw["cache"]["captions"], new["cache"]["captions"])
        self.assertIsNone(self.plan()["cache"]["picture"])
        for bad in ({"x": "new"}, {"hook.caption.1": ""}, {"hook.caption.1": "One\nTwo"}):
            with self.assertRaises(ValueError):
                self.plan(captions=bad)

    def test_reject_invalid_edits_and_clocks(self):
        for field, value in (
            ("word", "missing"), ("word", "glass."), ("occurrence", 0), ("occurrence", True),
            ("occurrence", 2), ("occurrence", 1.5), ("edge", "middle"),
        ):
            edit = glass()
            edit["anchor"][field] = value
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                self.plan(edit=edit, detail_frames=240)
        for changes in (
            dict(offsetSamples=1.0), dict(offsetSamples=-144001), dict(offsetSamples=-144000),
            dict(offsetSamples=96001), dict(id="hook.caption.1"), dict(id="detail.camera"),
            dict(kind="audioCut"), dict(to="close"), dict(unknown=True),
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.plan(edit={**glass(), **changes}, detail_frames=240)
        for bad in (dict(detail_frames=120.0), dict(detail_frames=0), dict(fps=25), dict(sample_rate=44100)):
            with self.assertRaises(ValueError):
                self.plan(**bad)

    def test_receipt_rejects_source_alignment_and_geometry_drift(self):
        plan = self.plan(detail_hash="5" * 64, renderer="test/1")
        args = ("5" * 64, "test/1")

        def recheck(receipt, sha=args[0], version=args[1]):
            return verify(receipt, self.hook, self.close, detail_hash=sha, renderer=version)

        self.assertTrue(recheck(json.loads(json.dumps(plan))))
        for sha, version in (("6" * 64, args[1]), (args[0], "test/2")):
            with self.assertRaises(ValueError):
                recheck(plan, sha, version)
        for name in ("speech.json", "performance.json", "main.rg", "face.glb"):
            p = self.hook / name
            original = p.read_bytes()
            p.write_bytes(original + b" ")
            with self.subTest(file=name), self.assertRaises(ValueError):
                recheck(plan)
            p.write_bytes(original)
        wrong = deepcopy(plan)
        wrong["frames"][41]["speaker"] = None
        with self.assertRaises(ValueError):
            recheck(wrong)
        media = next((self.close / "media/objects").glob("*.rgmedia"))
        media.write_bytes(b"bad")
        with self.assertRaisesRegex(ValueError, "media"):
            self.plan()

    def test_identity_and_lens_calibration(self):
        common = dict(
            format="riffglass.portrait/v1", id="mara", rig="adult-hm08-split/v1",
            sha256="1" * 64, neutralSha256="2" * 64, guidesSha256=sha256(b"guide").hexdigest(),
        )
        for root in (self.hook, self.close):
            (root / "guides.npz").write_bytes(b"guide")
            path = root / "performance.json"
            meta = json.loads(path.read_bytes())
            meta["identity"] = common
            save(path, meta)
        self.plan()
        for change in (dict(id="other"), dict(rig="unknown"), dict(neutralSha256="3" * 64),
                       dict(format="old"), dict(sha256="4" * 64)):
            save(path, {**meta, "identity": {**common, **change}})
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.plan()
        (self.close / "eyes.glb").write_bytes(b"studio")
        meta["models"]["eyes"]["sha256"] = sha256(b"studio").hexdigest()
        save(path, meta)
        with self.assertRaisesRegex(ValueError, "geometry"):
            self.plan()
        meta["camera"] = "studio"
        self.close.joinpath("guides.npz").write_bytes(b"changed")
        save(path, meta)
        with self.assertRaisesRegex(ValueError, "guides"):
            self.plan()
        self.close.joinpath("guides.npz").write_bytes(b"guide")
        self.plan()

    def test_single_active_narration_and_model_bindings(self):
        path = self.hook / "main.rg"
        source = path.read_text()
        for old, new in (('meshFile("face.glb")', 'meshFile("eyes.glb")'),
                         (".narrate", "\n// .narrate"),
                         (")] }", "),sceneShot(portrait(lens), 5s)] }"),
                         (")] }", ").audioAutomation([audioKey(0s, gain = 0.5)])] }")):
            path.write_text(source.replace(old, new))
            with self.subTest(new=new), self.assertRaises(ValueError):
                self.plan()

    def test_reject_shifted_word_even_when_phones_move_too(self):
        from sequence import _digest, _file, _hash

        path = self.hook / "main.rg"
        source = path.read_text()
        speech = self.hook / "speech.json"
        timing = _file(speech)
        edit = dict(id=_hash([_digest(source.encode()), timing]), accents=[[0, 0]] * 7,
                    captions=True, cuts=[False] * 6)
        titles = ('\n    .withSubtitles(subtitles([\n'
                  '        subtitleCue(400ms, 3167ms, "Watch the light move across the glass.")\n    ]))')
        path.write_text(source.replace(")] }", ")" + titles + "] }") +
                        "\n// riffglass.words/1 " + json.dumps(edit) + "\n")
        self.plan()
        data = json.loads(speech.read_bytes())
        for row in (data["words"][-1], data["phones"][-1]):
            row["startSample"] += 1500
        save(speech, data)
        with self.assertRaisesRegex(ValueError, "alignment"):
            self.plan()
        path.write_text(source)
        meta = self.hook / "performance.json"
        record = json.loads(meta.read_bytes())
        save(meta, {**record, "alignmentSha256": timing})
        with self.assertRaisesRegex(ValueError, "alignment"):
            self.plan()
        save(meta, {**record, "alignmentSha256": _file(speech), "mediaSha256": "1" * 64})
        with self.assertRaisesRegex(ValueError, "narration"):
            self.plan()

    def test_reject_malformed_inputs(self):
        p = self.hook / "speech.json"
        original = json.loads(p.read_bytes())
        for key, value in (("startSample", 2), ("endSample", BLOCK + 1), ("word", "wrong"),
                           ("startSample", 40001), ("end", 1.5)):
            broken = deepcopy(original)
            broken["words"][2][key] = value
            save(p, broken)
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.plan()
        for changes in (dict(sha256="0" * 64), dict(sampleRate=44100), dict(samples=720000)):
            save(p, {**original, **changes})
            with self.assertRaises(ValueError):
                self.plan()
        save(p, original)
        main = self.close / "main.rg"
        source = main.read_text()
        for before, after in (("24fps", "30fps"), ("5s)", "6s)"), ("at = 0s", "at = 1s")):
            main.write_text(source.replace(before, after))
            with self.assertRaises(ValueError):
                self.plan()
        main.write_text(source)
        meta = self.close / "performance.json"
        save(meta, {**json.loads(meta.read_bytes()), "performer": "mira"})
        with self.assertRaisesRegex(ValueError, "Presenter"):
            self.plan()

    def test_js_shuffled_seeking_matches_the_resolved_table(self):
        plan = self.plan(edit=glass(), detail_frames=170)
        order = [n * 137 % FRAMES for n in range(FRAMES)] + [0, 70, 239, 359]
        code = """
import { readFileSync } from 'node:fs';
import { sequence } from './web/sequence.mjs';
const [plan, order] = JSON.parse(readFileSync(0, 'utf8'));
const view = sequence(plan);
console.log(JSON.stringify(order.map(view.frameAt)));
"""
        result = subprocess.run(
            ["node", "--input-type=module", "-e", code], cwd=Path(__file__).parent,
            input=json.dumps([plan, order]), capture_output=True, text=True, check=True,
        )
        self.assertEqual(json.loads(result.stdout), [frame_at(plan, i) for i in order])


if __name__ == "__main__":
    unittest.main()
