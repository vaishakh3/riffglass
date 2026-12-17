#!/usr/bin/env python3
"""Offline motion inspection for the generated 24 fps presenter, at frame starts.

Reads authored tracks and GLB geometry, with an optional independent SDK capture
cross-check. Not a general Riffglass parser or a perceptual quality test.
"""
import argparse
import ast
import gzip
import hashlib
import json
import mmap
from pathlib import Path
import re
import struct
import sys
from types import SimpleNamespace

import numpy as np

import expression_adapter as facial
from cast import eye_lifts


FPS = 24
TIME = np.arange(120) / FPS
MS = TIME * 1000
PIXELS = np.array([432, 768])
NUMBER = r"-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?"
HERE = Path(__file__).resolve().parent


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def digest(path):
    with path.open("rb") as stream:
        h = hashlib.sha256()
        while data := stream.read(128 * 1024):
            h.update(data)
        return h.hexdigest()


def seal(project):
    h = hashlib.sha256()
    for name in ("performance.json", "main.rg", "guides.npz"):
        with (project / name).open("rb") as stream:
            while data := stream.read(128 * 1024):
                h.update(data)
    return h.hexdigest()


def norm(x):
    return np.linalg.norm(x, axis=-1)


def unit(x):
    return x / norm(x)[..., None]


def dot(a, b):
    return (a * b).sum(axis=-1)


def rot(a):
    x, y, z = np.cos(np.deg2rad(a)).T
    i, j, k = np.sin(np.deg2rad(a)).T
    return np.array(
        [
            [z * y, z * j * i - k * x, z * j * x + k * i],
            [k * y, k * j * i + z * x, k * j * x - z * i],
            [-j, y * i, y * x],
        ]
    ).transpose(2, 0, 1)


def string_keys(text, name):
    match = re.search(r"const " + name + r" = [^\n]*?\[(.*?)\]", text, re.S)
    require(match is not None, "Expected generated " + name)
    return match.group(1)


def key_rows(text, fn, width):
    keys = []
    for row in text.strip().split("),"):
        if not row.strip():
            continue
        require(row.strip().startswith(fn + "("), "Expected " + fn + " key")
        values = re.findall(NUMBER, row)
        if fn == "shapeKey" and "breathAmplitude" in row:
            require(values[-1] == "0.003" and "breathAmplitude / 0.003m" in row, "Unexpected inhale")
            values.pop()
        require(len(values) == width + 1 and "ms," in row, "Unexpected key " + row)
        keys.append(list(map(float, values)))
    return keys


def read_keys(text, fn, width):
    keys = key_rows(text, fn, width)
    t, *v = np.array(keys).T
    require(t[0] == 0 and t[-1] == 5000 and (np.diff(t) > 0).all(), "Expected complete 5 s track")
    if fn == "phoneFrame":
        from handheld import views_at

        return t, views_at(keys, TIME).T
    return t, np.array([np.interp(MS, t, z) for z in v])


def verify_lip(text, shot, speech, perf, project=None):
    blade = getattr(shot, "blade", None)
    require(blade == perf.get("tongueLift"), "Stale tongue track")
    if blade is not None:
        import tongue

        expected = tongue.plan(speech, shot.w["open"], shot.w["seal"], blade["origin"])
        require(blade == expected, "Tongue track disagrees with speech or jaw")
    require(shot.lip == perf.get("labiodental"), "Stale labiodental track")
    if shot.lip is not None:
        from labiodental import plan

        keys = key_rows(string_keys(text, "miraSealKeys"), "shapeKey", 1)
        seal = [(t / 1000, value) for t, value in keys]
        expected = plan(speech, seal, shot.lip["origin"])
        if project is not None and expected is not None:
            from labiodental import calibrate
            from portrait.asset import probes

            _, _, kits = probes(project)
            expected = calibrate(expected, kits, shot.w, curves=shot.face_curves)
        require(shot.lip == expected, "Labiodental track disagrees with speech, seal keys or calibration")


