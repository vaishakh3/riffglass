"""Stage caching, fixed clocks and trusted-local publication for pair.py."""

import contextlib
from io import StringIO
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

import pair


class PairTests(unittest.TestCase):
    def setUp(self):
        d = TemporaryDirectory(prefix="test portrait pair ")
        self.addCleanup(d.cleanup)
        self.root = Path(d.name)
        self.args = pair.options([str(self.root)])
        self.quiet = contextlib.redirect_stderr(StringIO())
        self.quiet.__enter__()
        self.addCleanup(self.quiet.__exit__, None, None, None)

    def test_pair_checks_mixed_lining_against_both_captures(self):
        def audit(*args, output):
            self.assertEqual(
                args, (*pair.PYTHON, pair.HERE / "validate_portrait.py", "--lining",
                       Path("a/project"), Path("b/project"), "--identity", Path("actor"),
                       "--capture", Path("a.bin"), "--other-capture", Path("b.bin")),
            )
            output.write_text('{"checked":true}')

        with patch.object(pair, "run", side_effect=audit):
            result = pair.validate(self.root, Path("actor"), [Path("a"), Path("b")],
                                   [Path("a.bin"), Path("b.bin")])
        self.assertEqual(result, {"checked": True})

    def test_examples_keep_the_typed_reading_and_replace_only_the_identity(self):
        from read import resolve

        for campaign, expected in [
            (False, ["Maybe Bob prefers blue.", "We were really early."]),
            (
                True,
                ["Watch the light move across the glass.", "That little detail makes all the difference."],
            ),
        ]:
            self.args.campaign = campaign
            script = self.root / "test.rg"
            for text, line in zip(pair.scripts(self.args, "nari"), expected, strict=True):
                script.write_bytes(text)
                _, take = resolve(script)
                self.assertEqual(take["identity"], "nari")
                self.assertEqual(take["camera"], "phone")
                self.assertTrue(take["handheld"])
                self.assertEqual(take["line"], line)

    def test_preflight_both_readings_before_any_synthesis(self):
        a = pair.HERE / "lines/mara-a.rg"
        for scripts, actor, diagnostic in [
            ([a, a], "mara", "different lines"),
            ([a, pair.HERE / "lines/mara-b.rg"], "simone", "portrait ID"),
            ([a, pair.HERE / "lines/mira.rg"], "mara", "portrait ID"),
        ]:
            self.args.scripts = scripts
            with patch.object(pair, "reading", side_effect=AssertionError):
                with self.assertRaisesRegex(ValueError, diagnostic):
                    pair.prepare(self.args, None, dict(id=actor), {})

    def test_only_owned_directories_and_complete_immutable_stages(self):
        other = self.root / "untouched"
        other.write_text("keep")
        with self.assertRaisesRegex(ValueError, "new directory"):
            pair.initialize(self.root)
        self.assertEqual(list(self.root.iterdir()), [other])
        cache = self.root / "new"
        pair.initialize(cache)
        pair.initialize(cache)

        def write(out):
            out.mkdir()
            (out / "data").write_bytes(b"abc")

        build = Mock(side_effect=write)
        get = lambda: pair.cached(cache, "captures", {"input": "hash"}, build)
        p = get()
        self.assertEqual(get(), p)
        build.assert_called_once()
        (p / "data").write_bytes(b"bad")
        with self.assertRaisesRegex(ValueError, "Changed captures cache"):
            get()
        build.assert_called_once()
        self.assertEqual((p / "data").read_bytes(), b"bad")
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            pair.cached(cache, "readings", {}, lambda out: out.mkdir())
        self.assertFalse(any((cache / "readings").iterdir()))

    def test_interrupted_stage_is_never_published(self):
        def fail(out):
            out.mkdir()
            (out / "file").write_bytes(b"incomplete")
            raise OSError("interrupted")

        with self.assertRaisesRegex(OSError, "interrupted"):
            pair.cached(self.root, "players", dict(actor="nari"), fail)
        self.assertFalse(any((self.root / "players").iterdir()))

    def test_cache_cannot_follow_a_link(self):
        try:
            (self.root / "players").symlink_to(self.root, target_is_directory=True)
        except OSError:
            self.skipTest("directory links unavailable")
        with self.assertRaisesRegex(ValueError, "local directory"):
            pair.cached(self.root, "players", {}, Mock(side_effect=AssertionError))

    def test_delivery_tools_do_not_change_the_pair(self):
        changed = set()
        original = pair.digest

        def file_hash(path):
            return "0" * 64 if path.name in changed else original(path)

        with patch.object(pair, "digest", file_hash):
            revision = pair.versions()
            changed.update(("proof_pair.py", "assemble.py", "export.mjs", "offline.mjs"))
            changed.update(("trace.py", "detect_portrait.py", "check_detector.py"))
            self.assertEqual(pair.versions(), revision)
            changed.add("pack.mjs")
            packaged = pair.versions()
            self.assertNotEqual(packaged["player"], revision["player"])
            self.assertEqual(packaged, dict(revision, player=packaged["player"]))
            changed.add("native_seat.py")
            self.assertNotEqual(pair.versions()["read"], revision["read"])
            self.assertEqual(pair.versions()["bake"], revision["bake"])

    def test_cache_keys_are_local_to_each_line_and_voice(self):
        model = self.root / "m"
        voice = self.root / "voice"
        voice.mkdir()
        audio = voice / "speech.wav"
        alignment = voice / "speech.json"
        audio.write_bytes(b"v1")
        alignment.write_bytes(b"[]")
        script = self.root / "line.rg"
        script.write_bytes(b"line 1")

        def fake(*cmd):
            dest = cmd[4]
            dest.mkdir()
            (dest / "line.rg").write_bytes(cmd[3].read_bytes())

        with patch.object(pair, "run", side_effect=fake) as build:

            def line(voice=None, name="one", fill=False, shade=False, room=False):
                return pair.reading(
                    self.root,
                    script,
                    voice,
                    model,
                    dict(sha256=name),
                    dict(read="a", sdk="b"),
                    native_fill=fill,
                    native_shade=shade,
                    native_room=room,
                )

            self.assertFalse(self.args.native_fill)
            original = line()
            self.assertNotIn("--native-fill", build.call_args.args)
            filled = line(fill=pair.options([str(self.root), "--native-fill"]).native_fill)
            self.assertEqual(build.call_args.args.count("--native-fill"), 1)
            self.assertEqual(line(fill=True), filled)
            self.assertFalse(self.args.native_shade)
            shaded = line(shade=pair.options([str(self.root), "--native-shade"]).native_shade)
            self.assertEqual(build.call_args.args.count("--native-shade"), 1)
            self.assertNotIn("--native-fill", build.call_args.args)
            self.assertEqual(line(fill=True, shade=True), shaded)
            self.assertFalse(self.args.native_room)
            apartment = line(room=pair.options([str(self.root), "--native-room"]).native_room, shade=True)
            self.assertEqual(build.call_args.args.count("--native-room"), 1)
            self.assertEqual(build.call_args.args.count("--native-shade"), 1)
            self.assertEqual(line(room=True, shade=True), apartment)
            first = line(voice)
            audio.write_bytes(b"v2")
            second = line(voice)
            alignment.write_bytes(b"[1]")
            third = line(voice)
            changed = line(name="two")
            self.assertEqual(line(), original)
            script.write_bytes(b"line 2")
            self.assertEqual(
                len({original, filled, shaded, apartment, first, second, third, changed, line()}), 9
            )
            self.assertEqual(build.call_count, 9)

    def test_frame_selection_does_not_change_the_render_recipe(self):
        stream = self.root / "shot.bin"
        stream.write_bytes(b"geometry")
        run = Mock()
        args = pair.options(
            [
                str(self.root),
                "--render",
                "cycles",
                "--blender",
                sys.executable,
                "--frames",
                "21",
                "5",
                "119",
                "0",
            ]
        )
        with patch.object(pair, "run", run):
            p = pair.shoot(args, self.root, stream)
            cmd = run.call_args.args
            self.assertEqual(cmd[cmd.index(p) + 1 : cmd.index("--samples")], ("21", "5", "119", "0"))
            self.assertEqual(cmd[cmd.index("--samples") + 1], "15")
            self.assertEqual(cmd[cmd.index("--taps") + 1], "3")
            self.assertIn("--portrait-fill", cmd)
            self.assertIn("--resume", cmd)
            args.frames = None
            self.assertEqual(pair.shoot(args, self.root, stream), p)
            args.campaign = True
            self.assertNotEqual(pair.shoot(args, self.root, stream), p)
            cmd = run.call_args.args
            self.assertEqual(cmd[cmd.index("--samples") + 1], "12")
            args.frames = [21]
            (self.root / "fit.json").write_text("{}")
            cases = pair.review(args, self.root, stream, self.root)
            self.assertEqual(len(set(cases.values())), 13)
            commands = [call.args for call in run.call_args_list[3:]]
            self.assertEqual(sum(c.count("--source-pose") for c in commands), 21)
            for c in commands:
                self.assertNotIn("--phone-sensor", c)
                self.assertNotIn("21", c)
                self.assertIn("--source-fixate", c)
                self.assertEqual(c[c.index("--taps") + 1], "1")

    def test_cli_rejects_invalid_clocks_and_ambiguous_sources(self):
        base = [str(self.root), "--blender", sys.executable]
        for argv in [
            ["--fixture", "mara", "--identity", "baked"],
            ["--campaign", "--speech-b", "recording"],
            ["--campaign", "--scripts", "a.rg", "b.rg"],
            ["--render", "native", "--frames", "1"],
            ["--native-room", "--views"],
            ["--native-room", "--render", "cycles"],
            ["--render", "cycles", "--frames", "120"],
            ["--render", "cycles", "--frames", "-1"],
            ["--render", "cycles", "--frames", "7", "7"],
            ["--threads", "0"],
            ["--detect", "portrait.png"],
            ["--groom", "coil"],
            ["--sweater", "forest"],
            ["--identity", "baked", "--crew"],
            ["--portrait", "a", "b", "--model", "local.task"],
            ["--detect", "face", "--identity", "bake"],
            ["--detect", "face", "--model", "task", "--id", "a", "--focal-pixels", "nan"],
        ]:
            with self.assertRaises(SystemExit):
                pair.options(base + argv)

    def test_detection_reuses_only_the_same_image_model_lens_and_detector(self):
        import detect_portrait as detector

        folder = pair.HERE / "portrait/fixtures/mara"
        photo = folder / "mara.png"
        model = self.root / "weights.task"
        model.write_bytes(b"local test")
        args = pair.options(
            [
                str(self.root / "private"),
                "--detect",
                str(photo),
                "--model",
                str(model),
                "--id",
                "mara",
                "--focal-pixels",
                "3900",
                "--groom",
                "loose-knot",
            ]
        )
        pair.initialize(args.output)
        with self.assertRaisesRegex(ValueError, "pinned"):
            pair.detected(args)
        prefix = pair.digest(model)

        def create(image, weights, out, *, identity, focal_pixels, groom):
            ann = pair.object_json(folder / "points.json", 131072)
            ann.update(groom=groom, focalPixels=focal_pixels)
            ann["draft"].update(modelSha256=prefix, version="test")
            out.write_text(json.dumps(ann))
            return ann

        with patch.object(detector, "write_trace", side_effect=create) as write, patch.object(
            detector, "MODEL", prefix
        ), patch("importlib.metadata.version", return_value="test"):
            pair1 = pair.detected(args)
            args.campaign = True
            self.assertEqual(pair.detected(args), pair1)
            self.assertEqual(write.call_count, 1)
            self.assertEqual(pair.wardrobe(args, pair1), pair1)
            original = pair1[1].read_bytes()
            args.sweater, args.crew = "forest", True
            styled = pair.wardrobe(args, pair.detected(args))
            self.assertEqual(write.call_count, 1)
            self.assertEqual(pair1[1].read_bytes(), original)
            self.assertEqual(styled[0], pair1[0])
            self.assertNotEqual(styled[1], pair1[1])
            ann = pair.object_json(styled[1], 131072)
            self.assertEqual(ann.pop("sweater"), "forest")
            self.assertEqual(ann.pop("crew"), dict(neckSpreadMm=6))
            self.assertEqual(ann, json.loads(original))
            self.assertEqual(styled, pair.wardrobe(args, pair1))
            args.sweater = "slate"
            self.assertNotEqual(pair.wardrobe(args, pair1), styled)
            args.focal_pixels = 3950
            self.assertNotEqual(pair.detected(args), pair1)
            args.groom = "knot"
            _, changed = pair.detected(args)
            self.assertEqual(write.call_count, 3)
            changed.write_bytes(b"broken")
            with self.assertRaisesRegex(ValueError, "Changed drafts"):
                pair.detected(args)
            args.detect = folder.parent / "nari/nari.png"
            with self.assertRaisesRegex(ValueError, "changed during annotation"):
                pair.detected(args)
            self.assertEqual(write.call_count, 4)

    def test_concurrent_identical_build_rechecks_the_published_stage(self):
        def write(out):
            out.mkdir()
            (out / "data").write_bytes(b"winner")

        def colliding(out):
            self.winner = pair.cached(self.root, "players", {}, write)
            write(out)

        result = pair.cached(self.root, "players", {}, colliding)
        self.assertEqual(result, self.winner)
        self.assertEqual((result / "data").read_bytes(), b"winner")
        self.assertEqual(list((self.root / "players").iterdir()), [result.parent])
        (result.parent / "receipt.json").write_text('{"files": {}}')
        with self.assertRaisesRegex(ValueError, "Changed players"):
            pair.cached(self.root, "players", {}, Mock(side_effect=AssertionError))

    def test_views_check_fit_even_for_prebuilt_assets(self):
        self.args.identity = self.root
        self.args.views = True
        (self.root / "identity.json").write_text('{"id": "mara"}')
        (self.root / "fit.json").write_text('{"sourceCamera": {"distance": 1}, "controls": {}}')
        meta = dict(sourceCamera=dict(distance=2), controls={})
        with patch.object(pair.asset, "resources", return_value=(meta,)):
            with self.assertRaisesRegex(ValueError, "source camera"):
                pair.identity(self.args, {})
            meta["sourceCamera"]["distance"] = 1
            self.assertEqual(pair.identity(self.args, {}), (self.root, meta))
            (self.root / "fit.json").write_text("[]")
            with self.assertRaisesRegex(ValueError, "JSON object"):
                pair.identity(self.args, {})

    def test_movie_tools_preflight_before_render(self):
        for missing in ("ffmpeg", "ffprobe"):
            with patch.object(pair.shutil, "which", side_effect=lambda x: x != missing):
                for mode in ("cycles", "native"):
                    with self.assertRaises(SystemExit):
                        pair.options([str(self.root), "--render", mode])
                pair.options([str(self.root), "--render", "cycles", "--frames", "21"])
                pair.options([str(self.root)])

    def two_takes(self, movie=None):
        from web import screening

        cache = self.root / "cache"
        rows = []
        for letter, line in zip("ab", ('Look "here" & <there>.', "The second one.")):
            site = cache / letter
            (site / "runtime").mkdir(parents=True)
            for filename in screening.PLAYER:
                (site / filename).write_bytes(letter.encode())
            # Exercise the real stream encoder without compiling a scene.
            script = """
                import { serialize } from './stream.mjs';
                import { gzipSync } from 'node:zlib';
                const take = { format: 'mira.web/1', actors: [{ id: 'hair' }], images: [],
                  frames: Array(120).fill([]), voice: new Int16Array(480000),
                  fps: 24, sampleRate: 48000, line: JSON.parse(process.argv[1]) };
                process.stdout.write(gzipSync(serialize(take)));
            """
            packed = subprocess.check_output(
                ["node", "--input-type=module", "-e", script, json.dumps(line)], cwd=pair.WEB
            )
            (site / "take.bin").write_bytes(packed)
            (site / "index.html").write_bytes((pair.WEB / "index.html").read_bytes())
            (site / "unused.wav").write_bytes(b"private voice take")
            cfg = dict(
                line=line, portraitId="mara", count=120, fps=24, takeSha256=pair.digest(site / "take.bin")
            )
            performance = dict(
                seals=[10, 18] if letter == "a" else [],
                blinks=[5, 66],
                vowelFrame=21,
                labiodentalFrames=[26, 27, 28] if letter == "a" else [],
            )
            row = dict(line=line, player=letter, performance=performance)
            if movie:
                name = movie + ".mp4"
                (site / name).write_bytes(letter.encode())
                sha = pair.digest(site / name)
                row.update(movie="build/" + name, movieSha256=sha)
                if movie == "native":
                    cfg.update(proxy=name, proxySha256=sha)
                else:
                    cfg.update(studio=dict(src=name, sha256=sha))
            pair.asset.record(site / "config.json", cfg)
            rows.append(row)
        return cache, self.root / "site", rows

    def test_two_take_export_contains_only_player_files(self):
        from web import screening

        cache, out, rows = self.two_takes()
        original = pair.inventory(cache)
        screening.export(cache, out, rows)
        self.assertEqual(original, pair.inventory(cache))
        for i, page in enumerate((out, out / "b")):
            inventory = {p for p in pair.inventory(page) if not p.startswith("b/")}
            expected = {*screening.PLAYER, "index.html", "takes.css", "pair/shared.mjs"}
            if not i:
                expected.add("identity.bin")
            self.assertEqual(inventory, expected)
            cfg = pair.object_json(page / "config.json", 4096)
            self.assertEqual((page / "live.mjs").read_bytes(), (pair.WEB / "live.mjs").read_bytes())
            shared = cfg["shared"]
            self.assertEqual(cfg["takeSha256"], pair.digest(page / "take.bin"))
            self.assertEqual(shared["src"], "../identity.bin" if i else "./identity.bin")
            self.assertEqual(shared["sha256"], pair.digest(out / "identity.bin"))
            self.assertEqual(shared["sourceSha256"], original["ab"[i] + "/take.bin"])
            html = (page / "index.html").read_text()
            self.assertEqual(html.count('aria-current="page"'), 1)
            self.assertIn("../index.html" if i else "./b/index.html", html)
            self.assertIn("Look &quot;here&quot; &amp; &lt;there&gt;.", html)
            self.assertIn('data-cue="21"', html)
            self.assertEqual("Lip seal" in html, i == 0)
            self.assertEqual('data-cue="27"' in html, i == 0)
            self.assertNotIn("Tongue", html)
        with self.assertRaisesRegex(ValueError, "new player directory"):
            screening.export(cache, out, rows)

    def test_review_site_rejects_private_destinations_before_build(self):
        cache = self.root / "private"
        cache.mkdir()
        link = self.root / "alias"
        link.symlink_to(cache)
        for destination in (cache, cache / "public", link / "session", self.root):
            with self.assertRaisesRegex(ValueError, "outside"):
                pair.pair(pair.options([str(cache), "--site", str(destination)]))
        self.assertFalse(list(cache.iterdir()))

    def test_no_partial_site_on_failed_second_take(self):
        from web import screening

        cache, out, rows = self.two_takes("native")
        for frame in (True, -1, 120, 1.0, "21"):
            rows[1]["performance"]["vowelFrame"] = frame
            with self.assertRaisesRegex(ValueError, "inspection frame"):
                screening.export(cache, out, rows)
        rows[1]["performance"]["vowelFrame"] = 24
        (cache / "b/native.mp4").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "movie differs"):
            screening.export(cache, out, rows)
        self.assertFalse(out.exists())
        (cache / "b/native.mp4").write_bytes(b"b")
        screening.export(cache, out, rows)
        self.assertEqual((out / "b/native.mp4").read_bytes(), b"b")

    def test_refuse_external_or_stale_sources(self):
        from web import screening

        cache, out, rows = self.two_takes("studio")
        original = rows[1]["player"]
        rows[1]["player"] = ".."
        with self.assertRaisesRegex(ValueError, "local player"):
            screening.export(cache, out, rows)
        rows[1]["player"] = original
        cfg = cache / "b/config.json"
        obj = pair.object_json(cfg, 4096)
        pair.asset.record(cfg, dict(obj, portraitId="nari"))
        with self.assertRaisesRegex(ValueError, "same portrait"):
            screening.export(cache, out, rows)
        pair.asset.record(cfg, obj)
        track = cache / "b/take.bin"
        data = track.read_bytes()
        track.write_bytes((cache / "a/take.bin").read_bytes())
        with self.assertRaisesRegex(ValueError, "live player differs"):
            screening.export(cache, out, rows)
        pair.asset.record(cfg, dict(obj, takeSha256=pair.digest(track)))
        with self.assertRaisesRegex(ValueError, "serialized take"):
            screening.export(cache, out, rows)
        self.assertFalse(out.exists())
        track.write_bytes(data)
        pair.asset.record(cfg, obj)
        script = cache / "b/live.mjs"
        script.rename(self.root / "script")
        script.symlink_to(self.root / "script")
        with self.assertRaisesRegex(ValueError, "links"):
            screening.export(cache, out, rows)
        self.assertFalse(out.exists())
        script.unlink()
        (self.root / "script").rename(script)
        screening.export(cache, out, rows)
        self.assertEqual((out / "studio.mp4").read_bytes(), b"a")
