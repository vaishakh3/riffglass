"""Build an editable Riffglass portrait project in a fresh directory."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import wave

import expression_adapter as facial
from cast import CAMERAS, CAST, eye_lifts
from cues import ATTITUDES, LipTiming, cues, metrics, thought_glance
from direct import direct
from rig import template, assemble, publish

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]


def command(directory, *args):
    cli = REPO / "bin" / "riffglass.mjs"
    return subprocess.check_output(["node", str(cli), *args], cwd=directory, text=True).strip()


def validate_speech(wav, timing):
    with wave.open(str(wav), "rb") as samples:
        if (
            samples.getnchannels(),
            samples.getsampwidth(),
            samples.getframerate(),
            samples.getnframes(),
        ) != (1, 2, 48000, 240000):
            raise ValueError("Use a 5 s mono PCM16 WAV at 48 kHz.")
        pcm = samples.readframes(240000)
        if len(pcm) != 480000:
            raise ValueError("Incomplete speech samples")
    if (timing.get("sampleRate"), timing.get("samples")) != (48000, 240000):
        raise ValueError("Use a matching alignment at 48 kHz")
    if sha256(wav.read_bytes()).hexdigest() != timing.get("sha256"):
        raise ValueError("speech.wav and speech.json have different checksums")
    words = timing.get("words", [])
    for interval in timing.get("phones", []):
        word = interval.get("word")
        if word is not None and (type(word) is not int or not 0 <= word < len(words)):
            raise ValueError("Invalid word reference in alignment")
    return pcm


def construct(
    destination,
    speech=None,
    *,
    probe=False,
    performer="mira",
    camera="studio",
    delivery="measured",
    attitude="presenting",
    refine=False,
    structure=False,
    proportions=False,
    mandible=False,
    nasal_shape=False,
    alar_roll=False,
    smile_shape=False,
    sockets=False,
    chin_shape=False,
    incisor_contours=False,
    portrait_map=False,
    native_mouth=False,
    native_eyes=False,
    native_hair=False,
    native_window=False,
    native_fill=False,
    native_shade=False,
    native_room=False,
    independent_cheeks=False,
    jaw_inertia=False,
    lip_timing=None,
    short_vowels=False,
    handheld=False,
    refocus=False,
    fixation=False,
    identity=None,
    identity_id=None,
    labiodental=False,
    tongue_lift=False,
    expressions=None,
    expression_map=None,
):
    if (expressions is None) != (expression_map is None):
        raise ValueError("Supply --expressions and --expression-map together")
    if expressions is not None:
        independent_cheeks = probe = True
    if (identity is None) != (identity_id is None) or (
        identity is not None and (performer != "mira" or not independent_cheeks)
    ):
        raise ValueError("A portrait needs a cache and matching ID on the independent-cheek Mira rig")
    if tongue_lift:
        if identity is None:
            raise ValueError("Tongue lift requires a fitted portrait cache")
        probe = True
    if labiodental:
        if identity is None:
            raise ValueError("The labiodental probe requires a fitted portrait cache")
        probe = True
    if attitude not in ATTITUDES:
        raise ValueError("Unknown attitude")
    if delivery not in ("measured", "casual", "candid"):
        raise ValueError("Use measured, casual or candid delivery")
    if performer not in CAST or camera not in CAMERAS:
        raise ValueError("Choose a named performer and camera from cast.py")
    actor, lens = CAST[performer], CAMERAS[camera]
    if handheld and camera != "phone":
        raise ValueError("Handheld framing requires --camera phone")
    if fixation:
        refocus = True
    if refocus and camera != "phone":
        raise ValueError("Refocus requires --camera phone")
    destination = destination.absolute()
    if destination.exists() or destination.is_symlink():
        raise FileExistsError(f"Use a new destination: {destination}")
    if speech is not None:
        speech = speech.resolve()
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".portrait-", dir=destination.parent) as work:
        scratch = Path(work)
        out = scratch / "project"
        out.mkdir()
        if speech is None:
            speech = scratch / "synthesis"
            command_line = [sys.executable, str(HERE / "speech.py"), str(speech)]
            if actor.line:
                command_line.extend(["--line", actor.line])
            subprocess.run(command_line, check=True)
        timing = json.loads((speech / "speech.json").read_text("utf-8"))
        wav = out / "speech.wav"
        shutil.copyfile(speech / "speech.wav", wav)
        pcm = validate_speech(wav, timing)
        fingerprint = None
        if identity is not None and expressions is not None:
            from portrait.asset import manifest as portrait_manifest

            fingerprint = portrait_manifest(identity, identity_id)["sha256"]
        motion = facial.prepare(
            expressions, expression_map, facial.target(performer, fingerprint), audio=timing["sha256"]
        )
        glance = thought_glance(timing) if delivery == "candid" else None
        tracks = cues(
            timing,
            pcm=pcm,
            conversational=delivery != "measured",
            glance=glance,
            independent_cheeks=independent_cheeks,
            jaw_inertia=jaw_inertia,
            lip_timing=lip_timing,
            short_vowels=short_vowels,
            attitude=attitude,
        )
        viewpoint = lens.eye
        direction = None
        if refocus:
            from refocus import plan

            direction = plan(timing, tracks, actor.seed)
        plan_motion = None
        if fixation:
            from fixation import prepare

            tracks, plan_motion = prepare(timing, tracks)
        if handheld or refocus:
            import handheld as phone

            movement = phone.path(tracks, actor.seed) if handheld else None
            tracks = phone.follow(tracks, movement, refocus=direction, fixation=plan_motion)
            if handheld:
                viewpoint = phone.lenses(movement)
        if motion:
            source, options, map_sha = motion
            tracks, receipt = facial.adapt_track(source, timing, tracks, **options)
            receipt["mapSha256"] = map_sha
        performance = metrics(timing, tracks)
        if attitude != "presenting":
            performance["attitude"] = attitude
        if short_vowels:
            performance["shortVowels"] = True
        if lip_timing is not None:
            performance["lipTimingMs"] = dict(round=lip_timing.round_ms, wide=lip_timing.wide_ms)
        if jaw_inertia:
            performance["jawInertia"] = True
        if handheld:
            performance["handheld"] = dict(seed=actor.seed, views=len(movement))
        if refocus:
            performance["refocus"] = direction
        if fixation:
            performance["fixation"] = plan_motion
        if delivery == "candid":
            performance["glance"] = glance
        performance.update(performer=performer, camera=camera, delivery=delivery)
        if identity is not None:
            from portrait.asset import instantiate, probes

            files = instantiate(identity, identity_id, camera, out, performance)
            portrait_map = performance.get("portraitMap", False)
            if probe:
                head, poses, kits = probes(out)
        else:
            head, poses = template(
                performer,
                performance,
                refine=refine,
                structure=structure,
                proportions=proportions,
                mandible=mandible,
                nasal_shape=nasal_shape,
                alar_roll=alar_roll,
                smile_shape=smile_shape,
                sockets=sockets,
                chin_shape=chin_shape,
                incisor_contours=incisor_contours,
                portrait_map=portrait_map,
                independent_cheeks=independent_cheeks,
            )
            if native_mouth or native_eyes:
                performance["nativeShade"] = {"mouth": native_mouth, "eyes": native_eyes}
            kits = assemble(head, poses, performer, camera, performance)
        lip = blade = None
        if labiodental or tongue_lift:
            from cues import FPS, sample

            weights = {k: [sample(keys, i / FPS) for i in range(5 * FPS)] for k, keys in tracks.items()}
            centre = (head[521] + head[524]) / 20
        if tongue_lift:
            import tongue

            blade = tongue.plan(timing, weights["open"], weights["seal"], centre)
            if blade is not None:
                performance["tongueLift"] = blade
        if labiodental:
            from labiodental import calibrate, plan

            lip = plan(timing, tracks["seal"], centre)
            if lip is not None:
                lip = calibrate(lip, kits, weights, curves=tracks)
                performance["labiodental"] = lip
        if probe:
            from contact import check_contacts
            from eye_check import check_eyes

            performance.update(
                check_contacts(head, poses, tracks, kits, camera=viewpoint, roll=lip, blade=blade)
            )
            screen = direction["screen"] if direction else None
            performance.update(
                check_eyes(
                    head, poses, tracks, kits, camera=viewpoint, glance=glance, screen=screen,
                    pivots=eye_lifts(performance.get("identity", {})),
                )
            )
        if native_room:
            native_window = True
        if native_shade:
            native_fill = True
            performance["nativeFillShade"] = True
        if native_fill:
            native_window = True
            performance["nativeFill"] = True
        if native_window:
            performance["nativeWindow"] = True
        if identity is None:
            files = publish(out, kits, performer, performance, native_hair=native_hair)
        toolchain = json.loads((REPO / "package.json").read_text())["version"]

        def record(name, obj):
            (out / name).write_bytes((json.dumps(obj, indent=2, allow_nan=False) + "\n").encode())

        manifest = dict(name="Mira", format=1, entry="main.rg")
        if portrait_map:
            manifest["textureProfile"] = "32MiB"
        record("riffglass.json", manifest)
        record("riffglass.lock.json", dict(format=1, toolchain=toolchain, dependencies=[]))
        (out / "main.rg").touch()
        declaration = command(out, "ingest", "speech.wav")
        if not re.fullmatch(
            r'input source: Media = mediaFile\("media/objects/[a-f0-9]{64}\.rgmedia"\)', declaration
        ):
            raise ValueError("Unexpected media declaration: " + declaration)
        performance["audio"] = timing["sha256"]
        wav.unlink()
        record("speech.json", timing)
        # Bind the word alignment and ingested PCM object to the rig
        # that was animated from them, even for a take without word-edit metadata.
        performance["alignmentSha256"] = sha256((out / "speech.json").read_bytes()).hexdigest()
        performance["mediaSha256"] = re.search(r"[0-9a-f]{64}", declaration)[0]
        studio = (HERE / "studio.rg").read_text(encoding="utf-8")
        if native_window:
            from native_window import stage

            studio = stage(studio, performer, fill=native_fill)
        if native_room:
            import native_seat

            studio, performance["nativeRoom"] = native_seat.install(studio, out)
        if handheld:
            studio = phone.stage(studio, movement)
        studio = studio.replace("// CAMERA", lens.source())
        scene = studio.replace("// VOICE", declaration.replace("input source:", "input voice:"))
        program = direct(tracks, inhale=True, lip=lip, blade=blade, native_shade=native_shade) + scene
        if motion:
            program = facial.bind(program, receipt, performance, files)
        record("performance.json", dict(models=files, **performance))
        (out / "main.rg").write_bytes(program.encode())
        print(command(out, "check", "Mira"))
        print("Total triangles", sum(m["triangles"] for m in files.values()))
        # A concurrent build that filled this name must never be replaced.
        if destination.exists() or destination.is_symlink():
            raise FileExistsError(destination)
        out.rename(destination)
    print(destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument(
        "--performer", choices=tuple(CAST), default="mira", help="appearance and default line"
    )
    parser.add_argument(
        "--camera", choices=tuple(CAMERAS), default="studio", help="framing and fixation point"
    )
    parser.add_argument(
        "--delivery",
        choices=("measured", "casual", "candid"),
        default="measured",
        help="phrase and emphasis gestures",
    )
    parser.add_argument(
        "--attitude", choices=ATTITUDES, default="presenting", help="direct the expression and release"
    )
    parser.add_argument("--speech", type=Path, help="existing matching speech.wav and speech.json")
    parser.add_argument(
        "--probe", action="store_true", help="test projected teeth and eyelids over the full performance"
    )
    parser.add_argument(
        "--refine",
        action="store_true",
        help="shape the nose and grade the lips by distance from the mouth lining",
    )
    parser.add_argument(
        "--structure", action="store_true", help="sculpt each presenter’s jaw, cheeks, nose and upper neck"
    )
    parser.add_argument(
        "--proportions",
        action="store_true",
        help="reshape the cheeks, jaw and chin and refit the neck and collar (implies --structure)",
    )
    parser.add_argument(
        "--mandible",
        action="store_true",
        help="round the lower cheeks and jaw and blend the upper neck (implies --proportions)",
    )
    parser.add_argument(
        "--nasal-shape",
        action="store_true",
        help="shape the nasal tip, nostril rims and upper lip transition for each performer",
    )
    parser.add_argument(
        "--alar-roll",
        action="store_true",
        help="round the nostril margins and shape the philtrum (implies --nasal-shape)",
    )
    parser.add_argument(
        "--smile-shape",
        action="store_true",
        help="turn the mouth corners inward and lift the cheek pads with the smile",
    )
    parser.add_argument(
        "--sockets",
        action="store_true",
        help="fit the eye spacing, tilt and depth and rebuild the globes and lash roots",
    )
    parser.add_argument(
        "--chin-shape",
        action="store_true",
        help="taper the chin and move the pads with lip rounding and closure",
    )
    parser.add_argument(
        "--incisor-contours",
        action="store_true",
        help="soften the grooves between the four upper incisors",
    )
    parser.add_argument(
        "--portrait-map", action="store_true", help="use 1024 px pigment, roughness and normal maps"
    )
    parser.add_argument(
        "--native-mouth", action="store_true", help="bake a soft cavity shadow into oral materials"
    )
    parser.add_argument(
        "--native-eyes", action="store_true", help="bake a soft resting lid shadow on both globes"
    )
    parser.add_argument(
        "--independent-cheeks",
        action="store_true",
        help="keep cheek and lid expression independent of lip closures and rounding",
    )
    parser.add_argument(
        "--jaw-inertia", action="store_true", help="damp quick changes in jaw opening between lip contacts"
    )
    parser.add_argument(
        "--handheld", action="store_true", help="move the phone with the recording arm and follow its lens"
    )
    parser.add_argument(
        "--fixation",
        action="store_true",
        help="add coupled corrections during phone holds and tailor blink recovery (implies --refocus)",
    )
    parser.add_argument(
        "--refocus",
        action="store_true",
        help="look up from the phone display before speaking and shift fixation during long holds",
    )
    parser.add_argument(
        "--native-hair", action="store_true", help="fit the browser hair ribbons to the strand groom"
    )
    parser.add_argument(
        "--native-window", action="store_true", help="use three native panels to approximate window light"
    )
    parser.add_argument(
        "--native-fill", action="store_true", help="broaden the window and reflector (implies --native-window)"
    )
    parser.add_argument(
        "--native-shade", action="store_true", help="shade eyes and dental arches (implies --native-fill)"
    )
    parser.add_argument(
        "--native-room", action="store_true", help="add the apartment set to the native preview"
    )
    parser.add_argument("--identity", type=Path, help="reusable portrait cache from reconstruct.py")
    parser.add_argument("--identity-id", help="expected identity ID")
    parser.add_argument(
        "--lip-timing", type=float, nargs=2, metavar=("ROUND_MS", "WIDE_MS"),
        help="adjust the lead of rounding and spreading by −30 to +30 ms each",
    )
    parser.add_argument(
        "--tongue-lift", action="store_true", help="lift the tongue on aligned L/T/D/N (implies --probe)"
    )
    parser.add_argument(
        "--labiodental", action="store_true", help="roll the fitted lower lip inward on F/V (implies --probe)"
    )
    parser.add_argument(
        "--short-vowels", action="store_true", help="preserve two-frame vowels between bilabial closures"
    )
    facial.arguments(parser)
    args = parser.parse_args()
    try:
        offsets = LipTiming(*args.lip_timing) if args.lip_timing else None
    except ValueError as exc:
        parser.error(str(exc))
    construct(
        args.destination,
        args.speech,
        probe=args.probe,
        performer=args.performer,
        camera=args.camera,
        delivery=args.delivery,
        attitude=args.attitude,
        refine=args.refine,
        structure=args.structure,
        proportions=args.proportions,
        mandible=args.mandible,
        nasal_shape=args.nasal_shape,
        alar_roll=args.alar_roll,
        smile_shape=args.smile_shape,
        sockets=args.sockets,
        chin_shape=args.chin_shape,
        incisor_contours=args.incisor_contours,
        portrait_map=args.portrait_map,
        native_mouth=args.native_mouth,
        native_eyes=args.native_eyes,
        native_hair=args.native_hair,
        native_window=args.native_window,
        native_fill=args.native_fill,
        native_shade=args.native_shade,
        native_room=args.native_room,
        independent_cheeks=args.independent_cheeks,
        jaw_inertia=args.jaw_inertia,
        lip_timing=offsets,
        short_vowels=args.short_vowels,
        handheld=args.handheld,
        refocus=args.refocus,
        fixation=args.fixation,
        identity=args.identity,
        identity_id=args.identity_id,
        labiodental=args.labiodental,
        tongue_lift=args.tongue_lift,
        expressions=args.expressions,
        expression_map=args.expression_map,
    )
