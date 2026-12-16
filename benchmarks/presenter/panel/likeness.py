"""Local, variant-blind portrait diagnostics. Separate from the registered presenter study."""

import argparse
from base64 import b64encode
import hashlib
from io import BytesIO
import json
from pathlib import Path
import secrets
import sys
from tempfile import TemporaryDirectory

from PIL import Image

from panel import HERE, encode, write
from panel_media import check, digest, local, picture, tool

sys.path.insert(0, str(HERE.parent))
import filmcheck
from portrait import asset, source

FORMAT = "riffglass.likeness/1"
QUESTIONS = {
    "stills": {"likeness": "How much does the render resemble the person in the source portrait?"},
    "speech": {"sync": "How closely do the lips match the sound?",
               "expression": "How natural are the facial expressions?"},
}
COMMON = {"realism": "How much does the render look like a person filmed by a camera?",
          "confidence": "How confident are you in these ratings?"}
DEFECTS = ["Eyes or gaze", "Mouth or teeth", "Skin", "Hair", "Face shape", "Neck or clothing", "Lighting"]
MIB = 1024 * 1024


def document(path):
    return source.decode(source.read_bytes(path, 2 * MIB))


def png(rgb, size):
    im = Image.fromarray(rgb)
    output = BytesIO()
    im.resize(size, Image.Resampling.LANCZOS).save(output, "PNG")
    return output.getvalue()


def frame(frame_dir, render, recipe, meta):
    receipt = document(frame_dir / ".frames/0000.json")
    raw = source.read_bytes(frame_dir / "0000.png", 32 * MIB)
    check(digest(render) == receipt["render"] and digest(raw) == receipt["files"]["0000.png"],
          "Changed render recipe or neutral frame")
    candidate, out = source.image(raw)
    size = (out["width"], out["height"])
    check(size == (recipe["shot"]["width"], recipe["shot"]["height"])
          and size[0] == round(meta["width"] * size[1] / meta["height"]),
          "Inspection dimensions differ from the shot or source aspect ratio")
    return candidate, size, digest(raw)


def stills(original, identity, frame_dir):
    render = source.read_bytes(frame_dir / "render.json", 2 * MIB)
    recipe = source.decode(render)
    inspection = recipe["inspection"]
    ref = inspection["identity"]
    info = asset.manifest(identity, ref["id"])
    pixels, meta = source.image(source.read_bytes(original, 32 * MIB))
    check(info["sha256"] == ref["sha256"] and info["source"]["sha256"] == meta["sha256"],
          "The source, fitted identity and rendered frame must match")
    check(inspection["sourceCamera"] == info["sourceCamera"] and inspection["poses"][0] == "neutral"
          and inspection["sourceSize"] == [meta["width"], meta["height"]]
          and recipe["settings"]["yaw"] == recipe["settings"]["pitch"] == 0,
          "Use an unturned neutral inspection from the source camera at frame 0")
    candidate, size, image_hash = frame(frame_dir, render, recipe, meta)
    return {"source": png(pixels, size), "render": png(candidate, size)}, {
        "identity": ref["sha256"], "source": meta["sha256"], "render": image_hash, "size": size}


def packets(movie):
    # Check both compressed streams and packet times after remuxing.
    return tool("ffmpeg", ["-nostdin", "-protocol_whitelist", "file", "-f", "mov", "-i", str(movie),
                           "-map", "0:v:0", "-map", "0:a:0", "-c", "copy", "-f", "framehash", "-"])


def speech(take, delivery, review):
    movie, checksum, profile, pcm = filmcheck.archive(delivery)
    audit = document(review / "audit.json")
    tracks = take / "timing.json"
    perf = source.read_bytes(take / "project/performance.json", 2 * MIB)
    timing = filmcheck.motion(tracks, profile["renderer"], pcm)
    check(audit["format"] == "presenter-audit/1" and audit["timingMatch"] == "audio and project hashes"
          and audit["movieSha256"] == checksum and audit["masterPcmSha256"] == digest(pcm)
          and audit["timingSha256"] == filmcheck.digest(tracks) and timing["performanceSha256"] == digest(perf),
          "Use the matching project-bound filmcheck audit and take")
    ref = source.decode(perf)["identity"]
    check(ref["format"] == asset.FORMAT and filmcheck.valid_hash(ref["sha256"]), "Expected a fitted portrait")
    # Preserve the encoded tracks. Drop chapters, user tags and other streams.
    with TemporaryDirectory() as folder:
        clean = Path(folder) / "clip.mp4"
        tool("ffmpeg", ["-nostdin", "-protocol_whitelist", "file", "-f", "mov", "-i", str(movie),
                        "-map", "0:v:0", "-map", "0:a:0", "-map_metadata", "-1", "-map_chapters", "-1",
                        "-c", "copy", "-n", str(clean)])
        picture(clean, "speech", profile["width"], filmcheck.FRAMES)
        check(packets(movie) == packets(clean), "Encoded sound, picture or packet timing changed")
        media = source.read_bytes(clean, 24 * MIB)
    check(filmcheck.digest(movie) == checksum, "Movie changed during preparation")
    return {"clip": media}, {"identity": ref["sha256"], "movie": checksum, "pcm": digest(pcm),
                             "size": [profile["width"], profile["height"]]}


