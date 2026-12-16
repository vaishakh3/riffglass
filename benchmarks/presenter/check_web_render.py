"""Inspect two pinned LAM WebRender fixtures. No viewer, reconstruction or output assets.

Run from the Riffglass root. Use --assets with the upstream asset directory
or explicitly opt into --fetch. The parser requires these two exact inputs.
"""

import argparse
from collections import Counter
from hashlib import sha256
import io
import json
from pathlib import Path
import random
import struct
import subprocess
from urllib.request import urlopen
from zipfile import ZipFile

import numpy as np

from expression_track import parse_track


PIN = "12174e944957fc6445f235c5e0ff7e3e16ba209a"
BASE = "https://raw.githubusercontent.com/aigc3d/LAM_WebRender/" + PIN + "/asset/"
ZIP = "arkit/p2-1.zip"
TRACK = "test_expression_1s.json"
FILES = {
    ZIP: (4093443, "1f3fae0f9e3b137a065957f52e4761bda7f25f6531908b1bf1216e8a091097be"),
    TRACK: (1427400, "c2fef11051ddb9d5678cc42f58c32b344a3697ef98ed65f33ca3165f0dd3388d"),
}
PARTS = ("skin.glb", "animation.glb", "offset.ply", "vertex_order.json")


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def read(name, root):
    size, digest = FILES[name]
    if root is None:
        stream = urlopen(BASE + name, timeout=60)
    else:
        path = root / name
        require(path.is_file() and path.stat().st_size == size, f"Unexpected {name}")
        stream = path.open("rb")
    with stream:
        data = stream.read(size + 1)
    require(len(data) == size and sha256(data).hexdigest() == digest, f"Unexpected {name}")
    return data


def glb(data):
    magic, version, size, length, chunk = struct.unpack_from("<4sIII4s", data)
    require((magic, version, size, chunk) == (b"glTF", 2, len(data), b"JSON"), "GLB header")
    info = json.loads(data[20:20 + length])
    body = bytearray(data[28 + length:])
    require(struct.unpack_from("<I4s", data, 20 + length) == (len(body), b"BIN\0"), "GLB binary")
    return info, body


def accessor(info, data, number):
    # Pinned GLBs use contiguous, non-interleaved accessors only.
    a = info["accessors"][number]
    count, size = a["count"], {"SCALAR": 1, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]]

    def array(desc, kind, n, width):
        view = info["bufferViews"][desc["bufferView"]]
        require(view["buffer"] == 0 and "byteStride" not in view, "Interleaved data")
        offset = view.get("byteOffset", 0) + desc.get("byteOffset", 0)
        dtype = {5121: "<u1", 5123: "<u2", 5126: "<f4"}[kind]
        return np.frombuffer(data, dtype, n * width, offset).reshape(n, width)

    if "sparse" not in a:
        return array(a, a["componentType"], count, size)
    require("bufferView" not in a, "Sparse base")
    sparse = a["sparse"]
    indices = sparse["indices"]
    rows = array(indices, indices["componentType"], sparse["count"], 1)[:, 0]
    require(rows[-1] < count and np.all(rows[1:] > rows[:-1]), "Sparse rows")
    values = array(sparse["values"], a["componentType"], sparse["count"], size)
    full = np.zeros((count, size), dtype=values.dtype)
    full[rows] = values
    return full


def import_probe(data):
    # The image and Draco callbacks are unnecessary for this untextured asset.
    script = """
      import {readFileSync} from 'node:fs';
      import {importGlb} from './src/gltf-import.mjs';
      try {
        const parts = importGlb(readFileSync(0), {path:'skin.glb', line:1, column:1});
        console.log(JSON.stringify({
          triangles:parts.reduce((sum,p) => sum+p.polygons.length,0),
          parts:parts.length,
          joints:parts[0].skin.joints.length,
          shapes:[...new Set(parts.flatMap(p=>p.shapes.map(s=>s.name)))]
        }));
      } catch (e) {
        if (e.code !== 'RG443') throw e;
        console.log(JSON.stringify({code:e.code, reason:e.message}));
      }
    """
    result = subprocess.run(
        ["node", "--input-type=module", "-e", script], input=data,
        stdout=subprocess.PIPE, timeout=60, check=True,
    )
    return json.loads(result.stdout)


