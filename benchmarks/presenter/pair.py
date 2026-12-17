"""Bake one portrait, compile two readings and check their geometry and playback.

The examples and caches are local. Use a private output directory. No server,
camera access, generative video service or network downloads are involved.
"""

import argparse
import errno
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

import read
from cycles.render_log import digest
from portrait import asset, source

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CYCLES = HERE / "cycles"
WEB = HERE / "web"
NODE = ("node", "--expose-gc", "--max-old-space-size=1768")
PYTHON = (sys.executable, "-B")
READ = ("--no-player", "--short-vowels", "--labiodental", "--tongue-lift")
FIT = ("--review", "--orbital-support", "--lower-crease")
POSES = ("neutral", "seal", "open", "blink", "brow", "smile", "wide", "round", "cheek")
MATERIALS = (
    "--dentine",
    "--lid-follow",
    "--parting",
    "--fabric",
    "--fine-locks",
    "--perfusion",
    "--lid-fit",
    "--soft-limbus",
    "--iris-light",
    "--weathering",
    "--skin-balance",
    "--lash-fan",
    "--skin-signal",
    "--neck-drape",
    "--settle-crown",
    "--specialize-skin",
)


def object_json(path, limit):
    value = source.decode(source.read_bytes(path, limit))
    if not isinstance(value, dict):
        raise ValueError(f"Expected a JSON object at {path}")
    return value


def receipt(output):
    """Bind downstream work to both the upstream recipe and its actual files."""
    return digest(output.parent / "receipt.json")


def inventory(root):
    files = {}
    for f in sorted(root.rglob("*")):
        if f.is_symlink() or not (f.is_dir() or f.is_file()):
            raise ValueError(f"Expected a local file or directory at {f}")
        if f.is_file():
            files[f.relative_to(root).as_posix()] = digest(f)
    return files


def folder(root):
    if root.is_symlink():
        raise ValueError(f"Expected a local directory at {root}")
    root.mkdir(mode=0o700, exist_ok=True)
    return root


def cached(root, stage, inputs, build):
    """Keep successful stages immutable. Interrupted staging is never a hit."""
    recipe = dict(format="riffglass.portrait-stage/1", stage=stage, inputs=inputs)
    key = asset.fingerprint(recipe)
    path = folder(root / stage) / key
    if path.is_symlink():
        raise ValueError(f"Unexpected cache link at {path}")
    if not path.exists():
        print(f"Building {stage} {key[:12]}", file=sys.stderr, flush=True)
        with TemporaryDirectory(dir=path.parent) as temp:
            out = Path(temp) / "output"
            build(out)
            if out.is_symlink() or not out.is_dir() or not (files := inventory(out)):
                raise ValueError(f"Incomplete {stage}")
            asset.record(Path(temp) / "receipt.json", dict(recipe=recipe, files=files))
            try:
                Path(temp).rename(path)
            except OSError as exc:
                # Another process may have published this same key during the
                # build. Apply exactly the same checks as for a normal hit.
                if exc.errno not in (errno.EEXIST, errno.ENOTEMPTY) or not path.is_dir():
                    raise
    else:
        print(f"Checking {stage} {key[:12]}", file=sys.stderr, flush=True)
    out = path / "output"
    record_path = path / "receipt.json"
    if path.is_symlink() or record_path.is_symlink():
        raise ValueError(f"Unexpected cache link at {path}")
    record = object_json(record_path, 1 << 20)
    if (
        out.is_symlink()
        or not out.is_dir()
        or not record.get("files")
        or record != dict(recipe=recipe, files=inventory(out))
    ):
        raise ValueError(f"Changed {stage} cache at {path}. Preserve edits and use a new output directory.")
    return out


def run(*args, output=None):
    if output is None:
        subprocess.run(args, check=True, stdout=sys.stderr)
    else:
        with output.open("xb") as file:
            subprocess.run(args, check=True, stdout=file)


