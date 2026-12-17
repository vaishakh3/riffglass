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


# Deliberately request asymmetric pairs out of source order. Exercise the
# remaining channels in separate imports, always within the eight-slot limit.
CONTROLS = ("jawOpen", "eyeBlinkLeft", "eyeBlinkRight", "mouthSmileRight",
            "mouthSmileLeft", "mouthClose", "mouthPucker", "browInnerUp")
PROBES = ((0,) * 8, (7, 1, 6, 2, 4, 0, 3, 5), (0, 6, 2, 4, 1, 7, 5, 3))  # eighths


def compact_probe(original, reduced_copy, original_count, kept):
    """Compare automatic compaction to the independent NumPy rewrite."""
    script = """
      import assert from 'node:assert/strict';
      import {readFileSync} from 'node:fs';
      import {createHash} from 'node:crypto';
      import {importGlb} from './src/gltf-import.mjs';
      const input = readFileSync(0), split = input.readUInt32LE(8);
      const {shapes} = JSON.parse(process.argv[1]);
      const read = (bytes, compactSkin) => {
        let report;
        const parts = importGlb(bytes, undefined, undefined, undefined, undefined,
          {shapes, compactSkin, report: r => { report = r; }});
        const {joints, rig} = parts[0].skin;
        const weighted = new Set(), digest = createHash('sha256');
        let corners = 0, influences = 0;
        for (const p of parts) {
          assert.equal(p.bind.length, p.polygons.length);
          assert.equal(p.skin, parts[0].skin);
          for (const tri of p.bind) for (const weights of tri) {
            assert.ok(weights.length >= 1 && weights.length <= 4);
            let total = 0;
            for (const [index, value] of weights) {
              assert.ok(Number.isInteger(index) && index >= 0 && index < joints.length && value > 0);
              weighted.add(index);
              total += value;
              influences++;
            }
            assert.ok(Math.abs(total - 1) < 1e-12);
            corners++;
          }
          // Hash boundaries, positions, slot indices and all normalized weights.
          digest.update(JSON.stringify([p.polygons, p.bind]));
        }
        digest.update(JSON.stringify([joints, rig.rest, rig.before, rig.inverse]));
        return {pair: {bindingSha256: digest.digest('hex'), corners, influences,
          weighted: weighted.size, slots: joints.length, parts: parts.length},
          report: report.skin};
      };
      const a = read(input.subarray(0,split), true);
      const b = read(input.subarray(split), false);
      assert.deepEqual(a.pair, b.pair);
      assert.equal(b.report, undefined);
      console.log(JSON.stringify({...a.pair, ...a.report}));
    """
    args = json.dumps(dict(shapes=CONTROLS))
    run = subprocess.run(["node", "--input-type=module", "-e", script, args],
                         input=original + reduced_copy, stdout=subprocess.PIPE, timeout=240, check=True)
    stats = json.loads(run.stdout)
    require((stats["sourceCount"], stats["kept"], stats["dropped"], stats["fixed"]) ==
            (original_count, kept, original_count - kept, 0), "Skin palette mismatch")
    return stats


