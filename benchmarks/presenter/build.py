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

from brows import brows
from complexion import face, SKIN
from costume import costume
from cues import cues, metrics
from direct import direct
from eyes import eyes
from hair import hair
from head import SOURCE, neutral, expressions
from meshfile import glb
from oral import oral
from write_guides import write_guides

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent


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
        if len(samples.readframes(240000)) != 480000:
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


def construct(destination, speech=None, *, probe=False):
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
            subprocess.run([sys.executable, str(HERE / "speech.py"), str(speech)], check=True)
        timing = json.loads((speech / "speech.json").read_text("utf-8"))
        wav = out / "speech.wav"
        shutil.copyfile(speech / "speech.wav", wav)
        validate_speech(wav, timing)
        tracks = cues(timing)
        performance = metrics(timing, tracks)
        head = neutral()
        poses = expressions(head)
        kits = dict(
            face=face(head, poses),
            eyes=eyes(head, poses["blink"], poses["smile"]),
            oral=oral(head, poses),
            hair=hair(head),
            brows=brows(head, poses["brow"]),
            outfit=costume(head, SOURCE["neck"], SKIN),
        )
        if probe:
            from contact import check_contacts
            from eye_check import check_eyes

            performance.update(check_contacts(head, poses, tracks, kits))
            performance.update(check_eyes(head, poses, tracks, kits))
        files = {}
        for key, parts in kits.items():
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

        record("riffglass.json", dict(name="Mira", format=1, entry="main.rg"))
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
        scene = studio.replace("// VOICE", declaration.replace("input source:", "input voice:"))
        (out / "main.rg").write_bytes((direct(tracks) + scene).encode())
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
    parser.add_argument("--speech", type=Path, help="existing matching speech.wav and speech.json")
    parser.add_argument(
        "--probe", action="store_true", help="test projected teeth and eyelids over the full performance"
    )
    args = parser.parse_args()
    construct(args.destination, args.speech, probe=args.probe)
