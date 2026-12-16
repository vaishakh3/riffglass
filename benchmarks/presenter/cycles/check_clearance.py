"""Verify continuous oral clearance on both display meshes of one SDK capture."""

import argparse
from pathlib import Path

import numpy as np

from bridge import Source, _transform
from clearance import MARGIN, PAD, boxes, check_pair, mesh, near, require
from crown_check import verify_arches
from face_subdivision import FaceSubdivision


ARCHES = ("OralUpper", "OralLower", "OralTongue")
SURFACES = ("Face", "Mouth")
ARCHIVE = Path(__file__).resolve().parents[1] / "source/portrait.json.gz"


def _motion(source, actor):
    """Accept only the common rigid frame and linear channels we can bound."""
    nodes = source.gltf["nodes"]
    roots = source.gltf["scenes"][source.gltf.get("scene", 0)]["nodes"]
    joints = actor.joints
    expected = ["base", "head"] if actor.name == "face" else ["head"]
    require(list(joints) == expected, "Unexpected joint order on " + actor.name)
    (root,) = [i for i in roots if nodes[i]["name"] == actor.name]
    head = joints["head"]
    require(
        all(
            sum(key in node.get("children", []) for node in nodes) == 1 and key not in roots
            for key in joints.values()
        ) and not any(root in node.get("children", []) for node in nodes),
        "Ambiguous head hierarchy",
    )
    require(nodes[root].get("children") == [next(iter(joints.values()))], "Unexpected rig hierarchy")
    require(
        "matrix" not in nodes[root] and np.array_equal(_transform(nodes[root]), np.eye(4)),
        "Unexpected root transform",
    )
    if "base" in joints:
        base = nodes[joints["base"]]
        require(
            base.get("children") == [head] and np.array_equal(_transform(base), np.eye(4))
            and np.array_equal(actor.inverse[0], np.eye(4)),
            "Unexpected neck base",
        )
    pivot = np.asarray(nodes[head]["translation"])
    bind = np.eye(4)
    bind[:3, 3] = -pivot
    require(
        "matrix" not in nodes[head] and np.all(np.asarray(nodes[head].get("scale", 1)) == 1)
        and np.array_equal(actor.inverse[-1], bind),
        "Head joint and inverse bind disagree",
    )
    allowed = {root: "translation", head: "rotation", actor.index: "weights"}
    motion = {}
    for target, values in source.tracks:
        key = target.get("node")
        if key not in allowed and key not in joints.values():
            continue
        path = target["path"]
        require(allowed.get(key) == path and path not in motion, "Unexpected animation channel")
        require(np.isfinite(values).all(), "Non-finite animation data")
        motion[path] = values
    require(set(motion) == set(allowed.values()), "Incomplete presenter motion")
    require(
        motion["weights"].shape == (len(source.grid), len(actor.shapes))
        and len(set(actor.shapes)) == len(actor.shapes),
        "Missing or repeated shape keys",
    )
    return pivot, motion


def _pose_bases(source):
    face, oral = source.actors["face"], source.actors["oral"]
    pivot, motion = _motion(source, face)
    origin, dental = _motion(source, oral)
    require(
        np.array_equal(pivot, origin)
        and all(np.array_equal(motion[k], dental[k]) for k in ("rotation", "translation"))
        and np.all(oral.shares[0] == 1),
        "Oral and face rigs must share their rigid motion",
    )
    require(
        set(oral.shapes) == {"open", "smile", "wide", "round", "seal"}
        and set(oral.shapes).issubset(face.shapes), "Missing oral shapes",
    )
    tracks = motion["weights"]
    columns = [face.shapes.index(key) for key in oral.shapes]
    require(np.array_equal(tracks[:, columns], dental["weights"]), "Mismatched face and jaw tracks")
    weights = np.column_stack((np.ones(len(tracks)), tracks))

    # Undo the shared rigid transform. Every shortest-arc interpolation stays
    # in this spherical cap because all consecutive quaternions are on the
    # same hemisphere. Its angular extent bounds the residual neck motion.
    rotations = motion["rotation"]
    lengths = np.linalg.norm(rotations, axis=1)
    require(np.allclose(lengths, 1, rtol=1e-6), "Invalid head quaternions")
    q = rotations / lengths[:, None]
    require((np.sum(q[:-1] * q[1:], axis=1) > 0).all(), "Discontinuous head rotation")
    mean = q.mean(0)
    require(np.linalg.norm(mean) > 0, "Ambiguous mean rotation")
    mean /= np.linalg.norm(mean)
    least = (q @ mean).min()
    require(least > 0, "Head motion exceeds the enclosing cap")
    rotation_bound = 2 * np.sqrt(max(0, 1 - least**2))
    change = _transform({"rotation": mean})[:3, :3] - np.eye(3)
    base, head = [share.astype(float)[:, 0] for share in face.shares]
    require(np.all((base >= 0) & (head >= 0)), "Negative skin weight")
    coeff = np.stack([face.vertices] + [dp for dp, _ in face.deltas], axis=1).astype(float)
    coeff[:, 0] -= pivot
    reach = np.linalg.norm(np.abs(coeff).transpose(0, 2, 1) @ np.abs(weights).max(0), axis=1)
    offset = np.linalg.norm(motion["translation"] + pivot, axis=1).max()
    # Include the small rounding residual of normalized glTF skin weights.
    uncertainty = base * reach * rotation_bound + np.abs(base + head - 1) * (reach + offset)
    coeff += (coeff @ change) * base[:, None, None]
    coeff[:, 0] += pivot

    teeth = np.zeros((len(oral.vertices), len(face.shapes) + 1, 3))
    teeth[:, 0] = oral.vertices
    for column, (delta, _) in zip(columns, oral.deltas, strict=True):
        teeth[:, column + 1] = delta
    return weights, coeff * 1000, uncertainty * 1000, teeth * 1000