class Shot:
    def __init__(self, text):
        def const(name):
            return re.search(r"^const " + name + r"\b.*", text, re.M).group()

        def control(name):
            return float(re.search(r"control\((" + NUMBER + r")", const(name)).group(1))

        for fragment in (
            "pitch * headSway, yaw * headSway, roll * headSway",
            "amount + (eyeContact * headSway - 1) * correction",
            "amount * smileAmount",
            "breathAmplitude * amount",
            "portrait(lens), 5s",
            "at 24fps",
            "smoothstep(0.626, 0.659)",
            "narrate(voice, at = 0s)",
        ):
            require(fragment in text, "Only the generated camera, skeleton, controls & voice are supported")
        p = np.array(re.findall(NUMBER + r"(?=m|deg)", const("lens")), float)
        require(len(p) == 7, "Expected generated perspective")
        self.eye, aim = p[:3], p[3:6]
        if ".withViews(" in text:
            require('.withViews(phoneViews, "curved")' in text, "Expected generated phone trajectory")
            require('point3(aimX, aimY, 0.079m), 36deg), "linear")' in text, "Changed phone projection")
            _, fields = read_keys(string_keys(text, "phoneViews"), "phoneFrame", 5)
            self.eye = fields[:3].T
            aim = np.column_stack((fields[3:].T, np.full(len(TIME), 0.079)))
        backward = unit(self.eye - aim)
        right = unit(np.cross([0, 1, 0], backward))
        self.cam = np.stack((right, np.cross(backward, right), -backward), axis=-2)
        self.focal = np.array([PIXELS[1] / PIXELS[0], -1]) * (0.5 / np.tan(np.deg2rad(p[6] * 0.5)))
        self.pivot = np.array(re.findall(NUMBER + r"(?=m)", const("miraPivot")), float)
        self.lip = self.blade = None
        name = "miraMotion"
        if "const miraTurns =" in text:
            name = "miraTurns"
            if "const lipPivot =" in text:
                from labiodental import read

                self.lip = read(text, string_keys(text, name))
            if "const bladePivot =" in text:
                import tongue

                self.blade = tongue.read(text)
            require(self.lip or self.blade, "Missing oral joint")
            require("const miraMotion = jointMotion(5s, miraTurns, loop = false)" in text, "Missing head track")
        self.tk, angles = read_keys(string_keys(text, name), "miraTurn", 3)
        self.angles = angles.T * control("headSway")
        self.R = rot(self.angles)
        self.bt, (lift,) = read_keys(string_keys(text, "bodyRoot"), "miraLift", 1)
        self.lift = lift * control("breathAmplitude")
        self.shift = self.pivot - self.spin(self.pivot)
        self.shift[:, 1] += self.lift
        self.local_eye = np.einsum("fji,fj->fi", self.R, self.eye - self.shift)
        self.w = {}
        self.face_curves = {}
        for key in ("open", "wide", "round", "seal", "smile", "brow", "blink", "look", "up"):
            name = "mira" + key.title() + "Keys"
            fn = dict(smile="miraSmile", look="miraGaze", up="miraGaze").get(key, "shapeKey")
            keys = string_keys(text, name)
            _, lanes = read_keys(keys, fn, 2 if fn == "miraGaze" else 1)
            if fn != "miraGaze":
                factor = control("smileAmount") if key == "smile" else 1
                self.face_curves[key] = [(t / 1000, v * factor) for t, v in key_rows(keys, fn, 1)]
            self.w[key] = lanes[0]
            if len(lanes) > 1:
                self.w[key] += lanes[1] * (control("eyeContact") * control("headSway") - 1)
        self.w["smile"] *= control("smileAmount")
        if "const miraCheekKeys" in text:
            _, (cheek,) = read_keys(string_keys(text, "miraCheekKeys"), "miraSmile", 1)
            require(
                text.count('.withShapeClip("line", "cheek", miraCheekKeys)') == 2,
                "Expected both face and eyes to use cheek keys",
            )
            self.w["cheek"] = cheek * control("smileAmount")
            self.face_curves["cheek"] = [
                (t / 1000, v * control("smileAmount"))
                for t, v in key_rows(string_keys(text, "miraCheekKeys"), "miraSmile", 1)
            ]
        inhale = re.search(r'\.shaping\("inhale", \[(.*?)\]', text, re.S)
        self.it, (chest,) = read_keys(inhale.group(1), "shapeKey", 1)
        self.w["inhale"] = chest * control("breathAmplitude") / 0.003

    def spin(self, p):
        return np.einsum("fij,fj->fi", self.R, np.broadcast_to(p, (len(TIME), 3)))

    def world(self, p):
        return self.spin(p) + self.shift

    def project(self, world):
        cam = (
            np.einsum("fij,fj->fi", self.cam, world - self.eye)
            if self.cam.ndim == 3
            else ((world - self.eye) @ self.cam.T)
        )
        require(np.min(cam[:, 2]) > 0, "Point behind camera")
        scale = self.focal / cam[:, 2:]
        return 0.5 + scale * cam[:, :2], np.abs(scale)

    def box(self, p, size_mm):
        xy, scale = self.project(self.world(p))
        half = 0.0005 * np.array(size_mm) * scale
        return np.clip(np.column_stack((xy - half, xy + half)), 0, 1)


