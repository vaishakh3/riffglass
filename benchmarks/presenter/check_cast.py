"""Exercise the full cast, camera and dialogue combinations using real SDK builds.

Run separately with python3 benchmarks/presenter/check_cast.py. Uses a temporary
project at a time. Each GLB digest is checked after construction and ingest.
"""

from contextlib import redirect_stdout
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from build import construct
from cast import CAMERAS, CAST, INES
from delivery import generate


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def examine(base, voice, actor, lens, delivery):
    with TemporaryDirectory(dir=base) as tmp:
        project = Path(tmp) / "take"
        with redirect_stdout(StringIO()):
            construct(project, voice, probe=True, performer=actor, camera=lens, delivery=delivery)
        program = (project / "main.rg").read_text("utf-8")
        data = json.loads((project / "performance.json").read_bytes())
        require(
            (data["performer"], data["camera"], data["delivery"]) == (actor, lens, delivery), "Wrong take"
        )
        require(
            CAMERAS[lens].source() in program and program.count("meshFile(") == 6, "Wrong camera or cast"
        )
        require(data["audio"] == digest(voice / "speech.wav"), "Wrong recording")
        require(data["frames"] == 120 and data["fps"] == 24, "Incorrect clock")
        models = {name: digest(project / (name + ".glb")) for name in data["models"]}
        require(
            len(models) == 6 and all(models[k] == v["sha256"] for k, v in data["models"].items()),
            "Asset changed",
        )
        seals = data["lipContact"]["fullSeals"]
        require(
            seals and all(not s["openingMm2"] and not s["teethMm2"] for s in seals), "Visible open seal"
        )
        gaze = max(data["eyeGeometry"][eye]["maxGazeErrorDegrees"] for eye in ("EyeL", "EyeR"))
        require(gaze <= 2 and len(data["fullBlinkFrames"]) == 2, "Missed fixation or blink")
        return dict(
            performer=actor,
            camera=lens,
            delivery=delivery,
            audio=data["audio"],
            program=digest(project / "main.rg"),
            models=models,
            guides=digest(project / "guides.npz"),
            fullSeals=len(seals),
            maxGazeErrorDegrees=gaze,
            blinks=data["fullBlinkFrames"],
        )


def check():
    rows = []
    with TemporaryDirectory() as work:
        base = Path(work)
        generate(base / "smile", emphasis="smile", pause_after="Mira=100")
        generate(base / "question", line=INES.line, emphasis="keep", pause_after="take=120")
        for actor in CAST:
            previous = None
            for lens in CAMERAS:
                first = examine(base, base / "smile", actor, lens, "casual")
                second = examine(base, base / "question", actor, lens, "casual")
                rows.extend((first, second))
                require(
                    first["models"] == second["models"] and first["guides"] == second["guides"],
                    "A new line changed an asset",
                )
                require(
                    first["audio"] != second["audio"] and first["program"] != second["program"],
                    "The line did not change",
                )
                if previous:
                    changed = {k for k, v in first["models"].items() if previous["models"][k] != v}
                    require(
                        changed == {"eyes"} and first["guides"] == previous["guides"],
                        "Camera must refit only the eyes",
                    )
                    require(
                        first["audio"] == previous["audio"] and first["program"] != previous["program"],
                        "Camera unexpectedly changed the audio or stayed fixed",
                    )
                previous = first
            alternate = examine(base, base / "question", actor, "phone", "measured")
            casual = next(
                r
                for r in rows
                if r["performer"] == actor and r["camera"] == "phone" and r["audio"] == alternate["audio"]
            )
            require(
                alternate["program"] != casual["program"]
                and alternate["models"] == casual["models"]
                and alternate["guides"] == casual["guides"],
                "Gesture change affected the character",
            )
            rows.append(alternate)
    require(
        len({r["program"] for r in rows}) == len(rows) // len(CAST),
        "The same direction should work for either performer",
    )
    for lens in CAMERAS:
        for voice in {r["audio"] for r in rows}:
            pair = [
                r for r in rows if r["audio"] == voice and r["camera"] == lens and r["delivery"] == "casual"
            ]
            require(len(pair) == 2 and pair[0]["program"] == pair[1]["program"], "Non-portable direction")
            require(
                pair[0]["models"]["face"] != pair[1]["models"]["face"]
                and pair[0]["guides"] != pair[1]["guides"],
                "The cast did not change",
            )
    return rows


if __name__ == "__main__":
    print(json.dumps(check(), indent=2))