def tools(files):
    return asset.fingerprint({p.relative_to(ROOT).as_posix(): digest(p) for p in sorted(set(files))})


def versions():
    # Separate the paths that influence baking, motion, SDK export and packaging.
    # External libraries and voice binaries belong to the fixed local environment.
    runtime = [p for p in HERE.glob("*.py") if not p.name.startswith(("test_", "check_"))]
    utilities = (
        "pair campaign sequence sequence_check assemble proof_pair validate_portrait filmcheck".split()
    )
    utilities.extend(("trace", "detect_portrait"))
    runtime = [p for p in runtime if p.stem not in utilities]
    motion = (
        "read speech delivery narration phrasing cues build timing handheld fixation native_seat".split()
    )
    baking = [p for p in runtime if p.stem not in motion]
    portraits = [*(HERE / "portrait").glob("*.py"), HERE / "source/portrait.json.gz"]
    sdk = tools([*ROOT.joinpath("src").rglob("*.mjs"), ROOT / "package.json", ROOT / "package-lock.json"])
    editor = [
        WEB / "words.mjs",
        *(WEB / "words" / f for f in ("model.mjs", "view.mjs", "page.html", "screen.css")),
    ]
    return dict(
        bake=tools([*baking, *portraits]),
        read=tools(
            [
                *runtime,
                *portraits,
                *editor,
                HERE / "lines/presenter.rg",
                HERE / "studio.rg",
                HERE / "reading.mjs",
                HERE / "reading-editor.mjs",
                ROOT / "bin/riffglass.mjs",
            ]
        ),
        sdk=sdk,
        sample=tools([CYCLES / "sample.mjs", CYCLES / "take.mjs"]),
        # Standalone delivery commands consume a player after packaging.
        # Changes to those tools must not force either actor to be rebuilt.
        player=tools(
            p
            for p in WEB.iterdir()
            if p.suffix in (".mjs", ".html", ".css")
            and ".test." not in p.name
            and p.name not in ("offline.mjs", "export.mjs")
        ),
    )


def detected(args):
    """Draft once per oriented portrait, model and detector. Downstream stages consume plain JSON."""
    from importlib.metadata import PackageNotFoundError, version
    import detect_portrait as detector

    settings = dict(identity=source.check_name(args.id), focal_pixels=args.focal_pixels, groom=args.groom)
    photo, model = args.detect, args.model
    photo_hash = sha256(source.read_bytes(photo, 32 << 20)).hexdigest()
    if sha256(source.read_bytes(model, detector.MODEL_BYTES)).hexdigest() != detector.MODEL:
        raise ValueError("Expected the pinned Face Landmarker float16 v1 model. See portrait/TRACE.md")
    try:
        sdk = version("mediapipe")
    except PackageNotFoundError as exc:
        raise ValueError("Install the optional MediaPipe dependencies in portrait/TRACE.md") from exc
    key = dict(
        photo=photo_hash,
        model=detector.MODEL,
        mediapipe=sdk,
        settings=settings,
        code=tools([HERE / "detect_portrait.py", HERE / "portrait/source.py"]),
    )

    def build(out):
        folder(out)
        try:
            ann = detector.write_trace(photo, model, out / "points.json", **settings)
        except RuntimeError as exc:
            raise ValueError(f"Portrait detection failed. {exc}") from exc
        if ann["image"]["sha256"] != photo_hash or ann["draft"]["version"] != sdk:
            raise ValueError("Portrait or detector changed during annotation")

    out = cached(args.output, "drafts", key, build)
    marks = out / "points.json"
    ann = object_json(marks, 131072)
    if (
        ann["identity"] != args.id
        or ann["image"]["sha256"] != photo_hash
        or ann["draft"]["modelSha256"] != detector.MODEL
        or ann["draft"]["version"] != sdk
        or ann["groom"] != args.groom
        or ann["focalPixels"] != args.focal_pixels
        or sha256(source.read_bytes(photo, 32 << 20)).hexdigest() != photo_hash
    ):
        raise ValueError("Stale automatically detected trace")
    print(f"Review {marks} with trace.py before production.", file=sys.stderr)
    print("\n".join(ann["draft"]["review"]), file=sys.stderr)
    return photo, marks