class Mesh:
    """Minimal reader for the uncompressed, local GLBs emitted by meshfile.py."""

    def __init__(self, path, capture=False):
        with path.open("rb") as f:
            if capture:
                self.meta = json.loads(f.readline(4096))
            self.buf = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
            start = f.tell()
        magic, version, total, size, kind = struct.unpack_from("<4sIII4s", self.buf, start)
        require((magic, version, total, kind) == (b"glTF", 2, len(self.buf) - start, b"JSON"), "Bad GLB")
        self.d = json.loads(self.buf[start + 20 : start + 20 + size])
        self.base = start + 28 + size
        self.meshes = {m.get("name"): m for m in self.d["meshes"]}

    def read(self, index):
        a = self.d["accessors"][index]
        v = self.d["bufferViews"][a["bufferView"]]
        require(a["componentType"] == 5126 and not a.get("sparse"), "Expected unpacked floats")
        width = dict(SCALAR=1, VEC2=2, VEC3=3, VEC4=4, MAT4=16)[a["type"]]
        start = self.base + v.get("byteOffset", 0) + a.get("byteOffset", 0)
        return np.ndarray(
            (a["count"], width),
            "<f4",
            buffer=self.buf,
            offset=start,
            strides=(v.get("byteStride", width * 4), 4),
        )

    def attr(self, name, attr="POSITION"):
        return self.read(self.meshes[name]["primitives"][0]["attributes"][attr])

    def deltas(self, name):
        m = self.meshes[name]
        for key, target in zip(m["extras"]["targetNames"], m["primitives"][0]["targets"], strict=True):
            yield key, self.read(target["POSITION"])

    def points(self, name, idx, weights):
        p = self.attr(name)[idx].astype(float)
        q = np.broadcast_to(p, (len(TIME), *p.shape)).copy()
        for key, d in self.deltas(name):
            q += np.multiply.outer(weights[key], d[idx])
        return p, q


def landmark_map(root, face):
    archive = json.loads(gzip.decompress((root / "source/portrait.json.gz").read_bytes()))["head"]
    pairs = dict.fromkeys(tuple(p) for k in archive["regions"]["skin"] for p in archive["f"][k])
    require(len(pairs) == len(face.attr("Face")), "UV splits differ from the pinned skin")
    by_id = {id: i for i, (id, _) in enumerate(pairs)}
    src = ast.parse((root / "lid_rings.py").read_text())
    (seams,) = [
        ast.literal_eval(s.value)
        for s in src.body
        if isinstance(s, ast.Assign) and s.targets[0].id == "SEAMS"
    ]
    return by_id, np.array([[[by_id[i] for i in row] for row in side[:2]] for side in seams])


def opening(lids, pupil, camera):
    lens = camera[:, None, None, :]
    k = (pupil[:, None, None, 2:3] - lens[..., 2:]) / (lids[..., 2:] - lens[..., 2:])
    xy = 1000 * (lens[..., :2] - pupil[:, None, None, :2] + k * (lids[..., :2] - lens[..., :2]))
    y = []
    for pair in xy:
        values = []
        for row in pair:
            x, z = row[row[:, 0].argsort()].T
            require(x[0] < 0 < x[-1], "Pupil out of rim")
            values.append(np.interp(0, x, z))
        y.append(values)
    return np.subtract(*np.array(y).T)


