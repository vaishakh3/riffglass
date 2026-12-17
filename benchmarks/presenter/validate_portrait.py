"""Audit the baked, independent-cheek rig without running the fitter or a renderer.

python3 validate_portrait.py A/project B/project --identity identity \
    --capture a540.bin --other-capture b540.bin
Omit the second project to inspect one take, including the two stock characters.
Captures are motion-key streams from cycles/take.mjs, not rendered images.
"""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import random
import re

import numpy as np

import sequence
import timing
from cast import eye_lifts, iris_scale, lid_folds, lower_crease
from timing import require


MOUTH = {"open", "wide", "round", "seal", "smile"}
FACE = MOUTH | {"blink", "brow", "cheek"}
ALL = FACE | {"look", "up", "inhale"}
REGIONS = dict(Face=["skin"], Neck=["neck"], Socket=["r-eye", "l-eye"], Mouth=["mouth"])
STATIONARY = {"OutfitNeck", "OutfitStandL", "OutfitStandR"}


def expected(name):
    if name.startswith("Outfit"):
        return {"inhale"}
    if re.fullmatch(r"Eye(Catch)?[LR]", name):
        return {"up", "blink", "look"}
    if re.fullmatch(r"Eye(Upper|Lower)[LR]", name):
        return {"blink", "cheek"}
    return dict(
        Face=FACE, Neck={"open", "smile", "cheek"}, Socket={"open", "wide", "round", "blink", "cheek"},
        Mouth=MOUTH, OralTongue=MOUTH, OralLower={"open", "smile"}, OralUpper=set(),
        Brows={"brow"}, HairSections=set(), HairWisps=set(),
    )[name]


def inspect_targets(name, base, targets):
    """A split part can be static even when the whole actor's channel moves."""
    require(set(targets) == expected(name), "Wrong target list on " + name)
    seen, active = {}, {}
    for key, attrs in targets.items():
        label = name + "." + key
        require({"POSITION", "NORMAL"} <= attrs.keys(), "Missing vector field on " + label)
        for value in attrs.values():
            require(value.shape == base.shape and np.isfinite(value).all(), "Bad vectors on " + label)
        delta = attrs["POSITION"].astype(float)
        peak = 1000 * np.linalg.norm(delta, axis=1).max()
        if peak == 0:
            if label == "Socket.blink":
                require(np.any(attrs["NORMAL"]), "Missing socket normal motion")
            else:
                require(name in STATIONARY and not any(map(np.any, attrs.values())), "Inert " + label)
            continue
        unit = delta.ravel() / np.linalg.norm(delta)
        for other, vector in seen.items():
            require(abs(unit @ vector) < 0.999999, f"Duplicate {label} and {other}")
        seen[key] = unit
        active[key] = peak
    return active


def inspect_part(name, key, base, delta):
    """Use movement-weighted centroids, not inactive hair, teeth or rim vertices."""
    weight = np.sum(delta * delta, axis=1)
    x, y, z = np.average(1000 * base, axis=0, weights=weight)
    dx, dy, dz = np.average(1000 * delta, axis=0, weights=weight)
    if name.startswith("Eye"):
        region = 699 < y < 756 and 90 < z and 8 < x * (1 if name.endswith("L") else -1) < 57
        if "Upper" in name:
            motion = dy < -3 if key == "blink" else abs(dy) < 1
        elif "Lower" in name:
            motion = dy > 0.2 if key == "cheek" else dy < 0
        else:
            motion = {"look": dx > 0.5, "up": dy > 0.5, "blink": dz < -0.2}[key]
    elif name == "Brows":
        region, motion = 728 < y < 775 and z > 95, dy > 1
    elif name.startswith("Outfit"):
        region, motion = y < 585, dy > 0
    elif name == "Socket":
        region, motion = 690 < y < 756 and z > 90, True
    elif name == "Neck":
        region, motion = 590 < y < 700 and z < 110, key != "open" or dy < -1
    elif name == "Mouth":
        region = 635 < y < 695 and z > 95
        motion = {
            "open": dy < -3, "smile": dy > 3, "wide": dz < -0.5 and 0 < dy < 3,
            "round": dz > 1, "seal": dy > 0 and abs(dz) < 0.5,
        }[key]
    else:  # Lower teeth and tongue
        region = 635 < y < 695 and z > 85
        motion = {
            "open": dy < -3, "smile": abs(dy) < 2 and dz < 0,
            "round": dy < -0.1 and dz < -0.1, "seal": dy > 0, "wide": dy > 0,
        }[key]
    require(region and motion, f"Misplaced deformation {name}.{key}")


