"""One-use, offline presenter comparison. See README.md before collecting data."""
import argparse
from base64 import b64encode
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets

from panel_media import STAGES, check, digest, local, prepare_pair
from panel_stats import design, family_power, TARGET
from panel_score import report

HERE = Path(__file__).resolve().parent
FORMAT = "presenter.panel/1"


def encode(value):
    return json.dumps(value, allow_nan=False, ensure_ascii=True, sort_keys=True, separators=(",", ":")).encode()


def read(path):
    return json.loads(path.read_bytes())


def write(path, data):
    with path.open("xb") as handle:
        handle.write(data)


def code_hash():
    files = ("panel.py", "panel_media.py", "panel_stats.py", "panel_score.py", "viewer.html", "README.md")
    return digest(encode({name: digest((HERE / name).read_bytes()) for name in files}))


def planning(counts, reserve):
    check(1 <= len(counts) <= 100, "Choose 1 to 100 renderer/shot strata")
    plans = [design(n, 3 * len(counts), reserve) for n in counts]
    power = family_power(plans * 3)
    return {"cells": len(plans) * 3, "per_stratum": plans, "joint_power_lower": power,
            "adequately_powered": power >= TARGET}


def freeze(spec, destination, seed=None):
    spec, destination = local(spec), local(destination)
    data = read(spec)
    groups, anchors = data["strata"], data["diagnostics"]
    mode, viewers, width, frames = (data[k] for k in ("mode", "viewers", "width", "frames"))
    reserve = data["reserve"]
    check(type(groups) is list and type(anchors) is list and len(anchors) <= 3, "Invalid design")
    check(mode in ("pilot", "registered"), "Use pilot or registered")
    check(type(viewers) is int and 2 <= viewers <= 8, "Use two to eight viewers per pair")
    check(type(width) is int and 72 <= width <= 1080 and width % 18 == 0, "Use a width divisible by 18")
    check(type(frames) is int and 6 <= frames <= 360, "Use 6 to 360 frames")
    check(type(reserve) is int and reserve >= 0, "Reserve must be a nonnegative integer")
    counts = [len(group["pairs"]) for group in groups]
    check(all(1 <= n <= 100000 for n in counts), "Use at least one distinct identity pair per stratum")
    seats = 3 * sum(counts) * viewers
    check(seats <= 100000, "A run supports up to 100,000 sessions")
    plan = planning(counts, reserve)
    labels = [(g["renderer"], g["shot"]) for g in groups]
    check(len(set(labels)) == len(labels) and all(path in ("native", "offline") and
          re.fullmatch("[a-z][a-z0-9_-]{0,31}", label) for path, label in labels),
          "Use distinct native/offline and coded shot strata")
    kinds = {item["kind"] for item in anchors}
    check(len(kinds) == len(anchors) and kinds <= {"earlier", "neutral", "stock"}, "Invalid diagnostic kinds")
    protocol = data.get("protocol_sha256")
    if mode == "registered" or protocol is not None:
        check(re.fullmatch("[a-f0-9]{64}", protocol or ""), "Commit the external protocol first")
    if mode == "registered":
        check({"earlier", "neutral"} <= kinds, "Register earlier-render and neutral diagnostic controls")
        check(width == 1080 and frames == 120, "Registered portraits use 1080 by 1920 at 24 fps for five seconds")
        check(plan["adequately_powered"], "Insufficient joint design power. Use pilot mode to rehearse.")
    check(seed is None or mode == "pilot", "Registered runs generate a fresh secret")
    secret = secrets.token_bytes(32) if seed is None else seed
    check(len(secret) == 32, "A pilot seed needs 32 bytes")
    destination.mkdir(mode=0o700)
    store = destination / "media"
    store.mkdir(mode=0o700)
    seen, controls = {}, {}

    def prepare(names, stage, block, path=None):
        result = prepare_pair(spec.parent, names, stage, width, frames, store)
        for domain in ("source", "media"):
            for role, key in enumerate(result[domain]):
                owner = (block, role, path if role == 0 else None)
                check(seen.setdefault((domain, key), owner) == owner,
                      "A clip or source was reused across identities, roles or rendered versions")
        return result

    frozen = []
    for group in groups:
        shot, path = group["shot"], group["renderer"]
        pairs = [{stage: prepare(pair[stage], stage, (shot, i), path) for stage in STAGES}
                 for i, pair in enumerate(group["pairs"])]
        # Matching shot codes compare paths on the same controls in order.
        reference = [[pair[stage]["source"][1:] for stage in STAGES] for pair in pairs]
        check(controls.setdefault(shot, reference) == reference, "Control media differ across renderer paths")
        frozen.append({"renderer": path, "shot": shot, "pairs": pairs})
    diagnostics = []
    for item in anchors:
        stage = item["round"]
        check(stage in STAGES and (item["kind"] != "stock" or stage == "speech"), "Invalid diagnostic round")
        diagnostics.append({"kind": item["kind"], "round": stage, "clip": prepare(item["files"], stage, item["kind"])})
    ledger = {"format": FORMAT, "secret": secret.hex(), "mode": mode, "viewers": viewers, "frames": frames,
              "strata": frozen, "diagnostics": diagnostics, "reserve": reserve, "width": width}
    registration = {"format": FORMAT, "mode": mode, "secret_sha256": digest(secret), "protocol": protocol,
                    "ledger_sha256": digest(encode(ledger)), "input_sha256": digest(spec.read_bytes()),
                    "code_sha256": code_hash(), "stimulus_hashes": sorted(p.name for p in store.iterdir()),
                    "cells": labels, "sessions": seats, "viewers_per_pair": viewers, "power": plan}
    write(destination / "ledger.json", encode(ledger))
    write(destination / "registration.json", encode(registration))
    return {"sessions": registration["sessions"], "registration_sha256": digest(encode(registration))}


