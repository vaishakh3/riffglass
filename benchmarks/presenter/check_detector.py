"""Evaluate the draft on fictional adults without using the hand points in the solve."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys
import time

import numpy as np

from detect_portrait import MODEL, detect, draft
from head import SOURCE
from portrait import source
from portrait.diagnostics import geometry, lip_crossings, measure
from portrait.fit import ANCHORS, UnsafeLining, fit
import rig


HERE = Path(__file__).resolve().parent
FIXTURES = HERE / "portrait/fixtures"
CASES = {"mara": "loose-knot", "nari": "ponytail", "simone": "textured", "dev": "loose-knot"}
HELD = ("rightIris", "leftIris", "rightRim", "leftRim", "upperLip", "lowerLip", "noseBase")


UNOBSERVED = {"rightEar", "leftEar", "rightLobe", "leftLobe"}


class UnsafePose(ValueError):
    """Reject the projected fit while still reporting the detector measurements."""


def compare(points, predicted, report=None, crossings=None):
    """Score positions against prior manual marks using the hand-measured pupil distance."""
    if not isinstance(points, dict) or points.keys() != predicted.keys() or points.keys() != ANCHORS.keys():
        raise ValueError("The manual observations do not cover the same landmarks")
    truth = {k: np.asarray(v, dtype=float) for k, v in points.items()}
    if any(v.shape != (2,) or not np.isfinite(v).all() for v in truth.values()):
        raise ValueError("Invalid manual observations")
    span = float(np.linalg.norm(truth["leftIris"] - truth["rightIris"]))
    if span < 80:
        raise ValueError("Check manual pupil spacing")
    held = set(HELD)
    used = [k for k, v in predicted.items() if v["visible"] and v["confidence"] > 0]
    train = [k for k in used if k not in held]
    if (
        len(train) != 18
        or set(predicted) - set(used) != UNOBSERVED
        or any(predicted[k]["set"] != ("hold" if k in held else "fit") for k in used)
    ):
        raise ValueError("Unexpected fit and evaluation split")

    def score(keys, table, field):
        errors = {k: float(np.linalg.norm(truth[k] - table[k][field])) for k in keys}
        mean = sum(errors.values()) / len(errors)
        worst = max(errors, key=errors.get)
        return dict(n=len(keys), meanPx=mean, nme=mean / span, worst=worst, maxPx=errors[worst])

    measured = dict(
        handIpdPx=span,
        draftFit=score(train, predicted, "xy"),
        draftHeld=score(HELD, predicted, "xy"),
    )
    if report is None:
        return measured
    measured.update(
        projectedFit=score(train, report["fitted"]["landmarks"], "estimated"),
        projectedHeld=score(HELD, report["fitted"]["landmarks"], "estimated"),
        pigmentDeltaPx={k: (np.asarray(v["estimated"]) - truth[k]).tolist() for k, v in crossings.items()},
    )
    return measured


def project(rgb, annotation):
    template, basis = rig.template(
        "mira",
        {},
        refine=True,
        mandible=True,
        nasal_shape=True,
        alar_roll=True,
        smile_shape=True,
        sockets=True,
        chin_shape=True,
        incisor_contours=True,
        portrait_map=True,
        independent_cheeks=True,
    )
    neutral, poses, cam, *state = fit(template, basis, SOURCE, annotation, orbital_pixels=rgb)
    report = measure(annotation, SOURCE, template, cam, *state)
    checks = []
    for name in ("neutral", *poses):
        pair = (template, neutral) if name == "neutral" else (basis[name], poses[name])
        try:
            checks.append(geometry(pair, SOURCE))
        except ValueError as exc:
            raise UnsafePose(f"{name} pose. {exc}") from exc
    shape = dict(
        poses=len(checks),
        trianglesPerPose=checks[0]["triangles"],
        minAreaRatio=min(x["minProjectedAreaRatio"] for x in checks),
        maxAreaRatio=max(x["maxProjectedAreaRatio"] for x in checks),
        maxNeckMm=max(x["neckShiftMm"] for x in checks),
    )
    return report, lip_crossings(annotation, neutral, cam), shape


def saved_draft(name, path, info):
    ann = source.validate(source.decode(source.read_bytes(path, 131072)), info)
    data = ann.get("draft")
    if (
        ann["identity"] != name
        or ann.get("groom") != CASES[name]
        or ann["focalPixels"] != 3900
        or not isinstance(data, dict)
        or data.get("format") != "riffglass.landmark-draft/v1"
        or data.get("modelSha256") != MODEL
        or not isinstance(data.get("version"), str)
        or not isinstance(data.get("wingEvidence"), list)
        or len(data["wingEvidence"]) != 2
        or not all(type(v) is bool for v in data["wingEvidence"])
        or type(data.get("hairlinePriorCount")) is not int
        or not 0 <= data["hairlinePriorCount"] <= 29
    ):
        raise ValueError("Expected a saved draft from the pinned model at the original lens and groom")
    return ann


def case(name, model, saved, cases=FIXTURES):
    folder = cases / name
    photo = folder / f"{name}.png"
    rgb, info = source.image(source.read_bytes(photo, 32 << 20))
    start = time.process_time()
    if model:
        faces, version = detect(rgb, model)
        ann = draft(rgb, info, faces, version, identity=name, focal_pixels=3900.0, groom=CASES[name])
    else:
        ann = saved_draft(name, saved / name / "points.json", info)
    t1 = time.process_time()
    rejection = None
    try:
        report, crossings, shape = project(rgb, ann)
    except (UnsafePose, UnsafeLining) as exc:
        rejection = str(exc)
        report = crossings = shape = None
    t2 = time.process_time()
    # Deliberately defer all evaluation observations until after the fit.
    manual = source.read_bytes(
        folder / ("observations.json" if name == "dev" else "landmarks.json"), 131072
    )
    ref = source.decode(manual)
    if name == "dev":
        if (
            not isinstance(ref, dict)
            or ref.get("format") != "riffglass.portrait-observations/v1"
            or ref.get("coordinates") != ann["coordinates"]
            or any(ref.get(k) != v for k, v in ann["image"].items())
        ):
            raise ValueError("Wrong evaluation photograph")
        points = ref.get("observations")
    else:
        source.validate(ref, info)
        points = {k: v["xy"] for k, v in ref["points"].items()}
    score = compare(points, ann["points"], report, crossings)
    print(f"{name} CPU seconds  draft {t1-start:.3f}  fit and checks {t2-t1:.3f}", file=sys.stderr)
    return dict(
        sourceSha256=info["sha256"],
        manualSha256=sha256(manual).hexdigest(),
        draftVersion=ann["draft"]["version"],
        wingEvidence=ann["draft"]["wingEvidence"],
        hairlinePriorCount=ann["draft"]["hairlinePriorCount"],
        geometry=shape,
        rejected=rejection,
        **score,
    )


def main():
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    choice = cli.add_mutually_exclusive_group(required=True)
    choice.add_argument("--model", type=Path, help="run a local pinned Face Landmarker task")
    choice.add_argument(
        "--saved", type=Path, help="use saved drafts under NAME/points.json without inference"
    )
    cli.add_argument("--case", choices=CASES, action="append")
    args = cli.parse_args()
    try:
        rows = {k: case(k, args.model, args.saved) for k in args.case or CASES}
    except (OSError, RuntimeError, ValueError) as exc:
        cli.exit(1, f"Draft evaluation failed. {exc}\n")
    print(
        json.dumps(
            dict(format="riffglass.draft-check/1", modelSha256=MODEL, cases=rows), indent=2, allow_nan=False
        )
    )

    if any(row["rejected"] for row in rows.values()):
        cli.exit(1, "A geometry check rejected at least one draft. See the rejected field.\n")


if __name__ == "__main__":
    main()