def inspect_face(base, deltas, ids, seams):
    """Regions follow the actual eyes and lip seam. Coordinates and deltas are in mm."""
    x, y, z = base.T
    lips = [ids[521], ids[524]]
    corners = [ids[i] for i in (424, 436, 7184, 7196)]
    lip_y = y[lips].mean()
    eye_y = y[seams].mean()
    oral = (abs(x) < 48) & (z > 95) & (abs(y - lip_y) < 27)
    lid = (abs(x) < 60) & (z > 86) & (abs(y - eye_y) < 14)
    brow = (abs(x) < 60) & (z > 85) & (y - eye_y > 7) & (y - eye_y < 38)
    cheek = (abs(x) > 6) & (z > 100) & (abs(y - (eye_y + lip_y) / 2) < 26)
    fields = dict(blink=lid, cheek=cheek, brow=brow)
    support = {}
    for key, d in deltas.items():
        e = np.sum(d * d, axis=1)
        ratio = e[fields.get(key, oral)].sum() / e.sum()
        require(ratio > (0.55 if key == "open" else 0.8), "Wrong facial region for " + key)
        require(0.12 < e[x < 0].sum() / e.sum() < 0.88, "One-sided " + key)
        support[key] = round(float(ratio), 4)
        gap = d[lips[0], 1] - d[lips[1], 1]
        horizontal = np.sign(x[corners]) * d[corners, 0]
        vertical = d[corners, 1]
        lids = d[seams, 1].mean(axis=2)
        good = {
            "open": gap > 8 and vertical.max() < -2,
            "wide": horizontal.min() > 0.5 and abs(gap) < 3,
            "round": horizontal.max() < -1 and d[corners, 2].min() > 2,
            "seal": gap < -0.1,
            "smile": vertical.min() > 3 and gap > 3,
            "blink": np.all(lids[:, 0] < lids[:, 1] - 2),
            "cheek": np.all(lids[:, 1] > 0.1),
            "brow": d[brow, 1].max(initial=0) > 1,
        }
        require(good[key], "Wrong deformation direction for " + key)
    return support


