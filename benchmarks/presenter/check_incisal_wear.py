"""Depth-test matched portrait captures with only the dental profile changed."""

import argparse
from hashlib import sha256
import json
from pathlib import Path

import numpy as np

from check_lip_timing import GUM, LOWER, SIZE, TONGUE, UPPER, single_exposure, trace
from cycles.enamel import _shells
from portrait.asset import _triangles, canonical, manifest
from timing import Mesh, digest, require
from validate_portrait import audit


def same_except_teeth(a, b):
    """Hold the original actor, fit, materials and five other mesh files fixed."""
    left, right = dict(a), dict(b)
    require("dentalProfile" not in left, "Expected the stock oral geometry first")
    require(right.pop("dentalProfile", None) == "incisal-wear/v1", "Missing incisal wear trial")
    require(left.pop("sha256") != right.pop("sha256"), "Repeated identity hash")
    first, second = dict(left.pop("models")), dict(right.pop("models"))
    require(first.pop("oral")["sha256"] != second.pop("oral")["sha256"], "Same oral mesh")
    require(first == second and left == right, "Changed an input outside the oral mesh")


def fixed_mouth(path):
    """Hash everything outside the affected crowns in our generated oral GLB."""
    model = Mesh(path)
    # Include the glTF texture assignments, node transforms and default weights.
    # Accessor bounds follow changed positions. Hash the arrays separately.
    h = sha256(canonical({k: v for k, v in model.d.items() if k != "accessors"}))
    for image in model.d.get("images", []):
        view = model.d["bufferViews"][image["bufferView"]]
        start = model.base + view.get("byteOffset", 0)
        h.update(model.buf[start : start + view["byteLength"]])
    for name in sorted(model.meshes):
        part = model.meshes[name]
        (prim,) = part["primitives"]
        n = len(model.attr(name))
        faces = _triangles(model, name, n)
        h.update(faces)
        fixed = np.ones(n, dtype=bool)
        if name != "OralTongue":
            x = model.attr(name)[:, 0]
            groups = list(_shells(faces))
            gum = max(groups, key=lambda ids: np.ptp(x[ids]))
            crowns = sorted((g for g in groups if g is not gum), key=lambda ids: x[ids].mean())
            require(len(crowns) == 8 and np.ptp(x[gum]) > 0.03, "Unexpected arch")
            require(all(len(g) == 242 for g in crowns), "Unexpected crown topology")
            changed = crowns[2:6] if name == "OralUpper" else crowns[1:7]
            fixed[np.concatenate(changed)] = False
        for attrs in (prim["attributes"], *prim.get("targets", [])):
            for key, index in sorted(attrs.items()):
                h.update(key.encode())
                values = model.read(index)
                # Native cavity UVs and normals follow changed crown positions.
                h.update(np.ascontiguousarray(values if key == "COLOR_0" else values[fixed]))
    return h.hexdigest()


def coverage(images, seals):
    require(len(images) == 120, "Expected one sample per displayed frame")
    counts = {
        name: [int(np.count_nonzero(image == label)) for image in images]
        for name, label in (("upper", UPPER), ("lower", LOWER), ("tongue", TONGUE), ("gum", GUM))
    }
    total = np.add(counts["upper"], counts["lower"])
    interior = total + counts["tongue"] + counts["gum"]
    require(all(interior[i] == 0 for i in seals), "Oral anatomy visible during a lip seal")
    return {
        "samples": counts,
        "totals": {name: sum(row) for name, row in counts.items()},
        "singleExposure": single_exposure(total),
        "lowerOnlyTrackSingles": single_exposure(counts["lower"]),
    }


def read_take(folder, project, capture):
    item = audit(project, capture, folder)
    actor = manifest(folder, item["identity"]["id"])
    fields, frames = trace(project, capture)
    seals = item["performance"]["seals"]
    require(all(fields["gapMm"][i] <= 0 for i in seals), "Open lips at a seal")
    report = coverage(frames, seals)
    report.update(
        take=item["take"],
        identity=actor["sha256"],
        capture=digest(capture),
        oral=item["models"]["oral"],
    )
    kept = {
        key: item[key]
        for key in (
            "performer",
            "camera",
            "guidesSha256",
            "line",
            "alignmentSha256",
            "stereoPcmSha256",
            "performance",
        )
    }
    kept["program"] = digest(project / "main.rg")
    kept["fixedMouth"] = fixed_mouth(project / "oral.glb")
    return actor, report, kept


def tooth_motion(stock_glb, trial_glb):
    """Measure actual changes to the static tooth positions in millimetres."""
    first, second = Mesh(stock_glb), Mesh(trial_glb)
    result = {}
    for name, cap in (("OralUpper", 0.36), ("OralLower", 1.35)):
        delta = 1000 * (second.attr(name).astype(float) - first.attr(name))
        shift = np.linalg.norm(delta, axis=1)
        peak = float(shift.max())
        require(0 < peak <= cap, "Absent or excessive wear on " + name)
        result[name] = dict(movedVertices=int(np.count_nonzero(shift)), maxMm=peak)
    return result


def compare(stock, trial):
    a, before, controls = read_take(*stock)
    b, after, edited = read_take(*trial)
    same_except_teeth(a, b)
    require(controls == edited, "Changed mouth support, direction, performance or recording")
    extra = set(after["singleExposure"]) - set(before["singleExposure"])
    require(not extra, f"New isolated crown exposures on frames {sorted(extra)}")
    return {
        "schema": "presenter.incisal-wear/1",
        "samplingGrid": SIZE,
        "actor": a["id"],
        "crownChanges": tooth_motion(stock[1] / "oral.glb", trial[1] / "oral.glb"),
        "line": controls["line"],
        "program": controls["program"],
        "fixedMouth": controls["fixedMouth"],
        "alignmentSha256": controls["alignmentSha256"],
        "stereoPcmSha256": controls["stereoPcmSha256"],
        "seals": controls["performance"]["seals"],
        "stock": before,
        "trial": after,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    for name in ("stock", "trial"):
        parser.add_argument(
            "--" + name, type=Path, nargs=3, required=True, metavar=("IDENTITY", "PROJECT", "CAPTURE")
        )
    args = parser.parse_args()
    try:
        print(json.dumps(compare(args.stock, args.trial), indent=2, allow_nan=False))
    except (OSError, ValueError) as exc:
        parser.exit(1, f"Comparison failed. {exc}\n")


if __name__ == "__main__":
    main()
