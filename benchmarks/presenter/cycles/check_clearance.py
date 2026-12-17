"""Verify continuous oral clearance on both display meshes of one SDK capture."""

import argparse
from pathlib import Path

import numpy as np

from bridge import Source, _transform
from clearance import MARGIN, PAD, boxes, check_pair, mesh, near, require
from crown_check import _distance, verify_arches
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
    child = "lip" if actor.name == "face" else "tongue"
    if child in joints:
        expected.append(child)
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
        and np.array_equal(actor.inverse[expected.index("head")], bind),
        "Head joint and inverse bind disagree",
    )
    allowed = {root: "translation", head: "rotation", actor.index: "weights"}
    if child in joints:
        tip = nodes[joints[child]]
        hinge = actor.inverse[-1]
        require(
            nodes[head].get("children") == [joints[child]] and not tip.get("children")
            and "matrix" not in tip and np.all(np.asarray(tip.get("scale", 1)) == 1)
            and np.array_equal(hinge[:, :3], np.eye(4)[:, :3]) and hinge[3, 3] == 1,
            f"Expected a rigid {child} child of the head",
        )
        allowed[joints[child]] = "pitch"
    motion = {}
    for target, values in source.tracks:
        key = target.get("node")
        if key not in allowed and key not in joints.values():
            continue
        path = target["path"]
        if child in joints and key == joints[child]:
            require(path == "rotation", f"Expected {child} rotation")
            path = "pitch"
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


def _hinge(weights, coeff, shares, rotations, pivot, offset):
    """Enclose a pitch hinge on the linear skin in the rotating head frame.

    Coefficients and pivot use metres. Append sine and cos-minus-one times
    each weight, so all keys are exact without increasing the runtime rig.
    For an interval with angular step h and point p linear in normalized
    time, the rotation's second derivative has norm <= h² |p| + 2 h |dp|.
    Linear interpolation deviates by at most one eighth of this maximum.
    """
    require(
        rotations.shape == (len(weights), 4)
        and np.all(rotations[:, 1:3] == 0) and np.all(rotations[:, 3] > .95)
        and np.allclose(np.linalg.norm(rotations, axis=1), 1, rtol=1e-6),
        "Expected small normalized pitch quaternions",
    )
    angle = 2 * np.arctan2(rotations[:, 0], rotations[:, 3])
    points = coeff.copy()
    points[:, 0] -= pivot
    points *= shares[:, None, None]
    points[:, :, 0] = 0
    sine = points[:, :, [0, 2, 1]].copy()
    sine[:, :, 1] *= -1
    # A bind offset rounded differently from its two translations is
    # constant in this coordinate system.
    coeff = coeff.copy()
    coeff[:, 0] += shares[:, None] * offset
    effective = np.concatenate((
        weights, np.sin(angle[:, None]) * weights, (np.cos(angle[:, None]) - 1) * weights,
    ), axis=1)
    bound = np.zeros(len(coeff))
    ids = np.flatnonzero(shares)
    require(len(ids), "Expected nonzero child weights")
    for i in np.flatnonzero(np.diff(angle)):
        a, b = np.einsum("tk,vkc->tvc", weights[i:i + 2], points[ids])
        h = abs(angle[i + 1] - angle[i])
        reach = np.maximum(np.linalg.norm(a, axis=1), np.linalg.norm(b, axis=1))
        bend = (h**2 * reach + 2 * h * np.linalg.norm(b - a, axis=1)) / 8
        # Near-identical quaternion keys may use normalized lerp. Its angle
        # rate lies between 2 sin(h/2) and 4 tan(h/4), for unit endpoints.
        # Cover the GLB normalization error as well as this small deviation.
        bend += (h**3 / 12 + 4e-6) * reach
        bound[ids] = np.maximum(bound[ids], bend)
    return effective, np.concatenate((coeff, sine, points), axis=1), bound