def ocular(face, eyes, shot, ids, tag, pivot_mm=0.0):
    (iris,) = np.flatnonzero(np.max(abs(eyes.attr(tag, "TEXCOORD_0") - 0.5), axis=1) < 1e-6)
    base, pupil = eyes.points(tag, iris, shot.w)
    rim, moving = face.points("Face", ids, shot.w)
    x = 0.95 * rim[0, 7, 0] + 0.05 * rim[0, 8, 0]
    (top, z1), (bottom, z2) = [
        [np.interp(x, e[:, 0], e[:, j]) for j in (1, 2)] for e in (row[row[:, 0].argsort()] for row in rim)
    ]
    center = np.array([x, bottom + 0.52 * (top - bottom) + pivot_mm / 1000, 0.5 * (z1 + z2) - 0.0123])
    optical = shot.spin(unit(pupil - center))
    target = unit(shot.eye - shot.world(center))
    right = unit(np.cross([0, 1, 0], target))
    up = np.cross(target, right)
    dot_z = dot(optical, target)
    gap = opening(moving, pupil, shot.local_eye)
    angle = np.rad2deg(np.arctan2(norm(np.cross(optical, target)), dot_z))
    xy = np.rad2deg(np.arctan2(np.column_stack((dot(optical, right), dot(optical, up))), dot_z[:, None]))
    return gap, angle, xy, shot.box(base, (33, 15))


def geometry(project, root, shot, *, pivots=(0, 0)):
    face, eyes = [Mesh(project / f"{part}.glb") for part in ("face", "eyes")]
    ids, seams = landmark_map(root, face)
    eye = [
        ocular(face, eyes, shot, side, tag, mm)
        for side, tag, mm in zip(seams, ("EyeR", "EyeL"), pivots, strict=True)
    ]
    gaps, angles, xy, boxes = [np.stack(lane, axis=1) for lane in zip(*eye)]
    base, pose = face.points("Face", [ids[521], ids[524]], shot.w)
    # Only use rigid landmarks. The chin and throat may have mixed skin weights.
    require(
        face.attr("Face")[seams, ..., 1].min() >= 0.659 and base[:, 1].min() >= 0.659, "Landmark on neck"
    )
    if getattr(shot, "blade", None) is not None:
        require(np.allclose(shot.blade["origin"], base.mean(axis=0), atol=2e-9, rtol=0), "Stale tongue pivot")
    if shot.lip is not None:
        from labiodental import apply, pitch

        origin = shot.lip["origin"]
        require(np.allclose(origin[1:], base.mean(axis=0)[1:], atol=2e-9, rtol=0), "Stale lip pivot")
        for i, angle in enumerate(pitch(shot.lip)):
            if angle:
                pose[i] = apply(base, pose[i], origin, angle)
    front = unit(shot.eye - shot.world(base.mean(axis=0)))
    up = np.cross(front, unit(np.cross([0, 1, 0], front)))
    gap = 1000 * dot(shot.spin(pose[:, 0] - pose[:, 1]), up)
    mouth = shot.box(pose.mean(axis=1), (60, 34))
    tip = face.attr("Face")[face.attr("Face")[:, 2].argmax()].astype(float)
    require(tip[1] >= 0.659, "Nose on neck")
    nose = shot.project(shot.world(tip))[0]
    regions = dict(leftEye=boxes[:, 0], rightEye=boxes[:, 1], mouth=mouth)
    require((regions["leftEye"][:, 0] < regions["rightEye"][:, 0]).all(), "Screen directions reversed")
    return gaps, angles, xy, gap, nose, regions


def breathing(project, shot):
    outfit = Mesh(project / "outfit.glb")
    samples = []
    for part in outfit.meshes:
        for name, d in outfit.deltas(part):
            if name == "inhale":
                i = norm(d).argmax()
                samples.append((norm(d[i]), part, d[i].astype(float), outfit.attr(part)[i].astype(float)))
    _, part, delta, rest = max(samples, key=lambda x: x[0])
    shape = shot.w["inhale"][:, None] * delta
    move = shape.copy()
    move[:, 1] += shot.lift
    # Compare the same garment vertex with/without inhale, preserving root motion.
    xy = shot.project(rest + move)[0]
    rel = (xy - shot.project(rest + move - shape)[0]) * PIXELS
    return (
        dict(
            rootRangeMm=1000 * np.ptp(shot.lift),
            largestDisplacementPart=part,
            localRangeMm=1000 * norm(np.ptp(shape, axis=0)),
            localRangePx=norm(np.ptp(rel, axis=0)),
            worldRangePx=norm(np.ptp(xy * PIXELS, axis=0)),
            rootPeakFrame=shot.lift.argmax(),
            chestPeakFrame=shot.w["inhale"].argmax(),
            leadRangeMs=[min(shot.bt - shot.it), max(shot.bt - shot.it)],
        ),
        shape * 1000,
    )


