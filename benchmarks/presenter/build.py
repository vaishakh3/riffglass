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

from affect import split_smile
from brows import brows
from cast import CAMERAS, CAST, INES
from complexion import face
from costume import costume
from cues import ATTITUDES, cues, metrics, thought_glance
from direct import direct
from eyes import eyes
from hair import hair
from wave_hair import hair as waves
from jacket import jacket
from head import SOURCE, neutral, expressions
from meshfile import glb
from oral import oral
from native_shade import native_shade
from inhale import add_inhale
from write_guides import write_guides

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
    independent_cheeks=False,
    jaw_inertia=False,
    handheld=False,
    refocus=False,
    fixation=False,
):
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
        glance = thought_glance(timing) if delivery == "candid" else None
        tracks = cues(
            timing,
            pcm=pcm,
            conversational=delivery != "measured",
            glance=glance,
            independent_cheeks=independent_cheeks,
            jaw_inertia=jaw_inertia,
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
        performance = metrics(timing, tracks)
        if attitude != "presenting":
            performance["attitude"] = attitude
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
        if refine:
            performance["refine"] = True
        if portrait_map:
            performance["portraitMap"] = True
        head = neutral(actor=actor, refine=refine)
        proportions = proportions or mandible
        if structure or proportions:
            from structure import sculpt

            head = sculpt(head, SOURCE, performer)
            performance["structure"] = True
        if proportions:
            from proportions import fit_neck, sculpt as balance

            head = balance(head, SOURCE, performer)
            performance["proportions"] = True
        if mandible:
            from mandible import neck, sculpt as soften_jaw

            head = soften_jaw(head, SOURCE, performer)
            performance["mandible"] = True
        if nasal_shape or alar_roll:
            from nasal_shape import sculpt as shape_nose

            head = shape_nose(head, SOURCE, performer)
            performance["nasalShape"] = True
        if incisor_contours:
            performance["incisorContours"] = True
        poses = expressions(head)
        if smile_shape:
            from smile_shape import sculpt as shape_smile

            poses = shape_smile(head, poses, SOURCE, performer)
            performance["smileShape"] = True
        if sockets:
            from sockets import fit as fit_sockets

            head, poses = fit_sockets(head, poses, SOURCE, performer)
            performance["sockets"] = True
        if chin_shape:
            from chin_shape import fit as fit_chin

            head, poses = fit_chin(head, poses, SOURCE, performer)
            performance["chinShape"] = True
        lift = "smile"
        if independent_cheeks:
            performance["independentCheeks"] = True
            poses = split_smile(head, poses, SOURCE)
            lift = "cheek"
        if alar_roll:
            from alar_roll import fit as round_rims

            head, poses = round_rims(head, poses, SOURCE, performer)
            performance["alarRoll"] = True
        if actor == INES:
            clothes = jacket(head, SOURCE["neck"], actor.skin)
        else:
            clothes = costume(head, SOURCE["neck"], actor.skin, mulberry=True)
        kits = dict(
            face=face(
                head, poses, actor=actor, tissue=refine, portrait_map=portrait_map, alar_roll=alar_roll
            ),
            eyes=eyes(
                head, poses["blink"], poses[lift], actor=actor, camera=lens.eye, lift=lift, sockets=sockets
            ),
            oral=oral(head, poses, incisor_contours=incisor_contours),
            hair=waves(head) if actor == INES else hair(head),
            brows=brows(head, poses["brow"], actor=actor),
            outfit=add_inhale(clothes),
        )
        if proportions:
            for key in ("face", "outfit"):
                if mandible:
                    kits[key] = [neck(part) for part in kits[key]]
                kits[key] = fit_neck(kits[key], performer)
        if native_mouth or native_eyes:
            kits = native_shade(head, kits, mouth=native_mouth, eyes=native_eyes)
            performance["nativeShade"] = {"mouth": native_mouth, "eyes": native_eyes}
        if probe:
            from contact import check_contacts
            from eye_check import check_eyes

            performance.update(check_contacts(head, poses, tracks, kits, camera=viewpoint))
            screen = direction["screen"] if direction else None
            performance.update(
                check_eyes(head, poses, tracks, kits, camera=viewpoint, glance=glance, screen=screen)
            )
        files = {}
        if native_window:
            performance["nativeWindow"] = True
        for key, parts in kits.items():
            if native_hair and key == "hair":
                from native_hair import native_hair as style

                # Publish the lightweight surface only. The strand groom uses
                # the original topology in kits, including its guide indices.
                parts = style(parts, kits["face"][0], bob=actor == INES)
                performance["nativeHair"] = True
            model = glb(parts)
            (out / (key + ".glb")).write_bytes(model)
            files[key] = dict(
                triangles=sum(len(p["triangles"]) for p in parts),
                bytes=len(model),
                sha256=sha256(model).hexdigest(),
            )
        write_guides(out / "guides.npz", kits["hair"])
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
        record("performance.json", dict(models=files, **performance))
        studio = (HERE / "studio.rg").read_text(encoding="utf-8")
        if native_window:
            from native_window import stage

            studio = stage(studio, performer)
        if handheld:
            studio = phone.stage(studio, movement)
        studio = studio.replace("// CAMERA", lens.source())
        scene = studio.replace("// VOICE", declaration.replace("input source:", "input voice:"))
        (out / "main.rg").write_bytes((direct(tracks, inhale=True) + scene).encode())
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
    args = parser.parse_args()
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
        independent_cheeks=args.independent_cheeks,
        jaw_inertia=args.jaw_inertia,
        handheld=args.handheld,
        refocus=args.refocus,
        fixation=args.fixation,
    )
