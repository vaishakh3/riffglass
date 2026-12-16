"""Local, blinded identity matching on fixed 0 and ±15 degree portrait views."""

import argparse
from base64 import b64encode
from io import BytesIO
import hashlib
import hmac
import json
from pathlib import Path
import secrets

from PIL import Image

from likeness import MIB, asset, document, filmcheck, frame, item, page, source
from panel import encode, write
from panel_media import check, digest, local
from panel_stats import interval

FORMAT = "riffglass.portrait-match/1"
ANGLES = (0, -15, 15)
LETTERS = "ABC"
# Fixed fractions of the full portrait. Suppress wardrobe and background cues
# without letting a subject-specific crop reveal the match.
CROP = (0.12, 0.09, 0.88, 0.78)


def cropped(rgb, size):
    box = [round(a * b) for a, b in zip(CROP, size * 2)]
    image = Image.fromarray(rgb).resize(size, Image.Resampling.LANCZOS).crop(box)
    out = BytesIO()
    image.save(out, "PNG")
    return out.getvalue()


def inputs(spec):
    spec = local(spec)
    config = document(spec)
    check(type(config) is dict and set(config) == {"stills"} and type(config["stills"]) is list
          and len(config["stills"]) == 3, "Supply exactly three portrait rows")
    pictures, people, common = [], [], None
    for row in config["stills"]:
        check(type(row) is list and len(row) == 5, "Supply source, identity and 0, −15, +15 degree directories")
        original, identity, *folders = [item(spec, name) for name in row]
        rgb, meta = source.image(source.read_bytes(original, 32 * MIB))
        info = asset.resources(identity, document(identity / "identity.json")["id"])[0]
        fit = source.read_bytes(identity / "fit.json", 2 * MIB)
        check(info["source"]["sha256"] == meta["sha256"] and
              source.decode(fit)["sourceCamera"] == info["sourceCamera"], "Source portrait or fit changed")
        person = dict(id=info["id"], identity=info["sha256"], source=meta["sha256"], views=[])
        capture = None
        for yaw, folder in zip(ANGLES, folders):
            body = source.read_bytes(folder / "render.json", 2 * MIB)
            recipe = source.decode(body)
            view, settings = recipe["inspection"], dict(recipe["settings"])
            candidate, size, checksum = frame(folder, body, recipe, meta)
            ref = view["identity"]
            check(recipe["version"] == "riffglass.portrait-inspection/v1"
                  and all(ref[k] == info[k] for k in ("id", "sha256", "neutralSha256", "guidesSha256"))
                  and view["fitSha256"] == digest(fit) and view["sourceCamera"] == info["sourceCamera"]
                  and view["sourceSize"] == [meta["width"], meta["height"]]
                  and view["poses"][0] == "neutral" and view["targets"][0] == []
                  and type(settings["yaw"]) in (int, float) and settings.pop("yaw") == yaw
                  and settings["pitch"] == 0, f"Expected a matching neutral inspection at yaw {yaw}")
            check(filmcheck.valid_hash(recipe["capture"]) and recipe["scripts"]
                  and all(filmcheck.valid_hash(v) for v in recipe["scripts"].values()), "Invalid render hashes")
            # The fitted optics vary across people. Within one identity only yaw may change.
            fixed = (recipe["capture"], {k: v for k, v in view.items() if k not in ("poses", "targets")})
            check(capture is None or fixed == capture, "Use the same capture, inspection and lights at every angle")
            capture = fixed
            style = dict(settings=settings, size=size, smooth=view["smooth"], lightYaw=view["lightYaw"],
                         fixation="fixation" in view, blender=recipe["blender"], oidn=recipe["oidn"],
                         scripts=digest(encode(recipe["scripts"])))
            check(common is None or common == style, "Match renderer version, size, lighting and settings")
            common = style
            if yaw == 0:
                pictures.append(cropped(rgb, size))
            pictures.append(cropped(candidate, size))
            person["views"].append(dict(yaw=yaw, recipe=digest(body), image=checksum))
        people.append(person)
    hashes = list(map(digest, pictures))
    check(all(len({p[key] for p in people}) == 3 for key in ("id", "source", "identity"))
          and len(set(hashes)) == 12, "Use three different identities and twelve distinct pictures")
    check(sum(map(len, pictures)) <= 48 * MIB, "Use smaller inspections, up to 48 MiB of prepared images")
    return dict(people=people, crop=CROP, style=common, displayed=hashes), pictures