def capture_source(path, sha, shot, wave):
    from bridge import _sample
    from wave_motion import _head_samples, Flex

    cap = Mesh(path, True)
    require(
        cap.meta["take"] == sha and cap.meta["frames"] == 120 and cap.meta["fps"] == 24,
        "This SDK capture belongs to a different take",
    )
    d = cap.d
    nodes = d["nodes"]
    (skin,) = [s for s in d["skins"] if s["name"] == "hair"]
    hair = SimpleNamespace(
        joints={nodes[j]["name"].removeprefix("hair-"): j for j in skin["joints"]},
        inverse=cap.read(skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1),
    )
    tracks, diffs = [], {}
    grid = None
    for anim in d.get("animations", []):
        for channel in anim["channels"]:
            target = channel["target"]
            sampler = anim["samplers"][channel["sampler"]]
            times = cap.read(sampler["input"]).ravel()
            if grid is None:
                grid = times
            require(
                np.array_equal(grid, times) and np.isin(TIME.astype("<f4"), grid).all(),
                "Noncanonical capture",
            )
            track = cap.read(sampler["output"]).reshape(times.size, -1)
            tracks.append((target, track))
            if target["path"] == "weights":
                m = d["meshes"][nodes[target["node"]]["mesh"]]
                for name, v in zip(m["extras"]["targetNames"], track.T, strict=True):
                    diffs[name] = max(
                        diffs.get(name, 0),
                        np.max(abs(shot.w[name] - v[np.searchsorted(grid, TIME.astype("<f4"))])),
                    )
    c = SimpleNamespace(frames=120, fps=24, gltf=d, actors={"hair": hair}, tracks=tracks, grid=grid)
    sdk = _head_samples(c, np.arange(120, dtype=float))
    out = dict(
        maxAbsWeightDiff=diffs,
        maxAbsMatrixDiff=np.max(abs(sdk[:, :3, :3] - shot.R)),
        maxTranslationDiffMm=1000 * norm(sdk[:, :3, 3] - shot.shift).max(),
    )
    if shot.eye.ndim == 2:
        from bridge import _transform

        (camera,) = [i for i, node in enumerate(nodes) if "camera" in node]
        motion = {t["path"]: v for t, v in tracks if t.get("node") == camera}
        rows = np.searchsorted(grid, TIME.astype("<f4"))
        matrices = np.array(
            [_transform(dict(nodes[camera], **{k: v[i] for k, v in motion.items()})) for i in rows]
        )
        out["maxCameraDiffMm"] = 1000 * norm(matrices[:, :3, 3] - shot.eye).max()
        basis = matrices[:, :3, :3].transpose(0, 2, 1)
        out["maxCameraBasisDiff"] = abs(basis - shot.cam * np.array([1, 1, -1])[:, None]).max()
        require(
            out["maxCameraDiffMm"] < 0.001 and out["maxCameraBasisDiff"] < 1e-5, "Camera differs from SDK"
        )
    flex = Flex(c) if wave else None
    return out, flex


def wave_lag(project, shot, flex):
    # Full weight bounds differ from the displacements of the individual hairs.
    from wave_motion import _response, _weights

    origins = [[-0.085, 0.634, 0.077], [0.081, 0.644, 0.042]]
    w = np.stack(
        [
            _response(shot.world(p), FPS, omega, damping)
            for p, omega, damping in zip(origins, (7.0, 8.3), (0.60, 0.62))
        ],
        axis=1,
    )
    offset = np.einsum("fji,fkj->fki", shot.R, w)
    offset[:, 0, 0] += 0.64 * offset[:, 0, 2]
    offset[:, 1, 0] -= 0.55 * offset[:, 1, 2]
    offset[:, :, 1] *= 0.27
    offset /= np.sqrt(1 + (norm(offset) / 0.00275) ** 2)[..., None]
    check = {}
    if flex is not None:
        actual = np.array([flex.sample(i) for i in range(120)])[:, :, [0, 2, 1]] * [1, 1, -1]
        check["maxSdkDifferenceMm"] = norm(offset - actual).max() * 1000
        offset = actual
    mesh = Mesh(project / "hair.glb")
    rest = np.vstack([mesh.attr(name) for name in mesh.meshes])
    weights = _weights(rest[:, [0, 2, 1]] * [1, -1, 1])
    idx = weights.argmax(axis=0)
    mm = (weights[idx] @ offset) * 1000
    screen = []
    for i, j in enumerate(idx):
        a = shot.project(shot.world(rest[j]))[0]
        b = shot.project(shot.world(rest[j] + mm[:, i] / 1000))[0]
        screen.append((b - a) * PIXELS)
    px = norm(np.stack(screen, axis=1))
    return dict(
        **check,
        weightAtLock=weights[idx],
        maxMm=norm(mm).max(0),
        peakFrames=norm(mm).argmax(0),
        maxPx=px.max(0),
        maxStepMm=norm(np.diff(mm, axis=0)).max(0),
        lastMm=norm(mm[-1]),
        lastStepMm=norm(mm[-1] - mm[-2]),
    ), norm(mm)