def defects(block):
    return DEFECTS + (["Timing", "Expression", "Body motion", "Sound"] if block == "speech" else []) + [
        "Other", "None noticed", "Unsure"]


def page(packet, template="likeness_view.html"):
    # Reuse the registered viewer's CSP and styles without modifying its frozen files.
    head, end, _ = (HERE / "viewer.html").read_bytes().partition(b"</head>")
    check(end and b"__SCRIPT_HASH__" in head, "Unexpected viewer header")
    html = head.replace(b"Presenter comparison", b"Portrait review") + (HERE / template).read_bytes()
    script = html.split(b"<script>")[1].split(b"</script>")[0]
    html = html.replace(b"__SCRIPT_HASH__", b64encode(hashlib.sha256(script).digest()))
    return html.replace(b"__PACKET__", encode(packet))


def item(spec, name):
    check(isinstance(name, str) and not Path(name).is_absolute(), "Use relative media paths")
    path = local(spec.parent / name)
    check(path.is_relative_to(spec.parent), "Keep media beneath the input directory")
    return path


def issue(spec, destination):
    spec, destination = local(spec), local(destination)
    config = document(spec)
    check(isinstance(config, dict) and config.keys() <= QUESTIONS.keys()
          and all(isinstance(rows, list) for rows in config.values())
          and 1 <= sum(map(len, config.values())) <= 16, "Use 1 to 16 stills and/or speech trials")

    rng = secrets.SystemRandom()
    ledger, trials, total = [], [], 0
    for block, load in (("stills", stills), ("speech", speech)):
        rows = list(enumerate(config.get(block, []), 1))
        rng.shuffle(rows)
        for index, names in rows:
            check(type(names) is list and len(names) == 3, "Supply three paths per trial")
            blobs, provenance = load(*(item(spec, name) for name in names))
            total += sum(map(len, blobs.values()))
            check(total <= 48 * MIB, "Use smaller batches of up to 48 MiB prepared media")
            order = list(blobs)
            rng.shuffle(order)
            trial = secrets.token_hex(16)
            ledger.append(dict(trial=trial, block=block, row=index, order=order, **provenance,
                               displayed=[digest(blobs[key]) for key in order]))
            trials.append(dict(trial=trial, block=block, media=[
                [key, b64encode(blobs[key]).decode("ascii")] for key in order]))
    packet = dict(format=FORMAT, session=digest(encode(ledger)), trials=trials,
                  questions={b: list((q | COMMON).items()) for b, q in QUESTIONS.items()},
                  defects={b: defects(b) for b in QUESTIONS})
    html = page(packet)
    destination.mkdir(mode=0o700)
    write(destination / "key.json", encode({"html": digest(html), "ledger": ledger}))
    write(destination / "view.html", html)
    return {"trials": len(ledger), "bytes": len(html), "session": packet["session"]}


def reveal(folder, response):
    folder = local(folder)
    key = document(folder / "key.json")
    check(key["html"] == filmcheck.digest(folder / "view.html"), "Issued page changed")
    ledger = key["ledger"]
    data = document(local(response))
    check(type(data) is dict and set(data) == {"format", "session", "answers"}
          and data["format"] == FORMAT and data["session"] == digest(encode(ledger))
          and type(data["answers"]) is list and len(data["answers"]) == len(ledger),
          "Expected one complete local response from this packet")
    for row, reply in zip(ledger, data["answers"]):
        check(type(reply) is dict and set(reply) == {"trial", "ratings"} and reply["trial"] == row["trial"],
              "Unexpected or reordered trial")
        ratings, block = reply["ratings"], row["block"]
        if ratings is not None:
            scores = QUESTIONS[block] | COMMON
            check(type(ratings) is dict and ratings.keys() == scores.keys() | {"first", "frame"}
                  and all(type(ratings[k]) is int and 1 <= ratings[k] <= 5 for k in scores)
                  and ratings["first"] in defects(block), "Invalid ratings")
            frame = ratings["frame"]
            check(frame is None or (block == "speech" and ratings["first"] not in ("None noticed", "Unsure")
                  and type(frame) is int and 0 <= frame < filmcheck.FRAMES), "Invalid first defect frame")
        row["ratings"] = ratings
    return {"scope": "Local synthetic diagnostic only. No human equivalence inference.", "trials": ledger}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True, dest="action")
    pack = commands.add_parser("issue")
    pack.add_argument("manifest", type=Path)
    pack.add_argument("private", type=Path)
    show = commands.add_parser("reveal")
    show.add_argument("private", type=Path)
    show.add_argument("response", type=Path)
    args = parser.parse_args()
    try:
        if args.action == "issue":
            result = issue(args.manifest, args.private)
        else:
            result = reveal(args.private, args.response)
        print(json.dumps(result, indent=2))
    except (KeyError, TypeError, ValueError, OSError, IndexError) as exc:
        parser.error(str(exc))