def head_digest(parts, source):
    # Collapse only UV duplicates with equal positions, checking all four charts.
    points, motion = {}, {}
    for name, regions in REGIONS.items():
        base, triangles, targets = parts["face", name]
        quads = [source["f"][i] for r in regions for i in source["regions"][r]]
        pairs = dict.fromkeys(tuple(v) for q in quads for v in q)
        mapping = {p: i for i, p in enumerate(pairs)}
        index = np.array([[mapping[tuple(v)] for v in q] for q in quads])
        expected_tri = index[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
        require(np.array_equal(triangles, expected_tri), "Different UV split order on " + name)
        indices = np.array([key for key, _ in pairs])
        for key, row in zip(indices, base, strict=True):
            require(np.array_equal(points.setdefault(key, row), row), "Split neutral vertex on " + name)
        for tag in FACE:
            motion.setdefault(tag, []).append(targets.get(tag, np.zeros_like(base)))
        motion.setdefault("ids", []).append(indices)
    indices = np.concatenate(motion.pop("ids"))
    _, first, inv = np.unique(indices, return_index=True, return_inverse=True)
    for tag, blocks in motion.items():
        delta = np.concatenate(blocks)
        require(abs(delta[first][inv] - delta).max() <= 1e-9, "Split pose vertex on " + tag)
    require(set(points) == {row[0] for row in source["v"]}, "Incomplete donor geometry")
    return digest_arrays(points[k] for k in sorted(points))


def digest_arrays(arrays):
    h = sha256()
    for arr in arrays:
        h.update(np.ascontiguousarray(arr, dtype="<f4"))
    return h.hexdigest()


def geometry(project):
    from head import SOURCE
    from portrait.asset import _triangles

    parts, peaks, still, normal_only = {}, {}, [], []
    required = dict(
        face=set(REGIONS), brows={"Brows"}, oral={"OralUpper", "OralLower", "OralTongue"},
        hair={"HairSections", "HairWisps"},
        eyes={f"Eye{k}{s}" for s in "RL" for k in ("", "Catch", "Upper", "Lower")},
    )
    for rig in sequence.MODELS:
        model = timing.Mesh(project / (rig + ".glb"))
        require(len(model.meshes) == len(model.d["meshes"]), "Duplicate part in " + rig)
        if rig == "outfit":
            require(model.meshes and all(n.startswith("Outfit") for n in model.meshes), "Wrong outfit")
        else:
            require(set(model.meshes) == required[rig], "Missing or unexpected part on " + rig)
        for name, mesh in model.meshes.items():
            (primitive,) = mesh["primitives"]
            base = model.attr(name)
            require(base.shape[1] == 3 and np.isfinite(base).all(), "Bad neutral positions on " + name)
            tris = _triangles(model, name, len(base))
            names = mesh.get("extras", {}).get("targetNames", [])
            require(len(set(names)) == len(names), "Duplicate names on " + name)
            targets = {
                k: {attr: model.read(i) for attr, i in t.items()}
                for k, t in zip(names, primitive.get("targets", []), strict=True)
            }
            active = inspect_targets(name, base, targets)
            for key, peak in active.items():
                peaks[key] = max(peak, peaks.get(key, 0))
            for k in set(names) - active.keys():
                (normal_only if np.any(targets[k]["NORMAL"]) else still).append(name + "." + k)
            delta = {k: t["POSITION"] for k, t in targets.items()}
            if name != "Face":
                for key in active:
                    inspect_part(name, key, base, delta[key].astype(float))
            parts[rig, name] = base, tris, delta
            if name == "Face":
                ids, seams = timing.landmark_map(timing.HERE, model)
                support = inspect_face(1000 * base, {k: 1000 * v for k, v in delta.items()}, ids, seams)
            if name in ("EyeL", "EyeR"):
                uv = model.attr(name, "TEXCOORD_0")
                (iris,) = np.flatnonzero(abs(uv - 0.5).max(axis=1) < 1e-6)
                for key, axis in (("look", 0), ("up", 1)):
                    require(delta[key][iris, axis] > 0.0005, f"Wrong gaze on {name}.{key}")
    require(peaks.keys() == ALL and min(peaks.values()) > 0.1, "Missing active performance control")
    return parts, dict(
        postRigNeutralSha256=head_digest(parts, SOURCE),
        parts=len(parts), peakDisplacementMm=peaks, faceEnergyFraction=support,
        stationary=sorted(still), normalsOnly=sorted(normal_only),
    )


def aligned_contacts(phones, seals):
    # At 24 fps each exposure is a sample, not a continuous alignment.
    # A boundary can be at most half a frame from its nearest sample.
    spans = [p["alignedMs"] for p in phones]
    half = 500 / timing.FPS
    for a, b in spans:
        require(any(a - half <= timing.MS[i] <= b + half for i in seals), "Missing bilabial seal")
    for i in seals:
        require(any(a - half <= timing.MS[i] <= b + half for a, b in spans), "Spurious bilabial seal")


def controls(shot, speech, perf, lids, gaze, xy, lips):
    require(set(shot.w) == ALL, "Wrong control list")
    blinks = np.flatnonzero(shot.w["blink"] >= 0.9999).tolist()
    seals = np.flatnonzero(shot.w["seal"] == 1).tolist()
    require(len(blinks) == 2 and blinks == perf["fullBlinkFrames"], "Blink keys changed")
    require(seals == perf["closedLipFrames"], "Contact keys changed")
    require(np.all(np.isfinite([*shot.w.values(), lips])), "Nonfinite control")
    for key, values in shot.w.items():
        if key != "seal" or seals:
            require(np.ptp(values) > 1e-4, "Unused control " + key)
    for eye, tag in enumerate(("EyeR", "EyeL")):
        closed = np.flatnonzero(lids[:, eye] <= 0.25).tolist()
        require(closed == blinks and min(lids[closed, eye]) >= -2, "Incomplete or extra blink on " + tag)
        visible = lids[shot.w["blink"] < 0.01, eye]
        require(6 <= visible.min() <= visible.max() <= 12, "Invalid open lids on " + tag)
        if "eyeGeometry" in perf:
            events = perf["eyeGeometry"][tag]["blinks"]
            require([e["frame"] for e in events] == blinks, "Stale blink report")
            for e in events:
                f = e["frame"]
                require(abs(lids[f, eye] - e["signedGapMm"]) <= 0.004, "Stale lid gap on " + tag)
    lens = timing.gaze_measure(shot, perf, lids, gaze, xy)["ordinaryLensRangeDeg"][1]
    require(lens <= 2, "Ordinary gaze misses the lens")
    contact = timing.contact_timing(speech, lips)
    phones = contact["consonants"]
    require(len(phones) == perf["bilabialPhones"] and bool(phones) == bool(seals), "Wrong seal count")
    aligned_contacts(phones, seals)
    overlaps = [p.get("overlapMs", 0) for p in phones]
    require(all(o > 0 for o in overlaps), "Bilabial without measured contact")
    for i in seals:
        require(-2 <= lips[i] <= 0, f"Central lip gap at full seal on frame {i}")
    if "lipContact" in perf:
        full = perf["lipContact"]["fullSeals"]
        require([row["frame"] for row in full] == seals, "Stale contact frames")
        for r in full:
            i = r["frame"]
            require(
                abs(lips[i] - r["centreGapMm"]) <= 0.004 and r["openingMm2"] == 0,
                f"Stale contact probe on frame {i}",
            )
    require(contact["vowelPeaks"], "No measurable vowel")
    vowel, frame, gap, _ = max(contact["vowelPeaks"], key=lambda row: row[2])
    require(gap > 2, "No measured vowel opening")
    return dict(
        blinks=blinks, maxOrdinaryGazeDeg=lens, peakVowel=vowel, vowelFrame=int(frame),
        apertureMm=gap, seals=seals, bilabials=len(phones),
        minContactOverlapMs=min(overlaps, default=None),
        mouthTrackSha256=digest_arrays(shot.w[k] for k in sorted(MOUTH)),
    )


def bind_identity(folder, proof, perf, guide_digest):
    identity = perf.get("identity")
    if identity:
        require(guide_digest == identity["guidesSha256"], "Stale hair guides")
    if folder is None:
        return
    from portrait.asset import manifest

    require(identity, "This project has no fitted identity")
    info = manifest(folder, identity["id"])
    for field in ("sha256", "format", "rig", "neutralSha256", "guidesSha256"):
        require(identity[field] == info[field], "Different identity field " + field)
    require(identity.get("eyePivotLiftMm") == info.get("eyePivotLiftMm"), "Stale eye calibration")
    require(iris_scale(identity) == iris_scale(info), "Stale iris calibration")
    require(lid_folds(identity) == lid_folds(info), "Stale upper lid calibration")
    require(lower_crease(identity) == lower_crease(info), "Stale lower lid calibration")
    require(timing.digest(folder / "guides.npz") == guide_digest, "Hair guides changed")
    for name, actual in proof["geometry"].items():
        key = "eyes-studio" if (name, perf["camera"]) == ("eyes", "studio") else name
        cached = timing.digest(folder / (key + ".glb"))
        require(cached == actual == info["models"][key]["sha256"], "Rebuilt or stale " + name)


def world(base, deltas, rig, shot, i, part=None):
    """Reconstruct shape deformation, head, optional oral children and root lift."""
    xyz = base.astype(float)
    if rig == "windowSeat":
        return xyz
    for name, delta in deltas.items():
        xyz += shot.w[name][i] * delta
    lifted = xyz + [0, shot.lift[i], 0]
    if rig == "outfit":
        return lifted
    if rig == "face" and getattr(shot, "lip", None) is not None:
        from labiodental import apply, pitch

        xyz = apply(base, xyz, shot.lip["origin"], pitch(shot.lip)[i])
    if rig == "oral" and part == "OralTongue" and getattr(shot, "blade", None) is not None:
        from labiodental import pitch
        import tongue

        xyz = tongue.apply(base, xyz, shot.blade["origin"], pitch(shot.blade)[i])
    turned = xyz @ shot.R[i].T + shot.shift[i]
    if rig != "face":
        return turned
    y = (base[:, 1].astype(float) - 0.626) / 0.033
    z = (base[:, 2].astype(float) - 0.076) / 0.038
    t = np.maximum(y, z).clip(0, 1)[:, None]
    return lifted + t * t * (3 - 2 * t) * (turned - lifted)


def check_weights(sdk, shot):
    """Every actor must receive its own bindings, including repeated channels."""
    expected = {a.index: a.shapes for a in sdk.actors.values() if a.shapes}
    frames = timing.TIME.astype("<f4")
    require(sdk.grid is not None and np.isin(frames, sdk.grid).all(), "Incomplete SDK time grid")
    rows = np.searchsorted(sdk.grid, frames)
    maximum = 0
    for target, track in sdk.tracks:
        if target["path"] != "weights":
            continue
        names = expected.pop(target["node"], None)
        require(names, "Unexpected or duplicate SDK shape track")
        for key, actual in zip(names, track[rows].T, strict=True):
            error = abs(shot.w[key] - actual).max()
            require(error < 1e-5, "Wrong SDK track for " + key)
            maximum = max(error, maximum)
    require(not expected, "Missing SDK shape track")
    for rig, child, lane in (("face", "lip", "lip"), ("oral", "tongue", "blade")):
        joint = getattr(sdk.actors.get(rig), "joints", {}).get(child)
        motion = getattr(shot, lane, None)
        if motion is None:
            require(joint is None, f"Unexpected SDK {child} joint")
            continue
        from labiodental import pitch

        require(joint is not None, f"Missing SDK {child} joint")
        rotations = [
            track[rows] for target, track in sdk.tracks
            if target.get("node") == joint and target["path"] == "rotation"
        ]
        require(len(rotations) == 1, f"Expected one SDK {child} rotation")
        angles = np.deg2rad(pitch(motion)) / 2
        expected = np.column_stack((np.sin(angles), np.zeros((len(rows), 2)), np.cos(angles)))
        require(np.allclose(rotations[0], expected, atol=1e-6, rtol=0), f"Wrong SDK {child} pitch")
    return maximum


def check_capture(path, take, shot, parts):
    from cycles.bridge import Source

    with path.open("rb") as stream:
        require(json.loads(stream.readline(4096))["take"] == take, "Stale SDK take")
    sdk = Source(path.read_bytes())
    require((sdk.frames, sdk.fps) == (120, 24), "Unexpected SDK clocks")
    sdk_parts = {}
    for rig, actor in sdk.actors.items():
        keys = {k for (a, _), (_, _, deltas) in parts.items() if a == rig for k in deltas}
        require(set(actor.shapes) == keys and len(actor.shapes) == len(keys), "Wrong SDK controls")
        for part in actor.parts:
            key = rig, part.name
            require(key in parts and key not in sdk_parts, "Wrong SDK part " + part.name)
            base, index, deltas = parts[key]
            sdk_parts[key] = part.faces
            # SDK may split a vertex at a hard normal or merge identical UVs.
            # Compare the expanded triangle corners, preserving order and winding.
            require(np.allclose(base[index], actor.vertices[part.faces], atol=1e-8, rtol=0),
                    "SDK neutral mismatch on " + part.name)
            for name, (delta, _) in zip(actor.shapes, actor.deltas, strict=True):
                src = deltas[name][index] if name in deltas else 0
                require(np.allclose(delta[part.faces], src, atol=1e-8, rtol=0),
                        f"SDK motion mismatch on {part.name}.{name}")
    require(parts.keys() == sdk_parts.keys(), "Missing SDK geometry")
    return sdk, sdk_parts, check_weights(sdk, shot)


def seek(events, evaluate):
    probe = [0, events["vowelFrame"], events["blinks"][0], *events["seals"][:1], 119, 0]
    probe.extend(events.get("labiodentalFrames", []))
    probe.extend(events.get("tonguePeaks", []))
    frames = sorted(set(probe))
    shuffled = frames.copy()
    random.Random(719).shuffle(shuffled)
    references = {}
    for order in (frames, probe, frames[::-1], shuffled):
        for i in order:
            actual = evaluate(i)
            require(references.setdefault(i, actual) == actual, f"Seek-dependent pose on frame {i}")
    require(len(set(references.values())) > 1, "Frozen pose")
    return dict(
        probes=probe, shuffle=shuffled, evaluations=len(frames) * 3 + len(probe),
        poseSha256=sha256("".join(references.values()).encode("ascii")).hexdigest(),
    )


def check_lining_stream(sdk, faces, part, shot):
    """Compare all displayed corners without repeatedly skinning the other actors."""
    from copy import copy

    face = copy(sdk)
    face.actors = {"face": sdk.actors["face"]}
    base, tri, delta = part
    maximum = 0.0
    for i in range(sdk.frames):
        predicted = world(base, delta, "face", shot, i, "Mouth")[tri]
        points = face.at(i).poses["face"].vertices[faces]
        error = 1000 * abs(predicted - points).max()
        require(error < 0.001, f"SDK position differs on Mouth, frame {i}")
        maximum = max(maximum, error)
    return dict(frames=sdk.frames, maxSdkAxisErrorMm=float(maximum))


def poses(shot, events, parts, capture, take):
    if capture:
        sdk, sdk_parts, weight_error = check_capture(capture, take, shot, parts)
        if "lining" in events:
            key = "face", "Mouth"
            events["lining"]["capture"] = check_lining_stream(sdk, sdk_parts[key], parts[key], shot)
    neutral = digest_arrays(v[0] for v in parts.values())
    errors = {}

    def evaluate(i):
        pose = sdk.at(i) if capture else None
        h = sha256()
        if pose:
            h.update(pose.camera.tobytes())
            for key, p in pose.poses.items():
                h.update(p.vertices.tobytes())
                h.update(p.normals.tobytes())
                for tag, weight in p.weights.items():
                    require(abs(weight - shot.w[tag][i]) < 1e-5, f"Wrong {key}.{tag} on frame {i}")
            eye = shot.eye[i] if shot.eye.ndim == 2 else shot.eye
            basis = shot.cam[i] if shot.cam.ndim == 3 else shot.cam
            require(
                abs(pose.camera[:3, 3] - eye).max() < 1e-6
                and abs(pose.camera[:3, :3].T - basis * np.array([[1], [1], [-1]])).max() < 1e-5,
                f"Wrong SDK camera on frame {i}",
            )
        # Compare independently once per SDK pose. A seek must reproduce its full digest.
        if not pose or i not in errors:
            for key, (base, tri, delta) in parts.items():
                xyz = world(base, delta, key[0], shot, i, key[1])
                require(np.isfinite(xyz).all(), f"Nonfinite pose on {key[1]}")
                if pose:
                    actual = pose.poses[key[0]].vertices[sdk_parts[key]]
                    error = 1000 * abs(xyz[tri] - actual).max()
                    require(error < 0.001, f"SDK position differs on {key[1]}, frame {i}")
                    errors[i] = max(errors.get(i, 0), error)
                else:
                    h.update(xyz.tobytes())
        return h.hexdigest()

    result = seek(events, evaluate)
    require(neutral == digest_arrays(v[0] for v in parts.values()), "Destructive pose evaluation")
    if capture:
        result.update(
            sdkSha256=timing.digest(capture), maxSdkAxisErrorMm=max(errors.values()),
            maxWeightError=weight_error,
        )
    return result


def static_room(project, parts, record):
    """Keep the room outside the actor model and compare its triangle corners on every seek."""
    from portrait.asset import _triangles

    room = timing.Mesh(project / "seat.glb")
    require(len(room.meshes) == len(room.d["meshes"]) > 0, "Empty or duplicate room parts")
    triangles = 0
    for name, mesh in room.meshes.items():
        (primitive,) = mesh["primitives"]
        require(not primitive.get("targets"), "Room must not have shape targets")
        base = room.attr(name)
        require(base.shape[1] == 3 and np.isfinite(base).all(), "Bad room positions")
        indices = _triangles(room, name, len(base))
        triangles += len(indices)
        parts["windowSeat", name] = base, indices, {}
    require(record.get("triangles") == triangles, "Wrong room triangle count")


def audit(project, capture=None, identity=None, *, lining=False):
    proof, perf, speech, _, pcm = sequence._project(project)
    code = (project / "main.rg").read_bytes()
    require(sha256(code).hexdigest() == proof["sourceSha256"], "Source changed during audit")
    src = code.decode("utf-8")
    paths = re.findall(r'input (\w+)Base: Mesh = meshFile\("(\w+)\.glb"\)', src)
    require(sorted(paths) == sorted((k, k) for k in sequence.mesh_bindings(perf)), "Wrong mesh inputs")
    guides = timing.digest(project / "guides.npz")
    bind_identity(identity, proof, perf, guides)
    shot = timing.Shot(src)
    parts, metrics = geometry(project)
    pivots = eye_lifts(perf.get("identity", {}))
    lids, gaze, xy, lips, *_ = timing.geometry(project, timing.HERE, shot, pivots=pivots)
    result = controls(shot, speech, perf, lids, gaze, xy, lips)
    timing.verify_lip(src, shot, speech, perf, project)
    if lining:
        import check_lining

        require(proof.get("identitySha256"), "The mouth lining check requires a fitted portrait")
        require(timing.digest(project / "face.glb") == proof["geometry"]["face"], "Face changed during audit")
        result["lining"] = check_lining.check(src, shot, parts["face", "Mouth"], world)
    if shot.lip is not None:
        from labiodental import pitch

        active = np.flatnonzero(pitch(shot.lip)).tolist()
        require(not set(active).intersection(result["seals"]), "Lip roll at a full seal")
        result["labiodentalFrames"] = active
    if shot.blade is not None:
        from labiodental import pitch

        lift = -pitch(shot.blade)
        require(not np.any(lift[result["seals"]]), "Tongue lift at a full seal")
        # Sample the first frame of each local maximum and any plateau.
        peaks = (lift > np.r_[0, lift[:-1]]) & (lift >= np.r_[lift[1:], 0])
        result["tonguePeaks"] = np.flatnonzero(peaks).tolist()
    if "nativeRoom" in perf:
        static_room(project, parts, perf["nativeRoom"])
    seek_info = poses(shot, result, parts, capture, proof["take"])
    return dict(
        take=proof["take"], performer=proof["performer"], identity=perf.get("identity"),
        camera=perf["camera"], guidesSha256=guides, models=proof["geometry"], geometry=metrics,
        line=speech["line"], alignmentSha256=proof["alignmentSha256"],
        stereoPcmSha256=sha256(pcm).hexdigest(), performance=result, seek=seek_info,
    )


def compare(a, b):
    for key in ("identity", "performer", "camera", "models", "guidesSha256", "geometry"):
        require(a[key] == b[key], "Takes differ in " + key)
    for key in ("line", "stereoPcmSha256", "alignmentSha256", "take"):
        require(a[key] != b[key], "Repeated " + key)
    require(a["performance"]["mouthTrackSha256"] != b["performance"]["mouthTrackSha256"],
            "Different speech using an identical mouth track")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("other", type=Path, nargs="?")
    parser.add_argument("--identity", type=Path, help="Check both takes against this cached identity")
    parser.add_argument("--capture", type=Path)
    parser.add_argument("--other-capture", type=Path)
    parser.add_argument("--lining", action="store_true", help="check fitted oral lining between keys and at display times")
    args = parser.parse_args()
    if args.other_capture and not args.other:
        parser.error("--other-capture needs a second project")
    a = audit(args.project, args.capture, args.identity, lining=args.lining)
    takes = [a]
    if args.other:
        b = audit(args.other, args.other_capture, args.identity, lining=args.lining)
        compare(a, b)
        takes.append(b)
    keys = ("identity", "performer", "camera", "models", "guidesSha256", "geometry")
    common = {k: a[k] for k in keys}
    rows = [{k: v for k, v in take.items() if k not in common} for take in takes]
    report = dict(
        schema="presenter.reconstruction/1", checkedCache=bool(args.identity), **common, takes=rows,
    )
    print(json.dumps(timing.convert(report), indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