def convert(x):
    if isinstance(x, dict):
        return {k: convert(v) for k, v in x.items()}
    if isinstance(x, (np.ndarray, tuple, list)):
        return [convert(v) for v in x]
    if isinstance(x, (float, np.floating)):
        return round(float(x), 8)
    if isinstance(x, np.generic):
        return x.item()
    return x


def inspect(project, root, capture=None):
    text = (project / "main.rg").read_text()
    perf = json.loads((project / "performance.json").read_bytes())
    speech = json.loads((project / "speech.json").read_bytes())
    require(
        (perf["frames"], perf["fps"]) == (120, 24) and perf["camera"] == "phone",
        "Expected five-second phone shot",
    )
    require(
        set(perf["models"]) == {"face", "eyes", "oral", "hair", "brows", "outfit"},
        "Expected all six presenter models",
    )
    for name, m in perf["models"].items():
        require(digest(project / f"{name}.glb") == m["sha256"], "Model changed: " + name)
    if "nativeRoom" in perf:
        require(digest(project / "seat.glb") == perf["nativeRoom"]["sha256"], "Native set changed")
    (media,) = re.findall(
        r'input voice: Media = mediaFile\("(media/objects/[0-9a-f]{64}\.rgmedia)"\)', text
    )
    require(digest(project / media) == Path(media).stem, "Voice media file changed")
    with (project / media).open("rb") as f:
        header = json.loads(f.readline(4096))
        payload = f.read(960001)
    require(
        header.get("format") == "riffglass.media/1" and header.get("kind") == "audio",
        "Expected PCM voice audio",
    )
    require(
        header["source"] == speech["sha256"] == perf["audio"]
        and header["samples"] == speech["samples"] == 240000
        and len(payload) == 960000
        and speech["sampleRate"] == 48000,
        "Unmatched voice",
    )
    pcm = np.frombuffer(payload, "<i2").reshape(len(TIME), -1).astype(float) / 32768
    rms = np.sqrt(np.mean(pcm**2, axis=1))
    facial.verify(text, perf, digest(project / "speech.json"))
    shot = Shot(text)
    verify_lip(text, shot, speech, perf, project)
    sys.path.insert(0, str(root / "cycles"))
    pivots = eye_lifts(perf.get("identity", {}))
    lids, gaze, gaze_xy, lips, nose, boxes = geometry(project, root, shot, pivots=pivots)
    chest, delta = breathing(project, shot)
    frames = []
    for i, t in enumerate(TIME):
        frames.append(
            dict(
                frame=i,
                seconds=t,
                regions={k: v[i] for k, v in boxes.items()},
                mouthGapMm=lips[i],
                lidGapMm=lids[i],
                gazeDeg=gaze[i],
                gazeXYDeg=gaze_xy[i],
                pitchYawRollDeg=shot.angles[i],
                rigidNoseXY=nose[i],
                rootLiftMm=shot.lift[i] * 1000,
                garmentMorphMm=delta[i],
                blink=shot.w["blink"][i],
                brow=shot.w["brow"][i],
                smile=shot.w["smile"][i],
                pcmRms=rms[i],
            )
        )
    if "cheek" in shot.w:
        for row, amount in zip(frames, shot.w["cheek"]):
            row["cheek"] = amount
    seals = perf["lipContact"]["fullSeals"]
    checks = dict(
        maxBlinkGapDifferenceMm=max(
            abs(lids[b["frame"], k] - b["signedGapMm"])
            for k, e in enumerate(["EyeR", "EyeL"])
            for b in perf["eyeGeometry"][e]["blinks"]
        ),
        maxSealGapDifferenceMm=max((abs(lips[s["frame"]] - s["centreGapMm"]) for s in seals), default=None),
    )
    want_wave = perf["performer"] == "ines"
    take = seal(project)
    flex = None
    if capture:
        checks["capture"], flex = capture_source(capture, take, shot, want_wave)
    motion = dict(breath=chest)
    if want_wave:
        motion["cyclesHair"], tips = wave_lag(project, shot, flex)
        for row, distance in zip(frames, tips):
            row["tipLagMm"] = distance
    motion.update(measures(shot, speech, perf, lids, gaze, gaze_xy, lips, nose))
    out = dict(
        schema="presenter.timing/1",
        performer=perf["performer"],
        delivery=perf["delivery"],
        take=take,
        mainSha256=digest(project / "main.rg"),
        performanceSha256=digest(project / "performance.json"),
        stereoPcm16=hashlib.sha256(payload).hexdigest(),
        fps=FPS,
        probeSize=PIXELS,
        fullBlinkFrames=perf["fullBlinkFrames"],
        fullSealFrames=[s["frame"] for s in seals],
        checks=checks,
        motion=motion,
        frames=frames,
    )
    return convert(out)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--capture", type=Path, help="optional matching header + animation GLB from cycles/sample.mjs"
    )
    arg = parser.parse_args()
    require(not arg.output.exists(), "Use a fresh report path")
    result = inspect(arg.project, HERE, arg.capture)
    text = json.dumps(result, separators=(",", ":"), allow_nan=False)
    with arg.output.open("x") as f:
        f.write(text + "\n")
    print(result["performer"], result["delivery"], arg.output, result["checks"])