def wardrobe(args, draft):
    """Author the outfit without resampling pixels or modifying a detector receipt."""
    if not args.sweater and not args.crew:
        return draft
    photo, marks = draft
    original = source.read_bytes(marks, 131072)
    settings = {}
    if args.sweater:
        settings["sweater"] = args.sweater
    if args.crew:
        settings["crew"] = {"neckSpreadMm": 6}
    key = dict(draft=sha256(original).hexdigest(), settings=settings)

    def style(out):
        folder(out)
        asset.record(out / "points.json", {**source.decode(original), **settings})

    path = cached(args.output, "wardrobe", key, style) / "points.json"
    if object_json(path, 131072) != {**source.decode(original), **settings}:
        raise ValueError("Wardrobe changed unrelated portrait observations")
    return photo, path


def identity(args, revision, draft=None):
    if args.identity:
        path = args.identity
        meta = object_json(path / "identity.json", 262144)
        name = source.check_name(meta.get("id"))
    else:
        ref = HERE / "portrait/fixtures" / args.fixture
        photo, marks = draft or args.portrait or (ref / (args.fixture + ".png"), ref / "landmarks.json")
        data = source.read_bytes(marks, 131072)
        annotation = source.decode(data)
        if not isinstance(annotation, dict):
            raise ValueError("Expected a landmark JSON object")
        name = source.check_name(annotation.get("identity"))
        key = dict(
            photo=sha256(source.read_bytes(photo, 32 << 20)).hexdigest(),
            marks=sha256(data).hexdigest(),
            fit=list(FIT),
            code=revision["bake"],
        )

        def bake(out):
            run(*PYTHON, HERE / "reconstruct.py", photo.absolute(), marks.absolute(), out, *FIT)
            recorded = asset.manifest(out, name)["source"]
            if (recorded["sha256"], recorded["landmarksSha256"]) != (key["photo"], key["marks"]):
                raise ValueError("Portrait changed during reconstruction")

        path = cached(args.output, "identities", key, bake)
    info = asset.resources(path, name)[0]
    if args.views:
        fit = object_json(path / "fit.json", 1 << 20)
        if any(fit.get(k) != info.get(k) for k in ("sourceCamera", "controls")):
            raise ValueError("The source camera or controls differ from the baked identity")
    return path, info


def scripts(args, name):
    if args.scripts:
        return [source.read_bytes(p, 8192) for p in args.scripts]
    pair = ("reveal", "finish") if args.campaign else ("a", "b")
    return [
        (HERE / f"lines/mara-{line}.rg")
        .read_bytes()
        .replace(b'Portrait("mara")', f'Portrait("{name}")'.encode())
        for line in pair
    ]


def voice_key(voice):
    if voice is None:
        return "flite-slt"
    return {
        k: sha256(source.read_bytes(voice / k, limit)).hexdigest()
        for k, limit in [("speech.wav", 1048576), ("speech.json", 524288)]
    }


def reading(
    root, script, voice, model, info, revision, *, native_fill=False, native_shade=False, native_room=False
):
    flags = READ
    if native_room:
        flags = (*flags, "--native-room")
    if native_shade:
        flags = (*flags, "--native-shade")
    elif native_fill:
        flags = (*flags, "--native-fill")
    inputs = dict(
        code=revision["read"],
        sdk=revision["sdk"],
        script=digest(script),
        speech=voice_key(voice),
        identity=info["sha256"],
        flags=list(flags),
    )

    def compile_take(out):
        supplied = ("--speech", voice.absolute()) if voice else ()
        run(*PYTHON, HERE / "read.py", script, out, "--identity", model, *flags, *supplied)
        if voice_key(voice) != inputs["speech"] or digest(out / "line.rg") != inputs["script"]:
            raise ValueError("Inputs changed while compiling the reading")

    return cached(root, "readings", inputs, compile_take)