def reduced(info, data, skin, keep, joints, weights):
    # Keep every directly weighted joint and its ancestors. Leave all nodes,
    # transforms, target arrays and skin weights in place. No file is produced.
    original = np.array(skin["joints"])
    remap = np.zeros(len(original), dtype=joints.dtype)
    remap[keep] = np.arange(len(keep))
    ids = remap[joints]
    require(np.array_equal(original[keep][ids[weights > 0]], original[joints[weights > 0]]), "Remap")
    joints[:] = ids
    skin["joints"] = original[keep].tolist()
    bind = skin["inverseBindMatrices"]
    inverses = accessor(info, data, bind)
    inverses[:len(keep)] = inverses[keep]
    info["accessors"][bind]["count"] = len(keep)
    js = json.dumps(info, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    return (struct.pack("<4sIII4s", b"glTF", 2, 28 + len(js) + len(data), len(js), b"JSON") +
            js + struct.pack("<I4s", len(data), b"BIN\0") + data)


def structure(parts):
    info, data = glb(parts["skin.glb"])
    mesh, skin = info["meshes"][0], info["skins"][0]
    prim = mesh["primitives"][0]
    attr = prim["attributes"]
    require(list(attr) == ["POSITION", "JOINTS_0", "WEIGHTS_0"], "Sample attributes")
    n = len(accessor(info, data, attr["POSITION"]))
    joints = accessor(info, data, attr["JOINTS_0"])
    weights = accessor(info, data, attr["WEIGHTS_0"])
    require(np.all(np.isfinite(weights)) and np.min(weights) >= 0, "Weights")
    members = skin["joints"]
    weighted = {members[j] for j in np.unique(joints[weights > 0])}
    live = set(weighted)
    parents = {child: i for i, node in enumerate(info["nodes"]) for child in node.get("children", [])}
    for child in weighted:
        while child in parents:
            child = parents[child]
            live.add(child)
    keep = [i for i, j in enumerate(members) if j in live]
    names = mesh["extras"]["targetNames"]
    changes, unique, touched = [], set(), np.zeros(n, dtype=bool)
    for target in prim["targets"]:
        require(list(target) == ["POSITION"], "Morph attributes")
        delta = accessor(info, data, target["POSITION"])
        require(delta.shape == (n, 3) and np.all(np.isfinite(delta)), "Morph deltas")
        changed = np.any(delta != 0, axis=1)
        touched |= changed
        changes.append(int(changed.sum()))
        delta[delta == 0] = 0  # Canonicalize signed zero for the equality check.
        unique.add(sha256(delta.tobytes()).digest())
    require(len(names) == len(set(names)) == len(changes), "Target names")
    animation, _ = glb(parts["animation.glb"])
    clip_joints = {animation["nodes"][i]["name"] for i in animation["skins"][0]["joints"]}
    skin_joints = {info["nodes"][i]["name"] for i in members}
    clips = animation["animations"]
    for clip in clips:
        targets = [c["target"] for c in clip["channels"]]
        require({animation["nodes"][t["node"]]["name"] for t in targets} == clip_joints, "Clip nodes")
        paths = {k: len(clip_joints) for k in ("rotation", "translation", "scale")}
        require(Counter(t["path"] for t in targets) == paths, "Clip channels")
    order = json.loads(parts["vertex_order.json"])
    require(sorted(order) == list(range(n)), "Order is not bijective")
    header, end, raw = parts["offset.ply"].partition(b"end_header\n")
    lines = header.decode("ascii").splitlines()
    require(end and lines[:3] == ["ply", "format binary_little_endian 1.0", f"element vertex {n}"]
            and all(x.startswith("property float ") for x in lines[3:]), "PLY header")
    fields = [x.split()[-1] for x in lines[3:]]
    values = np.frombuffer(raw, "<f4").reshape(n, len(fields))
    require(np.all(np.isfinite(values)), "PLY values")
    report = dict(
        partBytes={k: len(v) for k, v in parts.items()},
        vertices=n, triangles=info["accessors"][prim["indices"]]["count"] // 3,
        attributes=list(attr), joints=len(members), weightedJoints=len(weighted),
        maxWeightSumError=float(np.max(abs(weights.sum(axis=1, dtype=np.float64) - 1))),
        weightedWithAncestors=len(keep), clips=len(clips),
        jointNamesPerClip=len(clip_joints), matchingJoints=len(clip_joints & skin_joints),
        morphs=len(names), distinctMorphs=len(unique), nonemptyMorphs=sum(x > 0 for x in changes),
        minChanged=min(changes), maxChanged=max(changes), changedRows=sum(changes),
        touchedByAny=int(touched.sum()), denseBytes=n * 12 * len(names),
        plyRows=n, plyFields=fields, permutation=len(order),
        rawImport=import_probe(parts["skin.glb"]),
        prunedImport=import_probe(reduced(info, data, skin, keep, joints, weights)),
    )
    return report, names


def motion(data, names):
    track = parse_track(data)
    obj = json.loads(data)
    labels, times = track.names, track.times
    require(track.timestamped and all(t == i / 30 for i, t in enumerate(times)), "30 Hz fixture")
    lefts = [s for s in labels if s.endswith("Left") and s[:-4] + "Right" in labels]
    weights = np.asarray(track.weights)
    channels = {name: w for name, w in zip(labels, weights.T)}
    dynamic = [s for s in lefts if np.ptp(channels[s]) or np.ptp(channels[s[:-4] + "Right"])]
    equal = [s[:-4] for s in dynamic if np.array_equal(channels[s], channels[s[:-4] + "Right"])]
    # Compare the numeric timeline, never attaching it to an avatar or audio.
    count = (len(times) - 1) * 4 // 5 + 1
    sampled = list(track.frames(count, fps=24))
    replay = list(range(count))
    random.Random(109).shuffle(replay)
    for i in [*reversed(range(count)), *replay, 0]:
        require(sampled[i] == track.at(i / 24), "Seek changed coefficients")
    require(tuple(track.at(-1).values()) == track.weights[0] and
            tuple(track.at(40).values()) == track.weights[-1], "Hold failed")
    new = np.array([[row[name] for name in labels] for row in sampled])
    lower, frac = np.divmod(np.arange(count) * 5, 4)
    upper = np.minimum(lower + 1, len(times) - 1)
    exact = ((4 - frac[:, None]) * weights[lower] + frac[:, None] * weights[upper]) / 4
    error = float(np.max(np.abs(exact - new)))
    require(error < 1e-12, "Interpolation mismatch")
    # Idealized source-frame hold, independent of actual JS clock jitter.
    held = weights[lower]
    diff = np.abs(exact - held)
    # An illustrative source event. Peak does not establish eye closure.
    blink = "eyeBlinkLeft"
    b = int(np.argmax(channels[blink]))
    f = (8 * b + 5) // 10
    pins = list(track.frames(count, fps=24, contacts=[(times[b], [blink])]))
    require(pins[f][blink] == channels[blink][b] and all(
        value == pins[i][name] for i, row in enumerate(sampled) for name, value in row.items()
        if i != f or name != blink), "Pin changed unrelated values")
    return dict(
        frames=len(times), columns=len(labels), first=times[0], last=times[-1],
        declaredRate=track.fps, inferredHz=30, model=track.source_model,
        audioSha256=track.audio_sha256, headPoseShape=list(np.shape(obj["head_pose"])),
        nonemptyRotations=sum(bool(frame["rotation"]) for frame in obj["frames"]),
        minWeight=float(weights.min()), maxWeight=float(weights.max()),
        nameMatches=len(set(labels) & set(names)), sameIndexMatches=sum(a == b for a, b in zip(labels, names)),
        missingTargets=sorted(set(labels) - set(names)),
        constant=[s for s in labels if not np.ptp(channels[s])],
        identicalDynamicPairs=equal, asymmetricPairs=[s[:-4] for s in dynamic if s[:-4] not in equal],
        sampled24Hz=count, exactSourceFrames=int(np.count_nonzero(frac == 0)),
        interiorFrames=int(np.count_nonzero(frac)), reverseAndShuffledSeek=True, holdEndpoints=True,
        maxInterpolationError=error, maxHoldDelta=float(diff.max()), meanHoldDelta=float(diff.mean()),
        maxHoldDeltaByChannel={s: float(diff[:, labels.index(s)].max()) for s in
                               ("eyeBlinkLeft", "jawOpen", "mouthClose", "mouthPucker")},
        pinProbe=dict(channel=blink, sourceFrame=b, filmFrame=f, sourceMinusDisplayMs=(times[b]-f/24)*1000,
                      restoredWeight=float(channels[blink][b]-sampled[f][blink])),
    )


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    mode = cli.add_mutually_exclusive_group(required=True)
    mode.add_argument("--assets", type=Path, help="local LAM_WebRender/asset directory")
    mode.add_argument("--fetch", action="store_true", help="read only the two pinned fixtures in memory")
    args = cli.parse_args()
    with ZipFile(io.BytesIO(read(ZIP, args.assets))) as z:
        parts = {name: z.read("p2-1/" + name) for name in PARTS}
    archive, names = structure(parts)
    report = dict(
        upstream=PIN, fixtures={k: dict(bytes=n, sha256=h) for k, (n, h) in FILES.items()},
        modules={p: sha256(Path(p).read_bytes()).hexdigest() for p in
                 ("src/gltf-import.mjs", "benchmarks/presenter/expression_track.py")},
        archive=archive, motion=motion(read(TRACK, args.assets), names),
    )
    print(json.dumps(report, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