def strongest(signal, shift=0, count=3, separation=5):
    found = []
    for i in np.argsort(-signal):
        if not np.isfinite(signal[i]):
            continue
        if all(abs(i - j) >= separation for j in found):
            found.append(i)
            if len(found) == count:
                break
    return [[k + shift, signal[k]] for k in found]


def runs(active):
    changes = np.flatnonzero(np.diff(np.r_[False, active, False]))
    return [(a, b - 1) for a, b in changes.reshape(-1, 2)]


def contact_timing(speech, gap):
    closed = []
    for i, j in runs(gap <= 0):
        # Interpolate the central zero crossing. This is not the instant of total lip sealing.
        start = np.interp(0, gap[i - 1 : i + 1][::-1], MS[i - 1 : i + 1][::-1]) if i else 0
        end = np.interp(0, gap[j : j + 2], MS[j : j + 2])
        closed.append([i, j, start, end])
    consonants = []
    vowels = set("aa ae ah ao aw ay eh er ey ih iy ow oy uh uw ax".split())
    vowel_peaks = []
    for p in speech["phones"]:
        a, b = p["startSample"] / 48, p["endSample"] / 48
        if p["phone"] in ("p", "b", "m"):
            info = dict(phone=p["phone"], word=speech["words"][p["word"]]["word"], alignedMs=[a, b])
            if closed:
                i, j, start, end = min(closed, key=lambda c: max(0, c[2] - b, a - c[3]))
                info.update(
                    closestContact=[i, j],
                    onsetMinusStartMs=start - a,
                    releaseMinusEndMs=end - b,
                    overlapMs=max(0, min(b, end) - max(a, start)),
                )
            consonants.append(info)
        if p["phone"] in vowels:
            idx = np.flatnonzero((MS >= a) & (MS < b))
            if len(idx):
                k = idx[gap[idx].argmax()]
                vowel_peaks.append([p["phone"], k, gap[k], MS[k] - (a + b) * 0.5])
    return dict(
        centerClosed=closed,
        consonants=consonants,
        vowelPeaks=vowel_peaks,
        openingsMmPerFrame=strongest(np.diff(gap), 1),
        closingsMmPerFrame=strongest(-np.diff(gap), 1),
        maxOpenFrame=gap.argmax(),
        maxGapMm=max(gap),
    )


