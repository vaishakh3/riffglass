"""Plan or assemble the 15-second Néroli film from an existing pair.py --campaign receipt."""

import argparse
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

import assemble
import pair
import sequence as seq
from sequence_check import require

INSERT = 199
CARD = 63
LINES = ("Watch the light move across the glass.", "That little detail makes all the difference.")


def _local(root, path, stage, *tail):
    parts = Path(path).parts if isinstance(path, str) else ()
    require(len(parts) == 2 + len(tail) and parts[0] == stage and seq._sha(parts[1])
            and parts[2:] == tail, f"Expected a cached {stage} path")
    for part in parts:
        root = root / part
        require(not root.is_symlink(), f"Unexpected cache link at {root}")
    return root


def _stage(output, stage):
    """Read a completed stage without creating directories or invoking a cache miss."""
    record = pair.object_json(output.parent / "receipt.json", 1 << 20)
    recipe = record.get("recipe")
    require(
        isinstance(recipe, dict) and recipe.get("format") == "riffglass.portrait-stage/1"
        and recipe.get("stage") == stage and isinstance(recipe.get("inputs"), dict)
        and pair.asset.fingerprint(recipe) == output.parent.name
        and output.is_dir() and record.get("files") and record["files"] == pair.inventory(output),
        f"Changed {stage} cache at {output.parent}",
    )
    return recipe["inputs"]


def _pair(path):
    path = Path(path).absolute()
    root = path.parents[3] if len(path.parents) > 3 else None
    require(root and not root.is_symlink(), "Use the pair.json path printed by pair.py")
    _local(root, str(path.relative_to(root)), "pairs", "output", "pair.json")
    require(pair.source.read_bytes(root / ".riffglass-pair", 64) == b"riffglass.portrait-cache/1\n",
            "Expected a portrait pair cache")
    key = _stage(path.parent, "pairs")
    index = pair.object_json(path, 1 << 20)
    report = pair.object_json(path.with_name("validation.json"), 1 << 20)
    identity = report.get("identity")
    rows = index.get("takes")
    require(
        key == dict(index=pair.asset.fingerprint(index), validation=pair.asset.fingerprint(report))
        and index.get("format") == "riffglass.portrait-pair/1"
        and report.get("schema") == "presenter.reconstruction/1" and report.get("checkedCache") is True
        and isinstance(identity, dict) and seq._sha(identity.get("sha256"))
        and index.get("identity") == identity["sha256"]
        and index.get("neutral") == identity.get("neutralSha256")
        and index.get("models") == report.get("models") and report.get("camera") == "phone"
        and isinstance(rows, list) and len(rows) == 2
        and isinstance(report.get("takes"), list) and len(report["takes"]) == 2,
        "Stale pair index or validation report",
    )
    projects = []
    for row, checked, line in zip(rows, report["takes"], LINES, strict=True):
        require(isinstance(row, dict) and row.get("line") == line,
                "Use the two readings from pair.py --campaign in their original order")
        require(isinstance(checked, dict) and all(k in row and row[k] == v for k, v in checked.items())
                and checked.get("line") == line and seq._sha(checked.get("stereoPcmSha256"))
                and seq._sha(checked.get("take")) and seq._sha(checked.get("alignmentSha256"))
                and isinstance(checked.get("seek"), dict) and seq._sha(row.get("captureSha256"))
                and checked["seek"].get("sdkSha256") == row.get("captureSha256"),
                "Pair differs from its validated performance")
        reading = _local(root, row.get("reading"), "readings", "output")
        capture = _local(root, row.get("capture"), "captures", "output", "shot.bin")
        inputs = _stage(reading, "readings")
        stream = _stage(capture.parent, "captures")
        project = reading / "project"
        require(inputs.get("identity") == index["identity"] and stream.get("reading") == pair.receipt(reading)
                and pair.digest(capture) == row["captureSha256"], "Stale campaign capture")
        performance = pair.object_json(project / "performance.json", 1 << 20)
        require(pair.object_json(project / "speech.json", 1 << 20).get("line") == line
                and performance.get("identity") == identity and performance.get("camera") == report["camera"]
                and performance.get("performer") == report.get("performer"),
                "Stale campaign dialogue or portrait")
        projects.append(project)
    return root, index, projects


def _plan(index, projects, glass, difference):
    edit, end = seq.read_cuts(argparse.Namespace(glass=glass, difference=difference, edit=None, end_edit=None))
    plan = seq.resolve(*projects, edit=edit, detail_frames=INSERT if glass else seq.TAKE,
                       end_edit=end, end_frames=CARD if difference else None)
    for name, row, project in zip(("hook", "close"), index["takes"], projects, strict=True):
        proof = plan["sources"][name]
        media = project / "media" / "objects" / (proof["mediaSha256"] + ".rgmedia")
        pcm = pair.source.read_bytes(media, 4 * seq.BLOCK + 2049).partition(b"\n")[2]
        require(proof.get("identitySha256") == index["identity"] and proof["geometry"] == index["models"]
                and seq._digest(pcm) == row["stereoPcmSha256"]
                and proof["take"] == row.get("take") and proof["alignmentSha256"] == row.get("alignmentSha256"),
                f"Stale {name} reading")
    return plan


def _new(path, inputs):
    path = Path(path).absolute()
    if path.is_symlink() or path.exists():
        raise FileExistsError(f"Use a new output: {path}")
    require(not any(path.resolve().is_relative_to(src.resolve()) for src in inputs),
            "Keep outputs outside the pair cache and source pictures")
    return path