def schedule(key, seat):
    """Private derivation. The browser sees only opaque trial IDs and shuffled pictures."""
    def token(label):
        return hmac.new(bytes.fromhex(key["seed"]), encode([key["study"], key["mode"], seat, label]),
                        hashlib.sha256).hexdigest()

    def order(label, count):
        return sorted(range(count), key=lambda i: token([label, i]))

    rows = []
    for block in ("human", "match"):
        for cell in order(block, 9):
            trial = token([block, cell])
            rows.append(dict(trial=trial, cell=cell, options=order(trial, 3) if block == "match" else []))
    return token("session"), rows


def viewer(key, seat, pictures):
    session, rows = schedule(key, seat)
    labels = {}
    media, trials = [], []
    # Use encounter order for public image indices, never manifest order.

    def slot(i):
        if i not in labels:
            labels[i] = len(media)
            media.append(b64encode(pictures[i]).decode("ascii"))
        return labels[i]

    for row in rows:
        person, angle = divmod(row["cell"], 3)
        trials.append(dict(trial=row["trial"], target=slot(person * 4 + angle + 1),
                           options=[slot(i * 4) for i in row["options"]]))
    return page(dict(format=FORMAT, mode=key["mode"], session=session, media=media, trials=trials),
                "match_view.html")


def issue(spec, folder, seats=1, *, live=False, seed=None):
    folder = local(folder)
    check(type(seats) is int and 1 <= seats <= 100, "Choose 1–100 private sessions")
    seed = secrets.token_hex(32) if seed is None else seed
    check(filmcheck.valid_hash(seed), "Expected a private 64-digit lowercase hexadecimal seed")
    check(not folder.exists(), "Use a fresh private directory")
    manifest, pictures = inputs(spec)
    key = dict(format=FORMAT, seed=seed, mode="live" if live else "rehearsal", manifest=manifest,
               study=digest(encode(manifest)), pages=[])
    folder.mkdir(mode=0o700)
    for seat in range(seats):
        html = viewer(key, seat, pictures)
        write(folder / f"view-{seat + 1:03d}.html", html)
        key["pages"].append(digest(html))
    write(folder / "key.json", encode(dict(key, sha256=digest(encode(key)))))
    return dict(study=key["study"], sessions=seats, mode=key["mode"])


def verify(data):
    check(type(data) is dict and data.get("format") == FORMAT, "Unsupported response or key")
    checksum = data.pop("sha256", None)
    check(checksum == digest(encode(data)), "Changed file")
    return data


def tally(replies, missing):
    """One vote per returned seat and cell. Never count a person's nine trials as independent."""
    n = len(replies) + missing
    cells, complete = [], []
    for cell in range(9):
        identity, view = divmod(cell, 3)
        votes = [r[cell] for r in replies]
        counts = {v: votes.count(v) for v in ("correct", "wrong", "none", "unsure", "skip")}
        counts["missing"] = missing
        unknown = missing + counts["skip"]

        def ratings(field):
            return [sum(r[field][cell] == i for r in replies) for i in range(1, 6)]

        cells.append(dict(row=identity + 1, yaw=ANGLES[view], counts=counts,
                          match95=interval(n, counts["correct"], n - unknown - counts["correct"], 12),
                          human=ratings("human"), confidence=ratings("confidence"),
                          humanSkipped=sum(r["human"][cell] is None for r in replies)))
    for row in range(3):
        passes = failures = 0
        for reply in replies:
            a = [reply[3 * row + i] for i in range(3)]
            passes += a.count("correct") == 3
            failures += any(v in ("wrong", "none", "unsure") for v in a)
        complete.append(dict(row=row + 1, passed=passes, failed=failures, unknown=n - passes - failures,
                             match95=interval(n, passes, failures, 12)))
    return dict(cells=cells, allAngles=complete)