def gaze_measure(shot, perf, lid, gaze, xy):
    both = np.mean(lid, axis=1)
    open_eyes = shot.w["blink"] == 0
    events = []
    for a, b in runs(~open_eyes):
        c = a + np.argmin(both[a : b + 1])
        first, last = max(0, a - 1), min(len(both) - 1, b + 1)
        delta = np.diff(both[first : last + 1])
        events.append(
            dict(
                first=first,
                last=last,
                minimum=c,
                gapMm=both[first : last + 1],
                maxDropMm=-delta.min(),
                maxRiseMm=delta.max(),
                openToMinimumMs=MS[c] - MS[first],
                minimumToOpenMs=MS[last] - MS[c],
            )
        )
    mean = np.mean(xy, axis=1)
    normal = open_eyes.copy()
    if perf.get("glance") is not None:
        a, _, _, b = perf["glance"]["timesMs"]
        normal &= (MS < a) | (MS > b)
    screen = perf.get("refocus", {}).get("screen")
    if screen:
        normal &= MS >= screen["timesMs"][-1]
    steps = norm(np.diff(mean, axis=0))
    steps[~(open_eyes[:-1] & open_eyes[1:])] = np.nan
    # Fixed-width angular box, not a biological definition of fixation.
    fixed = []
    for a, b in runs(normal):
        for i in range(a, b + 1):
            sample = mean[i : b + 1]
            spread = np.maximum.accumulate(sample, axis=0) - np.minimum.accumulate(sample, axis=0)
            j = i + np.flatnonzero((spread <= 0.1).all(axis=1))[-1]
            fixed.append((j - i, i, j))
    _, a, b = max(fixed)
    return dict(
        blinks=events,
        glance=perf.get("glance"),
        **({"refocus": perf["refocus"]} if "refocus" in perf else {}),
        openLensRangeDeg=[np.min(gaze[open_eyes]), np.max(gaze[open_eyes])],
        ordinaryLensRangeDeg=[np.min(gaze[normal]), np.max(gaze[normal])],
        openStepsDeg=strongest(steps, 1, 5, 3),
        longestTenthDegreeBox=[a, b],
        headTravelInBoxDeg=norm(shot.angles[b] - shot.angles[a]),
        ordinaryLidRangeMm=[min(both[normal]), max(both[normal])],
        openLidMaxStepMm=abs(np.diff(both)[open_eyes[:-1] & open_eyes[1:]]).max(),
        ordinaryLidSmileCorrelation=np.corrcoef(both[normal], shot.w["smile"][normal])[0, 1],
    )


def measures(shot, speech, perf, lids, gaze, xy, lips, nose):
    turn = shot.R[1:] @ shot.R[:-1].transpose(0, 2, 1)
    skew = turn - turn.transpose(0, 2, 1)
    sine = skew[:, [2, 0, 1], [1, 2, 0]] * 0.5
    cosine = 0.5 * (np.trace(turn, axis1=1, axis2=2) - 1)
    angle = np.rad2deg(np.arctan2(norm(sine), cosine))
    omega = sine / np.maximum(norm(sine)[:, None], 1e-12) * angle[:, None] * FPS
    accel = norm(np.diff(omega, axis=0)) * FPS
    pos = nose * PIXELS
    speed = angle * FPS
    px = norm(np.diff(pos, axis=0))
    bend = norm(np.diff(pos, n=2, axis=0))
    uniform = norm(np.diff(shot.angles, n=2, axis=0)) < 1e-10
    spans = [[a, b + 2] for a, b in runs(uniform)]
    head = dict(
        angleRangeDeg=np.column_stack((shot.angles.min(0), shot.angles.max(0))),
        fastestDegS=strongest(speed, 1),
        accelerationDegS2=strongest(accel, 1),
        startEndSpeedDegS=speed[[0, -1]],
        sameOrientationSteps=np.flatnonzero(angle < 1e-10) + 1,
        linearEulerSpans=sorted(spans, key=lambda s: s[0] - s[1])[:4],
        maxNoseStepPx=strongest(px, 1),
        maxNoseSecondDiffPx=strongest(bend, 1),
        lastStepPx=px[-1],
        slowestStepPx=[px.argmin() + 1, px.min()],
    )
    return dict(
        head=head, eyes=gaze_measure(shot, perf, lids, gaze, xy), speech=contact_timing(speech, lips)
    )


if __name__ == "__main__":
    main()