def named_probe(data, names, expected, poses):
    # Compare displacements around zero. No performance input. The importer
    # returns only digests and slot labels across the process boundary.
    script = """
      import assert from 'node:assert/strict';
      import {createHash} from 'node:crypto';
      import {readFileSync} from 'node:fs';
      import {endianness} from 'node:os';
      import {importGlb} from './src/gltf-import.mjs';
      import {createShapeMotion} from './src/shape-motion.mjs';
      const input = readFileSync(0), {batches, probes} = JSON.parse(process.argv[1]);
      const read = (shapes, report, bytes=input) =>
        importGlb(bytes, undefined, undefined, undefined, undefined, {shapes, report, compactSkin:true});
      assert.throws(() => read(['tongueOut']), {code:'RG443', message:/No GLB morph target.*tongueOut/});
      assert.throws(() => read(['jawOpen', 'jawopen']), {code:'RG443', message:/distinct shape names/});
      // Equal-length replacement inside the diagnostic JSON chunk only.
      const duplicate = Buffer.from(input), at = input.indexOf('"jawLeft"');
      assert(at >= 20 && at + 9 <= 20 + input.readUInt32LE(12));
      duplicate.write('"jawOpen"', at);
      assert.throws(() => read(['jawOpen'], undefined, duplicate),
        {code:'RG443', message:/repeats morph target.*jawOpen/});
      function digest(parts, faces) {
        const hash = createHash('sha256');
        for (const part of parts) {
          const values = new Float64Array(part.polygons.length * 9);
          let offset = 0;
          for (const face of faces(part)) for (const point of face) {
            assert.equal(point.length, 3);
            for (let k = 0; k < 3; k++) values[offset++] = point[k] + 0;
          }
          assert.equal(offset, values.length);
          const bytes = Buffer.from(values.buffer);
          hash.update(endianness() === 'LE' ? bytes : bytes.swap64());
        }
        return hash.digest('hex');
      }
      const {morphPart} = createShapeMotion({
        partPolygons: p => p.polygons, solid: polygons => ({polygons})
      });
      const selected = [], poses = [];
      for (const [batch, shapes] of batches.entries()) {
        let summary;
        const parts = read(shapes, report => { summary = report; });
        const aliases = shapes.map(s => s.toLowerCase());
        for (const p of parts) assert.deepEqual(p.shapes.map(s => s.name), aliases);
        assert.equal(summary.meshCount, 1);
        for (const [i, kept] of summary.meshes[0].kept.entries()) {
          selected.push({...kept, digest:digest(parts, p => p.shapes[i].moves)});
        }
        if (batch) continue;
        // Use only the native bind-space accumulator. All corners start at zero.
        const zero = [[0,0,0], [0,0,0], [0,0,0]];
        for (const i of [0, 1, 2, 1, 0, 2]) {
          const amounts = aliases.map((name, j) => [name, probes[i][j] / 8]);
          const value = digest(parts, p => morphPart({
            shapes:p.shapes, polygons:Array(p.polygons.length).fill(zero)
          }, amounts, false).polygons);
          if (poses[i]) assert.equal(value, poses[i]);
          poses[i] = value;
        }
      }
      console.log(JSON.stringify({selected, poses}));
    """
    order = [*CONTROLS, *(name for name in names if name not in CONTROLS)]
    batches = [order[i:i + 8] for i in range(0, len(order), 8)]
    args = json.dumps(dict(batches=batches, probes=PROBES))
    run = subprocess.run(["node", "--input-type=module", "-e", script, args], input=data,
                         stdout=subprocess.PIPE, timeout=60 * len(batches), check=True)
    result = json.loads(run.stdout)
    require(result["selected"] == [
        dict(slot=names.index(name), source=name, name=name.lower(), digest=expected[name])
        for name in order
    ], "Named import changed source slot, alias or sparse deltas")
    require(result["poses"] == poses and len(set(poses)) == len(PROBES), "Bind-space blend mismatch")
    return dict(imports=len(batches), matchedTargets=len(order), controls=list(CONTROLS),
                slots=[names.index(k) for k in CONTROLS], exactBlends=len(poses),
                repeatable=True, missingRejected=True, aliasCollisionRejected=True, duplicateLabelRejected=True)


def corner_digest(rows, indices):
    # Hash every indexed triangle corner, including unaffected rows and seams.
    expanded = np.asarray(rows[indices], dtype="<f8")
    expanded[expanded == 0] = 0
    return sha256(expanded.tobytes()).hexdigest()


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
    indices = accessor(info, data, prim["indices"])[:, 0]
    require(indices.max() < n and len(indices) % 3 == 0, "Triangle indices")
    expected, controls = {}, {}
    require(len(set(names)) == len(names) == len(prim["targets"]) and set(CONTROLS) <= set(names),
            "Target names")
    changes, unique, touched = [], set(), np.zeros(n, dtype=bool)
    for name, target in zip(names, prim["targets"]):
        require(list(target) == ["POSITION"], "Morph attributes")
        require("sparse" in info["accessors"][target["POSITION"]], "Sparse morph expected")
        delta = accessor(info, data, target["POSITION"])
        require(delta.shape == (n, 3) and np.all(np.isfinite(delta)), "Morph deltas")
        changed = np.any(delta != 0, axis=1)
        touched |= changed
        changes.append(int(changed.sum()))
        delta[delta == 0] = 0  # Canonicalize signed zero for the equality check.
        unique.add(sha256(delta.tobytes()).digest())
        expected[name] = corner_digest(delta, indices)
        if name in CONTROLS:
            controls[name] = delta.astype(np.float64)
    require(min(changes) and len(unique) == len(set(expected.values())) == len(names), "Morph uniqueness")
    poses = [corner_digest(sum(controls[k] * (w / 8) for k, w in zip(CONTROLS, row)), indices)
             for row in PROBES]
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
    pruned = reduced(info, data, skin, keep, joints, weights)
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
        prunedImport=import_probe(pruned),
        compactImport=compact_probe(parts["skin.glb"], pruned, len(members), len(keep)),
        namedImport=named_probe(parts["skin.glb"], names, expected, poses),
    )
    require((report["compactImport"]["weighted"], report["compactImport"]["corners"]) ==
            (len(weighted), len(indices)), "Skin coverage mismatch")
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
                 ("src/gltf-import.mjs", "src/shape-motion.mjs", "benchmarks/presenter/expression_track.py")},
        archive=archive, motion=motion(read(TRACK, args.assets), names),
    )
    print(json.dumps(report, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
