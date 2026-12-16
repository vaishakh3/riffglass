"""Diagnose one indexed corner per failed reading in the frozen rig-motion study.

Run python3 diagnose.py PATH_TO_STUDY to write JSON to stdout. Only the sealed
report and the four GLBs it names are needed. No engine, Blender or packages.
Exit 0 confirms the sampled failure mechanism. The study verdict stays failed.
Exit 1 means the reconstruction disagrees. Exit 2 means invalid evidence.
"""
import argparse
import hashlib
import json
import math
import struct
import sys
from bisect import bisect_right
from pathlib import Path

REPORT = "23590dd48b8588842aed5f57dc144f98400f8524aff659688087623efdd84b87"
CASES = {"Hero": ("cruise", 2100, 3796, 2, 100), "Chime": ("ring", 500, 48, 1, 500)}
TOLERANCE_MM = .01


def verified(path, expected):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"Unexpected SHA-256 for {path.name}")
    return data


def gap(a, b):
    return 1000 * math.dist(a, b)


def unit(v):
    mag = math.hypot(*v)
    return [x / mag for x in v]


def slerp(a, b, t):
    a, b = unit(a), unit(b)
    dot = sum(x*y for x, y in zip(a, b))
    if dot < 0:
        b, dot = [-y for y in b], -dot
    angle = math.acos(min(1., dot))
    if angle < 1e-10:
        return a
    return unit([math.sin((1-t)*angle)*x + math.sin(t*angle)*y for x, y in zip(a, b)])


def rotate(quaternion, point):
    x, y, z, w = unit(quaternion)
    i, j, k = point
    u, v, h = 2*(y*k-z*j), 2*(z*i-x*k), 2*(x*j-y*i)
    return [i+w*u+y*h-z*v, j+w*v+z*u-x*h, k+w*h+x*v-y*u]


def interpolate(kind, a, b, t):
    if kind == "rotation":
        return slerp(a, b, t)
    return [(1-t)*x + t*y for x, y in zip(a, b)]


def sample(track, ms):
    times, values, mode, kind = track
    j = bisect_right(times, ms) - 1
    if j < 0 or j >= len(times)-1 or mode == "STEP":
        k = max(0, j)
        return values[3*k+1 if mode == "CUBICSPLINE" else k]
    width = times[j+1] - times[j]
    t = (ms - times[j]) / width
    if mode == "CUBICSPLINE" and kind == "weights":
        # Value, outgoing tangent, incoming tangent and value. Tangents
        # are per second even though this diagnostic uses milliseconds.
        a, b, c, d = (row[0] for row in values[3*j+1:3*j+5])
        smooth = t*t*(3-2*t)
        return [(1-smooth)*a + smooth*d + (width/1000)*t*(1-t)*((1-t)*b-t*c)]
    if mode != "LINEAR":
        raise ValueError("Unexpected animation interpolation")
    return interpolate(kind, values[j], values[j+1], t)