def _pair(weights, face, oral):
    """Use one set of shape columns, then disjoint lip and tongue pitch columns.

    Each entry is a (key grid, basis, error) triple from _hinge, or the
    original key grid and basis for an actor without a child.
    """
    columns = weights.shape[1]
    fw, skin, ferr = face
    ow, teeth, oerr = oral
    require(np.array_equal(fw[:, :columns], weights) and np.array_equal(ow[:, :columns], weights),
            "Pitch altered the shared shape columns")
    if ow.shape[1] > columns:
        skin = np.pad(skin, ((0, 0), (0, ow.shape[1] - columns), (0, 0)))
    if fw.shape[1] > columns:
        empty = np.zeros((len(teeth), fw.shape[1] - columns, 3))
        teeth = np.concatenate((teeth[:, :columns], empty, teeth[:, columns:]), axis=1)
    keys = np.column_stack((fw, ow[:, columns:]))
    return keys, skin * 1000, ferr * 1000, teeth * 1000, oerr * 1000


def _pose_bases(source, section=None):
    face, oral = source.actors["face"], source.actors["oral"]
    pivot, motion = _motion(source, face)
    origin, dental = _motion(source, oral)
    require(
        np.array_equal(pivot, origin)
        and all(np.array_equal(motion[k], dental[k]) for k in ("rotation", "translation")),
        "Oral and face rigs must share their rigid motion",
    )
    require(
        set(oral.shapes) == {"open", "smile", "wide", "round", "seal"}
        and set(oral.shapes).issubset(face.shapes), "Missing oral shapes",
    )
    if section is not None:
        motion = {k: v[section] for k, v in motion.items()}
        dental = {k: v[section] for k, v in dental.items()}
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
    base, head, *lip = [share.astype(float)[:, 0] for share in face.shares]
    if lip:
        require(np.all(lip[0] >= 0) and not np.any(base * lip[0]), "Lip must follow the rigid head")
        head += lip[0]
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

    def child(actor, name, model, shares, keys, error):
        if name not in actor.joints:
            return weights, model, error
        hinge = -actor.inverse[-1, :3, 3].astype(float)
        local = source.gltf["nodes"][actor.joints[name]]["translation"]
        offset = pivot + np.asarray(local) - hinge
        require(np.linalg.norm(offset) < 1e-6, f"Inconsistent {name} bind offset")
        grid, expanded, bend = _hinge(weights, model, shares[0], keys["pitch"], hinge, offset)
        return grid, expanded, error + bend

    skull, *blade = [share.astype(float)[:, 0] for share in oral.shares]
    residual = np.zeros(len(teeth))
    rigid = np.ones(len(teeth), dtype=bool)
    if blade:
        (tongue,) = [part for part in oral.parts if part.name == "OralTongue"]
        support = np.zeros(len(teeth), dtype=bool)
        support[tongue.faces] = True
        require(all(not np.any(blade[0][p.faces]) for p in oral.parts if p is not tongue)
                and not np.any(blade[0][~support]), "Tongue influences the arch")
        require(np.all((skull >= 0) & (blade[0] >= 0)), "Negative oral skin weight")
        residual = np.abs(skull + blade[0] - 1)
        require(np.all(residual <= 1e-6), "Unnormalized tongue influence")
        rigid = blade[0] == 0
        basis = teeth.copy()
        basis[:, 0] -= pivot
        reach = np.linalg.norm(np.abs(basis).transpose(0, 2, 1) @ np.abs(weights).max(0), axis=1)
        residual *= reach + offset
    require(np.all(skull[rigid] == 1), "Loose oral binding")
    return _pair(
        weights, child(face, "lip", coeff, lip, motion, uncertainty),
        child(oral, "tongue", teeth, blade, dental, residual),
    )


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