def capture(root, reading, width, revision):
    def export(out):
        out.mkdir()
        run(
            *NODE,
            CYCLES / "sample.mjs",
            ROOT,
            reading / "project",
            "Mira",
            str(width),
            str(width * 16 // 9),
            "1",
            output=out / "shot.bin",
        )

    inputs = dict(reading=receipt(reading), width=width, sdk=revision["sdk"], sample=revision["sample"])
    return cached(root, "captures", inputs, export) / "shot.bin"


def validate(root, path, takes, streams):
    with TemporaryDirectory(dir=root) as temp:
        report = Path(temp) / "pair.json"
        run(
            *PYTHON,
            HERE / "validate_portrait.py",
            "--lining",
            *(t / "project" for t in takes),
            "--identity",
            path,
            "--capture",
            streams[0],
            "--other-capture",
            streams[1],
            output=report,
        )
        return object_json(report, 1 << 20)


def render_version(blender):
    # look.py checks the exact recipe before accepting any previous image.
    # Put changes in a new subdirectory so an upgrade leaves old passes usable.
    scripts = [p for p in CYCLES.glob("*.py") if not p.name.startswith(("test_", "check_"))]
    scripts.extend(CYCLES / n for n in ("guided.mjs", "pfm.mjs", "recover.mjs"))
    scripts.extend([ROOT / "src/path-filter.mjs", HERE / "cast.py", HERE / "source/portrait.json.gz"])
    return dict(renderer=tools(scripts), binary=digest(Path(shutil.which(blender))))


def shoot(args, project, stream, model=None, *, yaw=0, light="front", poses=("neutral",)):
    """The same optics and material setup as the paired source-view and phone tests."""
    if model:
        specific = [
            "--source-view",
            model,
            "--source-height",
            "701",
            "--source-fixate",
            "--source-smooth",
            "--portrait-light",
            light,
            "--yaw",
            str(yaw),
        ]
        for name in poses:
            specific.extend(("--source-pose", name))
        samples, taps, selected = 14, 1, ()
    else:
        specific = ["--phone-sensor", "--portrait-fill"]
        samples, taps, selected = (12 if args.campaign else 15), 3, args.frames or ()
    controls = [
        "--samples",
        str(samples),
        "--taps",
        str(taps),
        "--density",
        "0.65",
        "--fstop",
        "7.1",
        "--filter",
        "0.82",
        *MATERIALS,
        *specific,
    ]
    # Never put a private file path or a requested subset in the frame key.
    plan = dict(
        capture=digest(stream),
        threads=args.threads,
        settings=[str(v) for v in controls if v != model],
        oidn=digest(args.oidn) if args.oidn else None,
        **render_version(args.blender),
    )
    if model:
        plan["fit"] = digest(model / "fit.json")
    if args.oidn:
        controls.extend(("--oidn", args.oidn.absolute()))
    if args.filter_lock:
        controls.extend(("--filter-lock", args.filter_lock.absolute()))
    path = folder(args.output / "frames") / asset.fingerprint(plan)
    if path.is_symlink():
        raise ValueError("Unexpected frame directory link")
    run(
        args.blender,
        "--factory-startup",
        "-b",
        "-t",
        str(args.threads),
        "--python-exit-code",
        "1",
        "--python",
        CYCLES / "look.py",
        "--",
        stream,
        project,
        path,
        *map(str, selected),
        *controls,
        "--resume",
    )
    return path


def review(args, project, stream, model):
    cases = [("expressions", dict(poses=POSES))]
    cases += [(f"yaw-{degrees:+d}", dict(yaw=degrees)) for degrees in (-15, 15, -35, 35, -90, 90)]
    cases += [(name, dict(light=name)) for name in ("left", "right", "overhead", "warm", "cool", "rim")]
    return {
        key: str(shoot(args, project, stream, model, **opts).relative_to(args.output))
        for key, opts in cases
    }


def deliver(args, take, width, frames, revision):
    kind = "cycles" if frames else "native"
    project = take / "project"
    timing = take / "timing.json"
    if frames:
        command = (*NODE, CYCLES / "encode.mjs")

        def encode(out):
            run(*command, project, frames, out, str(width))

        def check(out):
            run(*command, "--verify", project, frames, out, str(width))

    else:
        command = (*NODE, WEB / "render-proxy.mjs")

        def encode(out):
            cache = folder(folder(args.output / "native-frames") / revision["sdk"])
            run(
                *command,
                project,
                out,
                "--cache",
                cache,
                "--posters",
                "0,5,10,11,14,16,17,21,24,28,29,36,43,54,78,119",
            )

        def check(out):
            run(*command, "--verify", out, project)

    proof = dict(
        reading=receipt(take),
        sdk=revision["sdk"],
        encode=tools([command[-1], WEB / "movie.mjs", WEB / "profile.mjs", CYCLES / "take.mjs"]),
        frames=digest(frames / "render.json") if frames else None,
    )
    movie = cached(args.output, kind, proof, encode)
    check(movie)

    def inspect(out):
        run(*PYTHON, HERE / "filmcheck.py", movie, out, "--tracks", timing, "--project", project)

    path = movie / "build" / (kind + ".mp4")
    check_key = dict(
        movie=digest(path),
        timing=digest(timing),
        source=proof,
        auditor=tools([HERE / "filmcheck.py", HERE / "film-source.mjs"]),
    )
    audit = cached(args.output, "reviews", check_key, inspect)
    return movie, path, audit


def package(root, reading, revision, movie=None, frames=None):
    project = reading / "project"

    def publish(out):
        run(*NODE, WEB / "pack.mjs", project, out)
        if frames:
            run(*NODE, WEB / "studio.mjs", out, project, frames, movie)
        elif movie:
            run(*NODE, WEB / "proxy.mjs", out, movie / "build/native.mp4")

    key = dict(
        reading=receipt(reading),
        sdk=revision["sdk"],
        player=revision["player"],
        delivery=receipt(movie) if movie else None,
    )
    return cached(root, "players", key, publish)


def prepare(args, model, info, revision):
    voices = (args.speech_a, args.speech_b)
    with TemporaryDirectory(dir=args.output) as temp:
        paths = []
        lines = set()
        for i, (data, voice) in enumerate(zip(scripts(args, info["id"]), voices, strict=True)):
            script = Path(temp) / f"{i}.rg"
            script.write_bytes(data)
            _, take = read.resolve(script, voice)
            if (
                take["performer"] != "portrait"
                or take["identity"] != info["id"]
                or take["camera"] != "phone"
            ):
                raise ValueError("Both phone readings must use this portrait ID")
            lines.add(take["line"])
            paths.append(script)
        if len(lines) != 2:
            raise ValueError("Use two different lines")
        return [
            reading(
                args.output,
                s,
                v,
                model,
                info,
                revision,
                native_fill=args.native_fill,
                native_shade=args.native_shade,
                native_room=args.native_room,
            )
            for s, v in zip(paths, voices, strict=True)
        ]


def pair(args):
    root = args.output
    root.parent.mkdir(parents=True, exist_ok=True)
    if args.site:
        from web import screening

        screening.destination(root, args.site)
    initialize(root)
    revision = versions()
    raw = detected(args) if args.detect else None
    draft = wardrobe(args, raw) if raw else None
    model, info = identity(args, revision, draft)
    takes = prepare(args, model, info, revision)
    width = (1080 if args.campaign else 720) if args.render == "cycles" else 540
    streams = [capture(root, t, width, revision) for t in takes]
    report = validate(root, model, takes, streams)
    if report["identity"]["sha256"] != info["sha256"]:
        raise ValueError("Portrait changed while building the pair")
    locations = dict(
        format="riffglass.portrait-pair/1",
        identity=info["sha256"],
        neutral=info["neutralSha256"],
        models=report["models"],
        identityFolder=None if args.identity else str(model.relative_to(root)),
        takes=[],
    )
    if draft:
        # Only the private pair index refers to the annotation stage.
        trace = draft[1]
        if digest(trace) != info["source"]["landmarksSha256"]:
            raise ValueError("Different landmarks used by the fitted identity")
        locations["draft"] = str(trace.relative_to(root))
        locations["draftSha256"] = info["source"]["landmarksSha256"]
        if raw != draft:
            locations["detectorDraft"] = str(raw[1].relative_to(root))
            locations["detectorDraftSha256"] = digest(raw[1])
    if args.views:
        locations["views"] = review(args, takes[0] / "project", streams[0], model)
    for t, s, measured in zip(takes, streams, report["takes"], strict=True):
        row = dict(
            reading=str(t.relative_to(root)),
            capture=str(s.relative_to(root)),
            captureSha256=digest(s),
            **measured,
        )
        frames = movie = None
        if args.render == "cycles":
            frames = shoot(args, t / "project", s)
            row["frames"] = str(frames.relative_to(root))
            row["renderSha256"] = digest(frames / "render.json")
            row["requestedFrames"] = args.frames or list(range(120))
        if args.render != "live" and not args.frames:
            movie, path, audit = deliver(args, t, width, frames, revision)
            row.update(
                movie=str(path.relative_to(root)),
                movieSha256=digest(path),
                review=str(audit.relative_to(root)),
            )
        site = package(root, t, revision, movie, frames if movie else None)
        row["player"] = str(site.relative_to(root))
        locations["takes"].append(row)

    # Preserve earlier dialogue variants. A failed run cannot publish a partial pair.
    def save(out):
        out.mkdir()
        asset.record(out / "pair.json", locations)
        asset.record(out / "validation.json", report)

    key = dict(index=asset.fingerprint(locations), validation=asset.fingerprint(report))
    result = cached(root, "pairs", key, save) / "pair.json"
    if args.site:
        screening.export(root, args.site, locations["takes"])
    return result


def initialize(root):
    if root.is_symlink():
        raise ValueError("Use a local output directory")
    folder(root)
    tag = root / ".riffglass-pair"
    marker = b"riffglass.portrait-cache/1\n"
    if not any(root.iterdir()):
        with tag.open("xb") as file:
            file.write(marker)
    if not tag.is_file() or source.read_bytes(tag, 64) != marker:
        raise ValueError("Use a new directory or the output of a previous pair run")


def options(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=lambda p: Path(p).absolute())
    parser.add_argument(
        "--site",
        type=lambda p: Path(p).absolute(),
        help="export a fresh two-take site outside the private cache",
    )
    origin = parser.add_mutually_exclusive_group()
    origin.add_argument("--fixture", choices=("mara", "nari", "simone"), default="mara")
    origin.add_argument(
        "--detect", type=Path, metavar="PHOTO", help="draft and fit one near-frontal portrait"
    )
    parser.add_argument("--model", type=Path, help="local Face Landmarker float16 v1 .task for --detect")
    parser.add_argument("--id", help="identity to assign to --detect")
    parser.add_argument("--focal-pixels", type=float, help="lens prior for --detect in oriented pixels")
    parser.add_argument("--groom", choices=("knot", "coil", "textured", "ponytail", "loose-knot"))
    parser.add_argument("--sweater", choices=source.YARNS, help="select the sweater yarn for --detect")
    parser.add_argument("--crew", action="store_true", help="use the wider fitted crew neck with --detect")
    origin.add_argument("--portrait", type=Path, nargs=2, metavar=("PHOTO", "LANDMARKS"))
    origin.add_argument(
        "--identity", type=lambda p: Path(p).absolute(), help="checked pre-baked identity folder"
    )
    lines = parser.add_mutually_exclusive_group()
    lines.add_argument("--campaign", action="store_true", help="use the two paced Solstice scripts")
    lines.add_argument("--scripts", nargs=2, type=Path, metavar=("A.rg", "B.rg"))
    parser.add_argument("--speech-a", type=Path, help="prepared aligned speech for the first reading")
    parser.add_argument("--speech-b", type=Path, help="prepared aligned speech for the second reading")
    parser.add_argument(
        "--render",
        choices=("live", "native", "cycles"),
        default="live",
        help="pack WebGL by default, or also deliver verified 5 s movies",
    )
    parser.add_argument(
        "--native-fill", action="store_true", help="soften shadows in the live players and native movies"
    )
    parser.add_argument(
        "--native-shade", action="store_true", help="shade eye and dental surfaces with --native-fill"
    )
    parser.add_argument("--native-room", action="store_true", help="include the native window seat set")
    parser.add_argument("--frames", type=int, nargs="+", help="Cycles previews only, e.g. 5 10 21")
    parser.add_argument("--views", action="store_true", help="also render 21 controlled stills with Cycles")
    parser.add_argument("--blender", default=os.environ.get("RIFFGLASS_BLENDER_BIN", "blender"))
    parser.add_argument("--oidn", type=Path, help="path to an optional local oidnDenoise executable")
    parser.add_argument(
        "--filter-lock", type=Path, help="private lock directory shared by concurrent Cycles jobs"
    )
    parser.add_argument("--threads", type=int, default=1, help="CPU threads for one Cycles job")
    args = parser.parse_args(argv)
    if args.detect:
        if not args.model or not args.id or args.focal_pixels is None or not 0 < args.focal_pixels < 1e6:
            parser.error("Use --detect with --model, --id and a positive --focal-pixels value")
        args.groom = args.groom or "knot"
    elif args.crew or any(
        v is not None for v in (args.model, args.id, args.focal_pixels, args.groom, args.sweater)
    ):
        parser.error("Model, ID, focal length, groom, sweater and crew options only apply to --detect")
    if args.native_room and (args.render == "cycles" or args.views):
        parser.error("Cycles builds its own set. Use --native-room with live or native only")
    if args.campaign and (args.speech_a or args.speech_b):
        parser.error("Use --scripts without pitch and duration controls for recorded narration")
    if args.frames and (
        args.render != "cycles"
        or len(set(args.frames)) != len(args.frames)
        or not all(0 <= i < 120 for i in args.frames)
    ):
        parser.error("Pass --frames only with --render cycles and distinct indices from 0 through 119")
    if args.threads < 1 or args.threads > 1024:
        parser.error("Choose 1 through 1024 CPU threads")
    if args.render != "live" and not args.frames:
        for executable in ("ffmpeg", "ffprobe"):
            if not shutil.which(executable):
                parser.error(f"{executable} is required to deliver and check movies")
    if args.render == "cycles" or args.views:
        if not shutil.which(args.blender):
            parser.error("A Blender executable is required for Cycles")
        if args.oidn and not shutil.which(str(args.oidn.absolute())):
            parser.error("Supply an executable oidnDenoise path")
    elif args.oidn or args.filter_lock or args.threads != 1:
        parser.error("Cycles options require --render cycles or --views")
    return args


def main():
    args = options()
    start = time.monotonic()
    try:
        receipt = pair(args)
        result = dict(receipt=str(receipt), seconds=round(time.monotonic() - start, 3))
        if args.site:
            result["site"] = str(args.site)
        print(json.dumps(result))
    except subprocess.CalledProcessError as exc:
        sys.exit(f"{Path(exc.cmd[0]).name} stopped with status {exc.returncode}")
    except (OSError, ValueError) as exc:
        sys.exit(str(exc))


if __name__ == "__main__":
    main()