def plan(path, destination, *, glass=False, difference=False):
    root, index, projects = _pair(path)
    result = _plan(index, projects, glass, difference)
    output = _new(destination, [root])
    with output.open("x", encoding="utf-8") as f:
        json.dump(result, f, indent=2, allow_nan=False, ensure_ascii=False)
        f.write("\n")
    ranges = {}
    for shot in result["picture"]:
        start = shot.get("sourceStartFrame", 0)
        ranges[shot["shot"]] = [start, start + shot["endFrame"] - shot["startFrame"]]
    return dict(plan=str(output), hook=str(projects[0]), close=str(projects[1]),
                frames=result["frameCount"], samples=result["samples"], ranges=ranges)


def _recipe(directory, row=None, *, target=None):
    """Require a ledger. assemble checks each receipt and archives the actual recipes."""
    require(directory.is_dir() and not directory.is_symlink(), f"Expected a local picture folder: {directory}")
    native = (directory / "native.json").is_file()
    cycles = (directory / "render.json").is_file()
    require(native != cycles, f"Expected exactly one native or Cycles recipe in {directory}")
    manifest = directory / ("native.json" if native else "render.json")
    ledger = directory / (".native" if native else ".frames")
    require(not manifest.is_symlink() and not ledger.is_symlink() and ledger.is_dir(),
            f"Missing render ledger in {directory}")
    recipe, digest = seq._json(manifest)
    if target:
        count = CARD if target == "EndCard" else INSERT
        shot = recipe.get("shot")
        require(native and isinstance(shot, dict) and shot.get("name") == target
                and shot.get("frames") == count and shot.get("seconds") == count / seq.FPS,
                f"Expected the {count}-frame native {target} project")
    if row is not None:
        require(cycles and digest == row.get("renderSha256") and recipe.get("capture") == row["captureSha256"],
                "Stale pair render receipt")
    return digest


def deliver(path, saved, insert, destination, *, presenters=None, card=None, burn=False, review=False):
    root, index, projects = _pair(path)
    expected = pair.object_json(Path(saved), 1 << 20)
    glass, difference = expected.get("edit") is not None, expected.get("endEdit") is not None
    current = _plan(index, projects, glass, difference)
    require(seq._hash(expected) == seq._hash(current), "Stale or unsupported campaign plan")
    require(difference == (card is not None), "Supply --card exactly when planning with --difference")
    rows = index["takes"]
    if presenters is None:
        require(all(row.get("frames") for row in rows),
                "No cached Cycles frames. Supply --presenters HOOK_PNG CLOSE_PNG")
        hook, close = [_local(root, row["frames"], "frames") for row in rows]
    else:
        hook, close = map(Path, presenters)
    locations = dict(hook=hook, close=close, detail=Path(insert))
    if difference:
        locations["card"] = Path(card)
        require(len(assemble.pictures(card)) == CARD, "Supply all 63 end card frames")
    output = _new(destination, [root, *locations.values()])
    recipes = {name: _recipe(locations[name], row if presenters is None else None)
               for name, row in zip(("hook", "close"), rows, strict=True)}
    recipes["detail"] = _recipe(locations["detail"], target="Insert")
    if difference:
        recipes["card"] = _recipe(locations["card"], target="EndCard")
    first = current["picture"][0]["endFrame"]
    detail = current["picture"][1]
    renderer = "campaign/" + seq._hash(recipes)
    options = dict(
        edit=current["edit"], trim_hook=first < seq.TAKE, detail_frames=detail["endFrame"] - first,
        end_edit=current.get("endEdit"), end_png=card, burn=burn, review=review, renderer=renderer,
    )
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent, prefix=".campaign-") as temporary:
        stage = Path(temporary) / "delivery"
        report = assemble.assemble(*projects, hook, insert, close, stage, **options)
        # The delivery plan binds actual image hashes. Ensure they came from
        # the preflighted sources before publishing the verified directory.
        final = seq._json(stage / "sequence.json")[0]
        require(current["sources"] == final["sources"] and current["frames"] == final["frames"],
                "Campaign readings changed while assembling")
        files = seq._json(stage / "delivery.json")[0]["files"]
        for name, digest in recipes.items():
            require(digest in (files.get(f"native-{name}.json"), files.get(f"cycles-{name}.json")),
                    f"Changed {name} render recipe during assembly")
        _new(output, [])
        stage.rename(output)
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    timing = commands.add_parser("plan", help="write a new sequence JSON and print source ranges")
    timing.add_argument("pair", type=Path)
    timing.add_argument("output", type=Path)
    timing.add_argument("--glass", action="store_true")
    timing.add_argument("--difference", action="store_true")
    movie = commands.add_parser("deliver", help="assemble existing frame directories")
    for name in ("pair", "plan", "insert", "output"):
        movie.add_argument(name, type=Path)
    movie.add_argument("--presenters", nargs=2, type=Path, metavar=("HOOK_PNG", "CLOSE_PNG"))
    movie.add_argument("--card", type=Path)
    movie.add_argument("--burn", action="store_true")
    movie.add_argument("--review", action="store_true")
    args = parser.parse_args(argv)
    if args.command == "plan":
        report = plan(args.pair, args.output, glass=args.glass, difference=args.difference)
    else:
        report = deliver(args.pair, args.plan, args.insert, args.output, presenters=args.presenters,
                         card=args.card, burn=args.burn, review=args.review)
    print(json.dumps(report, indent=2, allow_nan=False))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
