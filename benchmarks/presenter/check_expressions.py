"""Reproduce a synthetic track and compare two SDK takes of the same performance."""

import argparse
from hashlib import sha256
import json
from math import pi, sin
from pathlib import Path

SENTINEL = "DO_NOT_PUBLISH_COEFFICIENT_DATA"


def fixture(cache, speech, output):
    """For the fictional Mara exercise only. No person's motion is sampled."""
    from build import validate_speech
    from portrait.asset import manifest

    identity = manifest(cache, "mara")
    timing = json.loads((speech / "speech.json").read_bytes())
    validate_speech(speech / "speech.wav", timing)
    samples = []
    for i in range(151):
        t = i / 30
        brow = 0.30 - 0.27 * sin(pi * (t + 0.45))
        smile = 0.17 + 0.13 * sin(pi * t)
        jaw = 0.11 - 0.09 * sin(3 * pi * t)
        samples.append(dict(time=t, weights=[brow, smile, smile * 0.75, jaw, -i]))
    raw = json.dumps(
        dict(
            names=["browInnerUp", "mouthSmileLeft", "mouthSmileRight", "jawOpen", "unused"],
            metadata=dict(
                fps=30, sourceModel="synthetic@1", audioSha256=timing["sha256"], private=SENTINEL
            ),
            frames=samples,
        )
    ).encode()
    spec = dict(
        format="riffglass.expression-map/v1",
        rig="portrait:" + identity["sha256"],
        sourceSha256=sha256(raw).hexdigest(),
        mix=0.18,
        calibration={
            "brow": [["browInnerUp"], 0, 1, 0.9],
            "smile": [["mouthSmileLeft", "mouthSmileRight"], 0, 1, 0.65],
            "open": [["jawOpen"], 0, 1, 0.6],
        },
    )
    output.mkdir()
    (output / "track.json").write_bytes(raw)
    (output / "map.json").write_text(json.dumps(spec), encoding="utf-8")


def compare(control, baseline, project, capture):
    import numpy as np
    from cycles.bridge import Source
    from sequence import _project

    def load(folder, stream):
        proof, perf, *_ = _project(folder)
        with stream.open("rb") as raw:
            if json.loads(raw.readline(4096))["take"] != proof["take"]:
                raise ValueError("SDK stream and take differ")
        return proof, perf, Source(stream.read_bytes())

    before, old, original = load(control, baseline)
    after, new, edited = load(project, capture)
    if not before.get("identitySha256") or "expressions" in old or "expressions" not in new:
        raise ValueError("Compare a fitted control with an expression take")
    for name in (
        "performer",
        "geometry",
        "audioSha256",
        "alignmentSha256",
        "mediaSha256",
        "identitySha256",
    ):
        if before[name] != after[name]:
            raise ValueError("Mismatched " + name)
    for name in (
        "closedLipFrames",
        "fullBlinkFrames",
        "camera",
        "delivery",
        "shortVowels",
        "lipTimingMs",
        "attitude",
    ):
        if old.get(name) != new.get(name):
            raise ValueError("Mismatched " + name)
    for name in ("labiodental", "tongueLift"):
        if (name in old) != (name in new):
            raise ValueError("Mismatched " + name)
    if (original.frames, original.fps) != (120, 24) or (edited.frames, edited.fps) != (120, 24):
        raise ValueError("Expected 120 frames at 24 fps")

    distances, weights = {}, {}
    for i in range(original.frames):
        a, b = original.at(i), edited.at(i)
        if not np.array_equal(a.camera, b.camera) or a.poses.keys() != b.poses.keys():
            raise ValueError(f"Camera or parts differ at frame {i}")
        for name, pose in a.poses.items():
            other = b.poses[name]
            if pose.vertices.shape != other.vertices.shape or pose.weights.keys() != other.weights.keys():
                raise ValueError(f"Rig changed on {name}")
            delta = 1000 * np.linalg.norm(pose.vertices - other.vertices, axis=1).max()
            if not np.isfinite(delta) or (name in ("hair", "eyes", "outfit") and delta):
                raise ValueError(f"Unexpected movement on {name}")
            distances[name] = max(distances.get(name, 0), float(delta))
            for key, value in pose.weights.items():
                shift = abs(float(value) - float(other.weights[key]))
                if not np.isfinite(shift):
                    raise ValueError(f"Nonfinite weight on {key}")
                weights[key] = max(weights.get(key, 0), shift)

    changed = {k for k, delta in weights.items() if delta}
    if changed != set(new["expressions"]["mapping"]) or distances.get("face", 0) <= 0:
        raise ValueError("Expected every mapped channel to move and other weights to stay fixed")
    return dict(frames=original.frames, maxDisplacementMm=distances, maxWeightChange=weights)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest="command", required=True)
    example = commands.add_parser("fixture", help="write synthetic coefficients and calibration")
    example.add_argument("identity", type=Path)
    example.add_argument("speech", type=Path)
    example.add_argument("output", type=Path)
    audit = commands.add_parser("compare", help="compare corresponding SDK frames")
    audit.add_argument("control", type=Path)
    audit.add_argument("baseline", type=Path)
    audit.add_argument("project", type=Path)
    audit.add_argument("capture", type=Path)
    args = cli.parse_args()
    if args.command == "fixture":
        fixture(args.identity, args.speech, args.output)
    else:
        print(json.dumps(compare(args.control, args.baseline, args.project, args.capture), indent=2))