def open_study(root):
    root = local(root)
    ledger, registration = read(root / "ledger.json"), read(root / "registration.json")
    check(registration["ledger_sha256"] == digest(encode(ledger)) and
          registration["secret_sha256"] == digest(bytes.fromhex(ledger["secret"])) and
          registration["code_sha256"] == code_hash(), "Study contents or software differ from registration")
    return ledger, registration, digest(encode(registration))


def schedule(ledger):
    secret = bytes.fromhex(ledger["secret"])

    def prf(*fields):
        return hmac.digest(secret, encode(fields), "sha256")

    sessions = []
    # Each viewer sees one confirmatory pair before any diagnostic. Sharing
    # earlier exposures could correlate different observations in a later cell.
    for stage in STAGES:
        cohort = []
        for g, group in enumerate(ledger["strata"]):
            for lane in range(ledger["viewers"]):
                for identity, source in enumerate(group["pairs"]):
                    token = prf("seat", stage, g, lane, identity)[:16].hex()
                    trials = []

                    def append(phase, clip, kind, block):
                        key = prf("trial", token, len(trials))[:16].hex()
                        side = "AB"[prf("side", key)[0] & 1]
                        first = "AB"[prf("first", key)[0] & 1]
                        trials.append({"trial": key, "round": phase, "kind": kind, "identity": block,
                                       "media": clip["media"], "side": side, "first": first})

                    append(stage, source[stage], "main", identity)
                    for item in sorted(ledger["diagnostics"], key=lambda a: prf("diag", token, a["kind"])):
                        append(item["round"], item["clip"], item["kind"], None)
                    cohort.append({"token": token, "stratum": g, "primary": lane == 0, "trials": trials})
        # Randomize the order of assignments within each study phase.
        sessions.extend(sorted(cohort, key=lambda s: s["token"]))
    return sessions


def issue(root, slot, output):
    ledger, registration, stamp = open_study(root)
    check(1 <= slot <= registration["sessions"], "Unknown numbered session")
    session = schedule(ledger)[slot - 1]
    public = {"format": FORMAT, "registration": stamp, "token": session["token"],
              "frames": ledger["frames"], "trials": []}
    for trial in session["trials"]:
        row = {k: trial[k] for k in ("trial", "round", "first")}
        for side in "AB":
            key = trial["media"][0 if side == trial["side"] else 1]
            blob = (local(root) / "media" / key).read_bytes()
            check(digest(blob) == key, "Media differs from the registered stimulus")
            row[side] = b64encode(blob).decode("ascii")
        public["trials"].append(row)
    page = (HERE / "viewer.html").read_bytes()
    script = page.split(b"<script>")[1].split(b"</script>")[0]
    page = page.replace(b"__SCRIPT_HASH__", b64encode(hashlib.sha256(script).digest()))
    page = page.replace(b"__PACKET__", encode(public))
    check(local(output).suffix == ".html", "Use an HTML output file")
    write(local(output), page)
    return {"bytes": len(page)}


def returns(folder):
    folder = local(folder)
    check(folder.is_dir(), "Use a separate results directory")
    files = []
    for path in sorted(folder.iterdir()):
        check(path.suffix == ".json" and not path.is_symlink() and path.is_file() and path.stat().st_size < 50000,
              "Only small response JSON files belong in the results directory")
        files.append(path.read_bytes())
    return files, {"count": len(files), "returns_sha256": digest(encode(sorted(digest(b) for b in files)))}


def unblind(root, folder, receipt, expected, expected_returns):
    ledger, registration, stamp = open_study(root)
    check(stamp == expected, "Registration differs from the externally recorded commitment")
    files, seal = returns(folder)
    check(seal["returns_sha256"] == expected_returns and read(local(receipt)) == seal, "Returns changed after sealing")
    result = report(ledger, registration, stamp, schedule(ledger), [json.loads(b) for b in files])
    return {"registration_sha256": stamp, **seal, **result}


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    power = sub.add_parser("plan")
    power.add_argument("counts", type=int, nargs="+", help="Independent identities in each renderer/shot stratum")
    power.add_argument("--reserve", type=int, default=0, help="Unknown primary votes allowed per cell")
    new = sub.add_parser("freeze")
    new.add_argument("spec")
    new.add_argument("private")
    bundle = sub.add_parser("issue")
    bundle.add_argument("private")
    bundle.add_argument("slot", type=int)
    bundle.add_argument("html")
    lock = sub.add_parser("seal")
    lock.add_argument("folder")
    lock.add_argument("receipt")
    score = sub.add_parser("score")
    for name in ("private", "folder", "receipt", "registration_sha256", "returns_sha256"):
        score.add_argument(name)
    args = parser.parse_args()
    if args.command == "plan":
        result = planning(args.counts, args.reserve)
    elif args.command == "freeze":
        result = freeze(args.spec, args.private)
    elif args.command == "issue":
        result = issue(args.private, args.slot, args.html)
    elif args.command == "seal":
        _, result = returns(args.folder)
        write(local(args.receipt), encode(result))
    else:
        result = unblind(args.private, args.folder, args.receipt, args.registration_sha256, args.returns_sha256)
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
