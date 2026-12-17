"""Fast direction checks. Synthesis, rigs and browsers are separate end-to-end checks."""

from hashlib import sha256
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

import read


class ReadingTests(unittest.TestCase):
    def setUp(self):
        base = tempfile.TemporaryDirectory(prefix="reading tests ")
        self.addCleanup(base.cleanup)
        self.root = Path(base.name)
        self.script = self.root / "intent.rg"
        self.text = (read.HERE / "lines/mira.rg").read_text("utf-8")
        self.script.write_text(self.text, encoding="utf-8")

    def test_check_is_local_and_resolves_words(self):
        (self.root / "presenter.rg").write_text('use "other.rg"')
        with mock.patch.object(read.delivery, "generate", side_effect=AssertionError):
            raw, take = read.resolve(self.script)
        self.assertEqual(raw, self.script.read_bytes())
        self.assertEqual(take["pause_after"], "Mira=100")
        self.assertEqual(take["performer"], "mira")
        self.assertTrue(take["captions"])
        self.assertEqual(len(list(self.root.iterdir())), 2)

    def test_bad_words_and_sentence_breaks_fail_before_publication(self):
        dest = self.root / "output"
        with mock.patch.object(read.delivery, "generate", side_effect=AssertionError):
            for bad in [
                self.text.replace('= "smile"', '= "missing"'),
                self.text.replace('= "Mira"', '= "Even"'),
                self.text.replace('= "Mira"', '= "code"'),
                self.text.replace("this smile", "smile smile"),
                self.text.replace("this smile", "22 smiles"),
            ]:
                self.script.write_text(bad)
                with self.assertRaises(ValueError):
                    read.render(self.script, dest)
                self.assertFalse(dest.exists())

    def test_bounds_and_no_overwrite(self):
        dest = self.root / "busy"
        dest.mkdir()
        with self.assertRaises(FileExistsError):
            read.render(self.script, dest)
        self.assertEqual(list(dest.iterdir()), [])
        self.script.write_bytes(b"\xff" + self.text.encode())
        with self.assertRaises(ValueError):
            read.resolve(self.script)
        self.script.write_bytes(b"a" * 8193)
        with self.assertRaisesRegex(ValueError, "regular file"):
            read.resolve(self.script)
        with self.assertRaisesRegex(ValueError, "reading"):
            read.resolve(dest)

    def test_pitch_check_binds_words_without_audio_and_refuses_supplied_speech(self):
        script = read.HERE / "lines/lift.rg"
        with mock.patch.object(read.delivery, "generate", side_effect=AssertionError):
            raw, take = read.resolve(script)
            self.assertEqual(raw, script.read_bytes())
            self.assertEqual(
                read.pitch_args(take),
                [
                    "--turn",
                    "5.1=0.6",
                    "--turn",
                    "7.1=-0.8",
                    "--pitch",
                    "9.1=1.45",
                    "--turn",
                    "11.1=1.1",
                ],
            )
            self.script.write_text(
                'use "presenter.rg"\nconst Shot = Reading('
                'Presenter.Mira(), "Hi!", pitch = [Pitch.Turn("Hi", 1, 1)])'
            )
            with self.assertRaisesRegex(ValueError, "pitch"):
                read.resolve(self.script, self.root)

    def test_pitch_rejects_unknown_words_and_duplicate_nuclei(self):
        def turn(word, vowel=1):
            return dict(shape="turn", word=word, vowel=vowel, semitones=-0.5)

        for invalid in [[turn("no")], [turn("Hi")], [turn("Mira"), turn("2")]]:
            with self.assertRaises(ValueError):
                read.pitch_args(dict(line="Hi Mira. Hi.", pitch=invalid))
        args = read.pitch_args(dict(line="Hi Mira. Hi.", pitch=[turn("1"), turn("Mira"), turn("2", 2)]))
        self.assertEqual(args, ["--turn", "1.1=-0.5", "--turn", "2.1=-0.5", "--turn", "2.2=-0.5"])

    def test_synthesis_duration_is_separate_from_narration(self):
        self.script.write_text(
            'use "presenter.rg"\nconst Shot = Reading(Presenter.Mira(), "Hi!", durationPercent = 125)',
            encoding="utf-8",
        )
        _, take = read.resolve(self.script)
        self.assertEqual(take["duration_percent"], 125)
        with mock.patch.object(read.delivery, "generate") as generate:
            read.stock_voice(self.root, take)
            generate.assert_called_once_with(
                self.root / "voice", "Hi!", emphasis=None, pause_after=None, duration_percent=125
            )
        with self.assertRaisesRegex(ValueError, "durationPercent"):
            read.resolve(self.script, self.root)

    def test_stock_pitch_follows_delivery_only_when_requested(self):
        base = dict(line="Hi!", emphasis=None, pause_after=None)
        with mock.patch.object(read.delivery, "generate") as generate, mock.patch.object(
            read.subprocess, "run"
        ) as run:
            self.assertEqual(read.stock_voice(self.root, base), self.root / "voice")
            run.assert_not_called()
            base["pitch"] = [dict(shape="turn", word="Hi", vowel=1, semitones=0.8)]
            edited = read.stock_voice(self.root, base)
            generate.assert_called_with(self.root / "voice", "Hi!", emphasis=None, pause_after=None)
            run.assert_called_once_with(
                [
                    read.sys.executable,
                    "-B",
                    str(read.HERE / "phrasing.py"),
                    str(self.root / "voice"),
                    str(edited),
                    "--turn",
                    "1.1=0.8",
                ],
                check=True,
            )

    def test_recording_requires_exact_transcript_and_audio(self):
        with self.assertRaisesRegex(ValueError, "Omit emphasis"):
            read.resolve(self.script, self.root)
        self.script.write_text('use "presenter.rg"\nconst Shot = Reading(Presenter.Mira(), "Hello!")')
        data = dict(line="Hello!", sha256=sha256(b"test").hexdigest())
        meta = self.root / "speech.json"
        meta.write_text(json.dumps(data))
        wav = self.root / "speech.wav"
        wav.write_bytes(b"test")
        # This preliminary check binds text and bytes. Build validates the WAV and alignment.
        self.assertEqual(read.resolve(self.script, self.root)[1]["line"], data["line"])
        wav.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "do not match"):
            read.resolve(self.script, self.root)
        meta.write_text(json.dumps({**data, "line": "Hello?"}))
        with self.assertRaisesRegex(ValueError, "differs"):
            read.resolve(self.script, self.root)

    def test_portrait_preset_keeps_studio_gaze_and_reports_without_synthesis(self):
        from contextlib import redirect_stdout
        from io import StringIO

        studio = read.portrait_options({"camera": "studio"})
        for opt in ["--sockets", "--native-hair", "--native-window", "--incisor-contours"]:
            self.assertIn(opt, studio)
        self.assertNotIn("--refocus", studio)
        with mock.patch.object(read.sys, "argv", ["read.py", str(self.script), "--portrait", "--check"]):
            with mock.patch.object(read.delivery, "generate", side_effect=AssertionError):
                with redirect_stdout(StringIO()) as output:
                    read.main()
        plan = json.loads(output.getvalue())
        self.assertEqual(plan["camera"], "phone")
        self.assertEqual(plan["portrait"], [*studio, "--refocus"])

    def test_both_build_paths_keep_direction_and_no_implicit_portrait(self):
        class StopAfterBuild(Exception):
            pass

        _, take = read.resolve(self.script)
        for portrait in (False, True):
            for lighting in ({}, {"native_fill": True}, {"native_shade": True}, {"native_room": True}):
                with self.subTest(portrait=portrait, **lighting), mock.patch.object(
                    read, "resolve", return_value=(b"", take)
                ):
                    with mock.patch.object(read.subprocess, "run", side_effect=StopAfterBuild) as call:
                        with self.assertRaises(StopAfterBuild):
                            read.render(
                                self.script, self.root / "out", supplied=self.root, portrait=portrait, **lighting
                            )
                    (command,) = call.call_args.args
                    self.assertEqual(command.count("--native-fill"), int("native_fill" in lighting))
                    self.assertEqual(command.count("--native-shade"), int("native_shade" in lighting))
                    self.assertEqual(command.count("--native-room"), int("native_room" in lighting))
                    for option in read.portrait_options(take):
                        self.assertEqual(command.count(option), int(portrait))
                    self.assertIn("--handheld", command)
                    self.assertEqual(command[command.index("--attitude") + 1], take["attitude"])
                    self.assertFalse((self.root / "out").exists())

    def test_lip_leads_reach_check_and_build(self):
        from contextlib import redirect_stdout, redirect_stderr
        from io import StringIO

        opts = ["read.py", str(self.script), "--check", "--lip-timing"]
        with mock.patch.object(read.sys, "argv", opts + ["18", "-8"]), redirect_stdout(StringIO()) as log:
            read.main()
        self.assertEqual(json.loads(log.getvalue())["lipTimingMs"], {"round": 18, "wide": -8})
        with mock.patch.object(read.sys, "argv", opts + ["nan", "0"]), redirect_stderr(StringIO()):
            with self.assertRaises(SystemExit):
                read.main()
        _, take = read.resolve(self.script)
        with mock.patch.object(read, "resolve", return_value=(b"", take)):
            with mock.patch.object(read.subprocess, "run", side_effect=RuntimeError("built")) as build:
                with self.assertRaisesRegex(RuntimeError, "built"):
                    read.render(self.script, self.root / "out", supplied=self.root, lip_timing=read.LipTiming(18, -8))
        self.assertEqual(build.call_args.args[0][-3:], ["--lip-timing", "18", "-8"])

    def test_failure_does_not_publish_half_a_project(self):
        dest = self.root / "new"
        with mock.patch.object(read.delivery, "generate", side_effect=ValueError("too long")):
            with self.assertRaisesRegex(ValueError, "too long"):
                read.render(self.script, dest)
        self.assertEqual(list(self.root.iterdir()), [self.script])


if __name__ == "__main__":
    unittest.main()
