"""Compile a small Riffglass reading into a complete, editable five-second take."""

import argparse
import hashlib
import json
from pathlib import Path
import stat
import subprocess
import sys
import tempfile

import delivery
import expression_adapter as facial
from cues import LipTiming
from speech import _words

HERE = Path(__file__).resolve().parent


def bounded(path, limit):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
        raise ValueError(f"Expected a regular file of up to {limit} bytes at {path}")
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) != info.st_size:
        raise ValueError(f"File size changed while reading {path}")
    return data


def pitch_args(take):
    """Resolve written selectors before synthesis. Phone and pulse checks need the actual take."""
    words = _words(take["line"])
    seen, args = set(), []
    for target in take["pitch"]:
        word = delivery._select(words, target["word"]) + 1
        vowel = target["vowel"]
        if (word, vowel) in seen:
            raise ValueError(f"Choose word {word}, vowel {vowel} only once")
        seen.add((word, vowel))
        flag = {"accent": "--pitch", "turn": "--turn"}[target["shape"]]
        args.extend([flag, f"{word}.{vowel}={target['semitones']}"])
    return args


def resolve(script, supplied=None):
    if script.suffix != ".rg":
        raise ValueError("Expected a .rg reading")
    source = bounded(script, 8192)
    result = subprocess.run(
        ["node", str(HERE / "reading.mjs")], input=source, capture_output=True, timeout=30
    )
    if result.returncode:
        raise ValueError(result.stderr.decode("utf-8", errors="replace").strip())
    take = json.loads(result.stdout)
    if supplied is None:
        delivery._plan(take["line"], take["emphasis"], take["pause_after"])
        if take.get("pitch"):
            pitch_args(take)
    else:
        if "duration_percent" in take:
            raise ValueError("Omit durationPercent when supplying aligned speech")
        if take["emphasis"] is not None or take["pause_after"] is not None or take.get("pitch"):
            raise ValueError("Omit emphasis, pause and pitch controls when supplying speech")
        metadata = json.loads(bounded(supplied / "speech.json", 524288))
        if not isinstance(metadata, dict) or metadata.get("line") != take["line"]:
            raise ValueError("Reading text differs from speech.json")
        audio = bounded(supplied / "speech.wav", 1048576)
        if hashlib.sha256(audio).hexdigest() != metadata.get("sha256"):
            raise ValueError("Speech files do not match")
    return source, take


def stock_voice(work, take):
    stock = work / "voice"
    controls = {name: take[name] for name in ("emphasis", "pause_after", "duration_percent") if name in take}
    delivery.generate(stock, take["line"], **controls)
    if not take.get("pitch"):
        return stock
    # Release NumPy before building the rig. Only pass resolved numeric positions.
    edited = work / "phrased"
    subprocess.run(
        [sys.executable, "-B", str(HERE / "phrasing.py"), str(stock), str(edited), *pitch_args(take)],
        check=True,
    )
    return edited


def fresh(path):
    if path.exists() or path.is_symlink():
        raise FileExistsError(f"Choose an unused destination at {path}")


def portrait_options(take):
    """One fitted rig for both the interactive player and the path tracer."""
    options = [
        "--nasal-shape",
        "--incisor-contours",
        "--smile-shape",
        "--chin-shape",
        "--sockets",
        "--native-hair",
        "--native-window",
    ]
    if take["camera"] == "phone":
        options.append("--refocus")
    return options


def binding(take, identity, portrait):
    if take["performer"] == "portrait":
        if portrait or identity is None:
            raise ValueError(
                "Use --identity DIR with Presenter.Portrait and omit the stock --portrait preset"
            )
        from portrait.asset import resources

        info, _, _ = resources(identity, take["identity"])
        return info["sha256"]
    if identity is not None:
        raise ValueError('Use Presenter.Portrait("id") with --identity')
    return None