class Corner:
    """Only the two pinned assets. Decode the selected indexed vertex and its joint chain."""

    def __init__(self, blob, action, triangle, corner):
        n = struct.unpack_from("<I", blob, 12)[0]
        doc = json.loads(blob[20:20+n])

        def read(acc, k):
            a = doc["accessors"][acc]
            view = doc["bufferViews"][a["bufferView"]]
            count = {"SCALAR": 1, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]]
            fmt = "<" + str(count) + {5121: "B", 5123: "H", 5126: "f"}[a["componentType"]]
            offset = 28+n + view.get("byteOffset", 0) + a.get("byteOffset", 0)
            values = struct.unpack_from(fmt, blob, offset + k*view.get("byteStride", struct.calcsize(fmt)))
            if a.get("normalized"):
                return [x/65535 for x in values]  # Chime stores uint16 skin weights
            return values

        def rows(acc):
            return [read(acc, k) for k in range(doc["accessors"][acc]["count"])]

        self.nodes = doc["nodes"]
        self.parents = {c: i for i, node in enumerate(self.nodes) for c in node.get("children", [])}
        self.tracks = {}
        clip = next(a for a in doc["animations"] if a["name"] == action)
        for channel in clip["channels"]:
            index, kind = channel["target"]["node"], channel["target"]["path"]
            sampler = clip["samplers"][channel["sampler"]]
            times = [row[0]*1000 for row in rows(sampler["input"])]
            self.tracks[index, kind] = times, rows(sampler["output"]), sampler["interpolation"], kind

        draw = triangle*3 + corner
        for primitive in doc["meshes"][0]["primitives"]:
            size = doc["accessors"][primitive["indices"]]["count"]
            if draw < size:
                break
            draw -= size
        v, = read(primitive["indices"], draw)
        attr = primitive["attributes"]
        self.vertex = v
        self.position = read(attr["POSITION"], v)
        self.delta = read(primitive["targets"][0]["POSITION"], v) if "targets" in primitive else (0, 0, 0)
        self.mesh = next(i for i, node in enumerate(self.nodes) if node.get("mesh") == 0)
        skin = doc["skins"][0]
        self.skin = []
        for slot, weight in zip(read(attr["JOINTS_0"], v), read(attr["WEIGHTS_0"], v)):
            if weight:
                self.skin.append((skin["joints"][slot], weight, read(skin["inverseBindMatrices"], slot)))

    def point(self, ms, resample=()):
        # Counterfactuals change only selected local channels, before
        # composing the chain. Never interpolate final world positions.
        def get(node, kind, default):
            track = self.tracks.get((node, kind))
            if track is None:
                return self.nodes[node].get(kind, default)
            if kind in resample:
                return interpolate(kind, sample(track, ms-20), sample(track, ms+20), .5)
            return sample(track, ms)

        weight = get(self.mesh, "weights", [0])[0]
        local = [x + weight*d for x, d in zip(self.position, self.delta)] + [1.]
        point = [0., 0., 0.]
        for node, share, matrix in self.skin:
            v = [sum(matrix[i+4*k]*x for k, x in enumerate(local)) for i in range(3)]
            while node is not None:
                v = [x*y for x, y in zip(v, get(node, "scale", [1, 1, 1]))]
                v = rotate(get(node, "rotation", [0, 0, 0, 1]), v)
                v = [x+y for x, y in zip(v, get(node, "translation", [0, 0, 0]))]
                node = self.parents.get(node)
            point = [x + share*y for x, y in zip(point, v)]
        return point