def _surfaces(face, positions, uncertainty, detail=None):
    if detail is not None:
        # The Catmull-Clark stencils are convex for these valences. Therefore
        # the same stencil on vertex radii encloses the subdivided surface.
        require(
            all(((w >= 0) & (w <= 1)).all() for w in (
                detail.vertex_weight, detail.face_weight, detail.edge_weight
            )) and (2 * detail.vertex_weight <= detail.valence).all(),
            "Cannot propagate bounds through a negative subdivision stencil",
        )
        positions = np.stack([detail.evaluate(p) for p in positions.transpose(1, 0, 2)], axis=1)
        uncertainty = detail.evaluate(uncertainty[:, None])[:, 0]
    out = {}
    for slot, part in enumerate(face.parts):
        if part.name in SURFACES:
            faces = part.faces if detail is None else detail.faces[detail.slots == slot]
            out[part.name] = mesh(positions, faces, uncertainty + PAD)
    require(set(out) == set(SURFACES), "Missing lip or mouth surface")
    return out


def verify(source):
    face, oral = source.actors["face"], source.actors["oral"]
    weights, coeff, uncertainty, teeth = _pose_bases(source)
    require(tuple(part.name for part in oral.parts) == ARCHES, "Unexpected oral mesh parts")
    print(f"{len(weights)} motion keys, {len(weights) - 1} intervals at {MARGIN} mm", flush=True)
    verify_arches(oral, teeth, weights)
    arches = {part.name: mesh(teeth, part.faces, np.full(len(teeth), PAD)) for part in oral.parts}
    oral_bounds = {k: boxes(m, weights) for k, m in arches.items()}

    def inspect(stage, name, model, bound, targets):
        for target in targets:
            pairs = near(bound, oral_bounds[target], MARGIN)
            witness = check_pair(model, arches[target], pairs, weights)
            if witness:
                key, first, second = witness
                times = source.grid[key : key + 2]
                raise ValueError(
                    f"{stage} {name}[{first}] and {target}[{second}] unresolved "
                    f"over key interval {key} ({times[0]:.7f}..{times[-1]:.7f} s)"
                )
            print(stage, name, target, len(pairs), "pairs cleared", flush=True)

    # The oral meshes are identical on both paths. Face and Mouth share a
    # seam and are never compared to one another.
    for i, name in enumerate(ARCHES):
        inspect("both", name, arches[name], oral_bounds[name], ARCHES[i + 1 :])
    detail = FaceSubdivision(face, ARCHIVE, brows=source.actors.get("brows"))
    for label, surface in (("native", None), ("subdivided", detail)):
        models = _surfaces(face, coeff, uncertainty, surface)
        for name, model in models.items():
            inspect(label, name, model, boxes(model, weights), ARCHES)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path, help="SDK stream from sample.mjs")
    args = parser.parse_args()
    with np.errstate(invalid="raise", over="raise", divide="raise"):
        verify(Source(args.capture.read_bytes()))


if __name__ == "__main__":
    main()