def _contact(source):
    """Minimum gap at displayed F/V poses after proving separation.

    Vertices on the weighted lower lip are rigidly attached to the head
    before applying the corrective pitch. Include their one-ring support.
    Compare against the same frame with only the lip rotation taken out.
    """
    face, oral = source.actors["face"], source.actors["oral"]
    move = face.shares[2][:, 0] > 0
    triangles = np.vstack([p.faces for p in face.parts if p.name in SURFACES])
    lip = triangles[move[triangles].any(axis=1)]
    require(len(lip) and move[np.unique(lip)].sum() == move.sum(), "Unexpected lip weights")
    (upper,) = [p.faces for p in oral.parts if p.name == "OralUpper"]
    (track,) = [values for target, values in source.tracks if target.get("node") == face.joints["lip"]]
    frames = np.searchsorted(source.grid, np.asarray(np.arange(source.frames) / source.fps, dtype="<f4"))

    def normals(points):
        a, b, c = points[lip].transpose(1, 0, 2)
        return np.cross(b - a, c - a)

    def bounds(t):
        return t.min(axis=1), t.max(axis=1)

    rows = {}
    for i in np.flatnonzero(track[frames, 0]):
        pose = source.at(i).poses
        current = pose["face"]
        head = current.joints["head"] @ face.inverse[1]
        rest = face.vertices.astype(float)
        for weight, (delta, _) in zip(current.weights.values(), face.deltas, strict=True):
            rest += weight * delta
        before = current.vertices.copy()
        before[move] = rest[move] @ head[:3, :3].T + head[:3, 3]
        after = current.vertices
        n0, n1 = normals(before), normals(after)
        require((np.sum(n0 * n1, axis=1) > 0).all(), f"Reversed lip at frame {i}")
        teeth = pose["oral"].vertices[upper] * 1000
        shell = after[lip] * 1000
        # The full sweep has already proved that these triangles are
        # separate. The distance routine needs only pairs inside this box.
        pairs = near(bounds(shell), bounds(teeth), 1.0)
        gap = np.inf
        for start in range(0, len(pairs), 1024):
            a, b = pairs[start:start + 1024].T
            gap = min(gap, _distance(shell[a], teeth[b]))
        require(gap <= 1, f"Lower lip too far from the upper teeth on frame {i}")
        rows[int(i)] = round(float(gap), 4)
    require(rows, "Lip child without a displayed correction")
    return rows


def _recheck_pairs(count, pairs, section, *, width=64):
    """Retest the original conservative candidate set on overlapping key windows."""
    require(count >= 2 and width >= 1, "Invalid clearance window")
    for start in range(0, count - 1, width):
        # Adjacent sections share their endpoint. An excursion across a window
        # boundary must not disappear from the sweep.
        end = min(start + width, count - 1)
        first, second, keys = section(slice(start, end + 1))
        require(len(keys) == end + 1 - start, "Incomplete clearance window")
        hit = check_pair(first, second, pairs, keys)
        if hit:
            return hit._replace(key=hit.key + start)
    return None


def _recheck_skin(source, name, target, detail, pairs):
    # Deep points of the mouth lining are partly bound to the torso. A cap
    # over the entire head turn can enclose more of the tongue than the actual
    # surface. Bound those same pairs over shorter arcs with identical padding.
    face = source.actors["face"]
    (part,) = [p for p in source.actors["oral"].parts if p.name == target]

    def section(indices):
        keys, positions, radii, teeth, error = _pose_bases(source, indices)
        skin = _surfaces(face, positions, radii, detail)[name]
        return skin, mesh(teeth, part.faces, error + PAD), keys

    return _recheck_pairs(len(source.grid), pairs, section)


def verify(source):
    face, oral = source.actors["face"], source.actors["oral"]
    weights, coeff, uncertainty, teeth, oral_error = _pose_bases(source)
    require(tuple(part.name for part in oral.parts) == ARCHES, "Unexpected oral mesh parts")
    print(f"{len(weights)} motion keys, {len(weights) - 1} intervals at {MARGIN} mm", flush=True)
    verify_arches(oral, teeth, weights)
    arches = {part.name: mesh(teeth, part.faces, oral_error + PAD) for part in oral.parts}
    oral_bounds = {k: boxes(m, weights) for k, m in arches.items()}

    def inspect(stage, name, model, bound, targets, subdivision=None):
        for target in targets:
            pairs = near(bound, oral_bounds[target], MARGIN)
            witness = check_pair(model, arches[target], pairs, weights)
            if witness and name in SURFACES:
                print(stage, name, target, "checking shorter head rotation arcs", flush=True)
                witness = _recheck_skin(source, name, target, subdivision, pairs)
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
            inspect(label, name, model, boxes(model, weights), ARCHES, surface)
    if "lip" in face.joints:
        print("Native lower lip to upper arch at frame starts (mm)", _contact(source), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path, help="SDK stream from sample.mjs")
    args = parser.parse_args()
    with np.errstate(invalid="raise", over="raise", divide="raise"):
        verify(Source(args.capture.read_bytes()))


if __name__ == "__main__":
    main()