def diagnose(root, asset):
    name = asset["name"]
    clip, t, triangle, corner, authored_step = CASES[name]
    row = next(r for r in asset["readings"] if r["reader"] == "blenderMeshFile" and r["clip"] == clip)
    score = row["score"]
    worst = score["all"]["worst"]
    if row["status"] != "fail" or [worst[k] for k in ("timeMs", "triangle", "corner")] != [t, triangle, corner]:
        raise ValueError("Unexpected failure record")
    models = []
    for route, prefix in (("native", ""), ("returned", "reader")):
        info = asset[route]
        blob = verified(root/name/info["path"], info["sha256"])
        indices = (worst["readerTriangle"], worst["readerCorner"]) if prefix else (triangle, corner)
        models.append(Corner(blob, clip, *indices))
    native, returned = models
    period = score["period"]
    samples = []
    for ms in [0, t-20, t, t+20, period-1, period]:
        a, b = native.point(ms), returned.point(ms)
        samples.append(dict(timeMs=ms, nativeMetres=a, returnedMetres=b, differenceMm=gap(a, b)))
    a, b = native.point(t), returned.point(t)
    both = native.point(t, {"rotation", "weights"})
    rotation = native.point(t, {"rotation"})
    midpoint = dict(nativeResampledMetres=both, nativeToResampledMm=gap(a, both),
                    resampledToReturnedMm=gap(both, b), rotationOnlyShiftMm=gap(a, rotation))
    if name == "Chime":
        weight_track = native.tracks[native.mesh, "weights"]
        midpoint.update(weightOnlyShiftMm=gap(a, native.point(t, {"weights"})),
                        nativeOpen=sample(weight_track, t)[0],
                        resampledOpen=.5*sum(sample(weight_track, s)[0] for s in (t-20, t+20)),
                        returnedOpen=sample(returned.tracks[returned.mesh, "weights"], t)[0])
    # Count distinct times, including any export subdivisions. Round only
    # for this timestamp inventory, never for numerical reconstruction.
    times = {round(ms, 3) for track in native.tracks.values() for ms in track[0]}
    authored = set(range(0, period+1, authored_step))
    alignment = {}
    for hz in (25, 50, 100):
        def aligned(values):
            return sum(abs(ms - round(ms*hz/1000)*1000/hz) < .001 for ms in values)
        alignment[hz] = dict(authored=aligned(authored), stored=aligned(times))

    # Every originally animated channel in these two actions
    # must have lost the peak time and gained both neighbouring samples.
    omitted = []
    for node, kind in native.tracks:
        if kind == "weights":
            target = returned.mesh
        else:
            target = next(i for i, n in enumerate(returned.nodes) if n["name"] == native.nodes[node]["name"])
        before = {round(ms, 3) for ms in native.tracks[node, kind][0]}
        after = {round(ms, 3) for ms in returned.tracks[target, kind][0]}
        if t in before and t not in after and {t-20, t+20} <= after:
            omitted.append(native.nodes[node]["name"]+"/"+kind)
    residuals = dict(nativeToReferenceMm=gap(a, worst["reference"]),
                     returnedToReaderMm=gap(b, worst["reader"]))
    checks = dict(
        sameBindPosition=gap(native.position, returned.position) < TOLERANCE_MM,
        allNativeChannelsLostPeak=len(omitted) == len(native.tracks),
        sameReportedCorner=max(residuals.values()) < TOLERANCE_MM,
        largePeakError=gap(a, b) > 1.,
        closeOnFlankingSamples=max(samples[j]["differenceMm"] for j in (1, 3)) < TOLERANCE_MM,
        closeAtClipEnds=max(samples[j]["differenceMm"] for j in (0, -1)) < TOLERANCE_MM,
        predictedByResampling=gap(both, b) < TOLERANCE_MM)
    if name == "Chime":
        checks["predictedFailedMorph"] = (abs(midpoint["nativeOpen"]-.8) < .001
            and abs(midpoint["returnedOpen"]-.8) > .001
            and abs(midpoint["resampledOpen"]-midpoint["returnedOpen"]) < .00001)
    return dict(target=name, clip=clip, timeMs=t, triangle=triangle, corner=corner,
        nativeVertex=native.vertex, returnedVertex=returned.vertex,
        nativeSha256=asset["native"]["sha256"], returnedSha256=asset["returned"]["sha256"],
        registered=dict(maxMm=score["all"]["maxMm"], maxAtFrameStartsMm=score["frameStarts"]["maxMm"],
                        maxAtEndpointMm=score["endpoint"]["maxMm"], maxLoopGapMm=score["endToStartMm"]),
        authoredTimes=len(authored), storedTimes=len(times), timestampAlignmentByHz=alignment,
        missingMidpointChannels=omitted, samples=samples, residuals=residuals,
        loopGapMm=dict(native=gap(native.point(0), native.point(period)),
                       returned=gap(returned.point(0), returned.point(period))),
        counterfactual=midpoint, checks=checks, confirmed=all(checks.values()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("study", type=Path, help="directory containing the pinned report.json and GLBs")
    root = parser.parse_args().study
    try:
        report = json.loads(verified(root/"report.json", REPORT))
        rows = [diagnose(root, a) for a in report["assets"] if a["name"] in CASES]
    except (OSError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 2
    confirmed = len(rows) == len(CASES) and all(r["confirmed"] for r in rows)
    result = dict(format="rig-motion/one-corner-1", reportSha256=REPORT,
                  studyStatus=report["summary"]["status"], toleranceMm=TOLERANCE_MM,
                  confirmed=confirmed, readings=rows)
    print(json.dumps(result, indent=2, allow_nan=False))
    return 0 if confirmed else 1


if __name__ == "__main__":
    sys.exit(main())