def expression_inputs(take, fingerprint, supplied, expressions, expression_map):
    """Preflight private inputs without running synthesis or publishing their paths."""
    if expressions is None and expression_map is None:
        return None
    audio = hashlib.sha256(bounded(supplied / "speech.wav", 1048576)).hexdigest() if supplied else None
    rig = facial.target(take["performer"], fingerprint)
    track, options, map_sha = facial.prepare(expressions, expression_map, rig, audio=audio)
    return dict(
        rig=rig, sourceSha256=track.provenance["sourceSha256"], mapSha256=map_sha,
        audioSha256=track.audio_sha256, audioChecked=audio is not None,
        controls=sorted(options["calibration"]),
    )


def render(
    script, destination, *, supplied=None, player=True, portrait=False, identity=None,
    lip_timing=None, labiodental=False, short_vowels=False, tongue_lift=False,
    expressions=None, expression_map=None, native_fill=False, native_shade=False, native_room=False,
):
    if tongue_lift and identity is None:
        raise ValueError("Use --tongue-lift with --identity")
    if labiodental and identity is None:
        raise ValueError("Use --labiodental with --identity")
    source, take = resolve(script, supplied)
    fingerprint = binding(take, identity, portrait)
    motion = expression_inputs(take, fingerprint, supplied, expressions, expression_map)
    destination = destination.absolute()
    fresh(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".reading-", dir=destination.parent) as work:
        folder = Path(work) / "take"
        folder.mkdir()
        (folder / "line.rg").write_bytes(source)
        (folder / "presenter.rg").write_bytes((HERE / "lines" / "presenter.rg").read_bytes())
        project = folder / "project"
        speech = stock_voice(Path(work), take) if supplied is None else supplied

        # Run memory-heavy stages separately and release each before the next.
        build = [
            sys.executable,
            "-B",
            str(HERE / "build.py"),
            str(project),
            "--performer",
            "mira" if identity else take["performer"],
            "--camera",
            take["camera"],
            "--delivery",
            take["delivery"],
            "--attitude",
            take["attitude"],
            "--speech",
            str(speech),
            "--refine",
            "--mandible",
            "--independent-cheeks",
            "--jaw-inertia",
            "--native-mouth",
            "--native-eyes",
            "--probe",
        ]
        if identity is not None:
            build.extend(
                ["--identity", str(identity), "--identity-id", take["identity"], "--native-window"]
            )
            if take["camera"] == "phone":
                build.append("--fixation")
        elif portrait:
            build.extend(portrait_options(take))
        if native_room:
            build.append("--native-room")
        if native_shade:
            build.append("--native-shade")
        elif native_fill:
            build.append("--native-fill")
        if labiodental:
            build.append("--labiodental")
        if tongue_lift:
            build.append("--tongue-lift")
        if take["handheld"]:
            build.append("--handheld")
        if short_vowels:
            build.append("--short-vowels")
        if lip_timing is not None:
            build.extend(["--lip-timing", str(lip_timing.round_ms), str(lip_timing.wide_ms)])
        if motion:
            build.extend(["--expressions", str(expressions), "--expression-map", str(expression_map)])
        subprocess.run(build, check=True)
        if identity is not None:
            resolved = json.loads((project / "performance.json").read_bytes())["identity"]
            if resolved["sha256"] != fingerprint:
                raise ValueError("Portrait changed during build")
        if json.loads((project / "speech.json").read_bytes()).get("line") != take["line"]:
            raise ValueError("Transcript changed during build")
        caption = "on" if take["captions"] else "off"
        edit = subprocess.check_output(["node", str(HERE / "reading-editor.mjs"), str(folder), caption])
        report = json.loads(edit)
        if hashlib.sha256((project / "main.rg").read_bytes()).hexdigest() != report["sha256"]:
            raise ValueError("Editor and project sources differ")
        if motion:
            perf = json.loads((project / "performance.json").read_bytes())
            alignment = hashlib.sha256((project / "speech.json").read_bytes()).hexdigest()
            facial.verify((project / "main.rg").read_text("utf-8"), perf, alignment)
            for field in ("rig", "audioSha256", "sourceSha256", "mapSha256"):
                if perf.get("expressions", {}).get(field) != motion[field]:
                    raise ValueError("Expression inputs changed during build")
        if take["camera"] == "phone":
            subprocess.run(
                [sys.executable, "-B", str(HERE / "timing.py"), str(project), str(folder / "timing.json")],
                check=True,
            )
        else:
            # The camera-space timing audit is calibrated for phone framing.
            subprocess.run(
                ["node", str(HERE.parents[1] / "bin/riffglass.mjs"), "check", report["target"]],
                cwd=project,
                check=True,
            )
        if player:
            subprocess.run(
                [
                    "node",
                    "--expose-gc",
                    "--max-old-space-size=1768",
                    str(HERE / "web/pack.mjs"),
                    str(project),
                    str(folder / "web"),
                ],
                check=True,
            )
        fresh(destination)
        folder.rename(destination)
    return report


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("script", type=Path)
    cli.add_argument("destination", type=Path, nargs="?")
    cli.add_argument("--speech", type=Path, help="prepared narration with identical transcript")
    cli.add_argument("--identity", type=Path, help='baked folder for Presenter.Portrait("id")')
    cli.add_argument("--check", action="store_true", help="resolve only, without synthesis or rendering")
    cli.add_argument(
        "--native-fill", action="store_true", help="use a broad window and reflector in the native shot"
    )
    cli.add_argument(
        "--native-shade", action="store_true", help="shade eyes and dental arches (implies --native-fill)"
    )
    cli.add_argument(
        "--native-room", action="store_true", help="include the window seat, plants and sunlit wall"
    )
    cli.add_argument("--no-player", action="store_true", help="skip the browser player")
    cli.add_argument(
        "--portrait",
        action="store_true",
        help="fit the face and hair, use window light and refocus on the phone lens",
    )
    cli.add_argument(
        "--lip-timing", type=float, nargs=2, metavar=("ROUND_MS", "WIDE_MS"),
        help="adjust the lead of rounding and spreading by −30 to +30 ms each",
    )
    cli.add_argument("--tongue-lift", action="store_true", help="lift the tongue on aligned L/T/D/N")
    cli.add_argument("--labiodental", action="store_true", help="roll the fitted lower lip inward on F/V")
    cli.add_argument(
        "--short-vowels", action="store_true", help="preserve two-frame vowels between bilabial closures"
    )
    facial.arguments(cli)
    args = cli.parse_args()
    if args.tongue_lift and not args.identity:
        cli.error("Use --tongue-lift with --identity")
    if args.labiodental and not args.identity:
        cli.error("Use --labiodental with --identity")
    if args.check and (args.destination is not None or args.no_player):
        cli.error("Use --check without a destination or --no-player")
    if not args.check and args.destination is None:
        cli.error("Use --check or supply a new destination")
    try:
        offsets = LipTiming(*args.lip_timing) if args.lip_timing else None
        if args.check:
            _, take = resolve(args.script, args.speech)
            fingerprint = binding(take, args.identity, args.portrait)
            motion = expression_inputs(
                take, fingerprint, args.speech, args.expressions, args.expression_map
            )
            if motion:
                take["expressions"] = motion
            if fingerprint:
                take["identitySha256"] = fingerprint
            if args.native_room:
                take["nativeRoom"] = True
            if args.native_fill or args.native_shade:
                take["nativeFill"] = True
            if args.native_shade:
                take["nativeFillShade"] = True
            if args.short_vowels:
                take["shortVowels"] = True
            if args.labiodental:
                take["labiodental"] = True
            if args.tongue_lift:
                take["tongueLift"] = True
            if offsets is not None:
                take["lipTimingMs"] = dict(round=offsets.round_ms, wide=offsets.wide_ms)
            if args.portrait:
                take["portrait"] = portrait_options(take)
            print(json.dumps(take, indent=2, ensure_ascii=False))
        else:
            report = render(
                args.script,
                args.destination,
                supplied=args.speech,
                player=not args.no_player,
                portrait=args.portrait,
                identity=args.identity,
                lip_timing=offsets,
                short_vowels=args.short_vowels,
                native_fill=args.native_fill,
                native_shade=args.native_shade,
                native_room=args.native_room,
                labiodental=args.labiodental,
                tongue_lift=args.tongue_lift,
                expressions=args.expressions,
                expression_map=args.expression_map,
            )
            print(json.dumps(report, indent=2))
            print("Ready", args.destination)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        cli.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
