"""Bake the nine-shape Mira face and independent lids for main.rg."""

import argparse
import json
from pathlib import Path
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from affect import split_smile
from complexion import face
from eyes import eyes
from head import SOURCE, deform, expressions, neutral
from lid_weights import lid_closure
from meshfile import glb


def wink():
    head = neutral()
    poses = split_smile(head, expressions(head), SOURCE)
    closed = poses.pop("blink")
    # Left and right refer to the actor. The donor deltas have disjoint support.
    closure = dict(lid_closure(blink=True))
    for side in ("right", "left"):
        key = f"eye-{side}-closure"
        poses["blink" + side.title()] = deform(head, (key, closure[key]))
    for i, point in head.items():
        resting, moving = ("blinkLeft", "blinkRight") if point[0] < 0 else ("blinkRight", "blinkLeft")
        if not np.array_equal(poses[resting][i], point) or not np.array_equal(poses[moving][i], closed[i]):
            raise ValueError("The two lid targets no longer reproduce the stock blink")

    parts = face(head, poses)
    # Attach each globe, reflection and lash strip to its own side's control.
    for part in eyes(head, closed, poses["cheek"], lift="cheek"):
        side = {"L": "Left", "R": "Right"}[part["name"][-1]]
        for table in ("poses", "poseNormals"):
            values = part.get(table, {})
            if "blink" in values:
                values["blink" + side] = values.pop("blink")
        parts.append(part)
    if list(parts[0]["poses"])[7:] != ["blinkRight", "blinkLeft"]:
        raise ValueError("Expected blinkRight and blinkLeft as face targets eight and nine")
    return glb(parts)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    out = parser.parse_args().out
    out.mkdir(parents=True)
    model = wink()
    version = json.loads((HERE.parents[2] / "package.json").read_text())["version"]
    (out / "face.glb").write_bytes(model)
    (out / "main.rg").write_bytes((HERE / "main.rg").read_bytes())
    files = {
        "riffglass.json": dict(name="Wink", format=1, entry="main.rg"),
        "riffglass.lock.json": dict(format=1, toolchain=version, dependencies=[]),
    }
    for name, data in files.items():
        (out / name).write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