def validate(data, trials):
    answers = data["answers"]
    check(type(answers) is list and len(answers) == 18, "Use explicit skips for omitted answers")
    reply = dict(human=[None] * 9, confidence=[None] * 9)
    for trial, answer in zip(trials, answers):
        check(type(answer) is dict and set(answer) == {"trial", "ratings"}
              and answer["trial"] == trial["trial"], "Reordered or unknown trial")
        value, cell = answer["ratings"], trial["cell"]
        if not trial["options"]:
            check(value is None or type(value) is int and 1 <= value <= 5, "Expected a human likeness score")
            reply["human"][cell] = value
        elif value is None:
            reply[cell] = "skip"
        else:
            check(type(value) is dict and set(value) == {"choice", "confidence"}
                  and value["choice"] in (*LETTERS, "none", "unsure")
                  and type(value["confidence"]) is int and 1 <= value["confidence"] <= 5,
                  "Invalid match or confidence")
            reply["confidence"][cell] = value["confidence"]
            choice = value["choice"]
            if choice in LETTERS:
                selected = trial["options"][LETTERS.index(choice)]
                choice = "correct" if selected == cell // 3 else "wrong"
            reply[cell] = choice
    return reply


def report(folder, responses):
    folder = local(folder)
    key = verify(document(folder / "key.json"))
    check(key["study"] == digest(encode(key["manifest"])) and key["mode"] in ("live", "rehearsal")
          and 1 <= len(key["pages"]) <= 100, "Invalid private key")
    pending = {}
    for seat, checksum in enumerate(key["pages"]):
        check(digest(source.read_bytes(folder / f"view-{seat + 1:03d}.html", 66 * MIB)) == checksum,
              "Changed study page")
        session, rows = schedule(key, seat)
        pending[session] = rows
    live = key["mode"] == "live"
    replies, excluded = [], 0
    for path in responses:
        data = verify(document(local(path)))
        check(set(data) == {"format", "mode", "session", "answers", "automated"} and data["mode"] == key["mode"]
              and type(data["automated"]) is bool and data["session"] in pending,
              "Unexpected, mixed or duplicate session")
        reply = validate(data, pending.pop(data["session"]))
        if live and not data["automated"]:
            replies.append(reply)
        else:
            excluded += 1
    return dict(study=key["study"], mode=key["mode"], issued=len(key["pages"]),
                included=len(replies), excluded=excluded, missing=len(pending),
                results=tally(replies, len(pending)) if replies else None,
                scope="Exploratory only. No independent camera controls or human-equivalence claim.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(required=True, dest="action")
    pack = sub.add_parser("issue")
    pack.add_argument("manifest", type=Path)
    pack.add_argument("private", type=Path)
    pack.add_argument("--seats", type=int, default=1)
    pack.add_argument("--live", action="store_true", help="issue for independent reviewers, never automation")
    pack.add_argument("--seed", help="private 64-digit hex seed for exact reproduction only")
    show = sub.add_parser("report")
    show.add_argument("private", type=Path)
    show.add_argument("responses", nargs="*", type=Path)
    args = parser.parse_args()
    try:
        if args.action == "issue":
            result = issue(args.manifest, args.private, args.seats, live=args.live, seed=args.seed)
        else:
            result = report(args.private, args.responses)
        print(json.dumps(result, indent=2))
    except (AttributeError, KeyError, TypeError, ValueError, OSError, IndexError) as error:
        parser.error(str(error))
