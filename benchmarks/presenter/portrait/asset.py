"""Content-bound identity folders. No source portrait or reconstruction step at playback."""

from hashlib import sha256
from pathlib import Path
import json
import re

import numpy as np

from cast import CAMERAS, YARNS, eye_lifts, iris_scale, lid_folds, lower_crease
from .source import check_name, crew_fit, decode, read_bytes

FORMAT = "riffglass.portrait/v1"
NAMES = ("face", "eyes", "oral", "hair", "brows", "outfit")
RIG = "adult-hm08-split/v1"
LIMIT = 16 * 1024 * 1024
FLAGS = (
    "refine",
    "structure",
    "proportions",
    "mandible",
    "nasalShape",
    "incisorContours",
    "smileShape",
    "sockets",
    "chinShape",
    "independentCheeks",
    "alarRoll",
    "nativeHair",
)


def canonical(obj):
    return json.dumps(
        obj, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    ).encode()


def record(path, obj):
    path.write_text(json.dumps(obj, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")


def fingerprint(obj):
    return sha256(canonical(obj)).hexdigest()


def complete(folder, info):
    # The recipe and resources are bound together. No output speech, performance,
    # clock timings, local paths, or generated video enter the identity key.
    info = dict(format=FORMAT, rig=RIG, **info)
    info["sha256"] = fingerprint(info)
    record(folder / "identity.json", info)
    return info


def _digest(value):
    return isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value)


def manifest(folder, expected):
    info = decode(read_bytes(Path(folder) / "identity.json", 262144))
    if not isinstance(info, dict) or info.get("format") != FORMAT or info.get("rig") != RIG:
        raise ValueError("Unsupported portrait format or rig")
    if check_name(info.get("id")) != check_name(expected):
        raise ValueError("The declared portrait ID does not match the cached identity")
    digest = info.pop("sha256", None)
    if digest != fingerprint(info):
        raise ValueError("Identity metadata has changed. Bake a fresh portrait.")
    info["sha256"] = digest
    eye_lifts(info)
    iris_scale(info)
    lid_folds(info)
    lower_crease(info)
    crew_fit(info)
    if not all(_digest(info.get(k)) for k in ("neutralSha256", "guidesSha256", "template")):
        raise ValueError("Expected portrait geometry, guides and template hashes")
    if type(info.get("textureSize")) != int or info["textureSize"] not in (512, 1024):
        raise ValueError("Unsupported atlas size")
    if info.get("sweater", "mulberry") not in YARNS:
        raise ValueError("Unknown portrait sweater")
    models = info.get("models")
    if not isinstance(models, dict) or set(models) != set(NAMES) | {"eyes-studio"}:
        raise ValueError("Expected six portrait models and a studio eye calibration")
    for name, part in models.items():
        if (
            not isinstance(part, dict)
            or set(part) != {"bytes", "triangles", "sha256"}
            or not _digest(part["sha256"])
            or type(part["triangles"]) != int
            or not 0 < part["triangles"] <= 500000
            or type(part["bytes"]) != int
            or not 0 < part["bytes"] <= LIMIT
        ):
            raise ValueError("Invalid asset record for " + name)
    return info


def resources(folder, expected):
    """Check both lens calibrations before synthesis. Never refit at playback."""
    folder = Path(folder)
    info = manifest(folder, expected)
    assets = {}
    for slot, part in info["models"].items():
        data = read_bytes(folder / (slot + ".glb"), LIMIT)
        if len(data) != part["bytes"] or sha256(data).hexdigest() != part["sha256"]:
            raise ValueError("Changed portrait model: " + slot)
        assets[slot] = data
    guide = read_bytes(folder / "guides.npz", 4 * 1024 * 1024)
    if sha256(guide).hexdigest() != info["guidesSha256"]:
        raise ValueError("Changed portrait hair guides")
    return info, assets, guide


def instantiate(folder, expected, camera, out, performance):
    info, assets, guide = resources(folder, expected)
    if camera not in CAMERAS:
        raise ValueError("Unknown portrait lens")
    files = {}
    for key in NAMES:
        slot = "eyes-studio" if key == "eyes" and camera == "studio" else key
        (out / (key + ".glb")).write_bytes(assets[slot])
        files[key] = info["models"][slot]
    (out / "guides.npz").write_bytes(guide)
    performance.update(dict.fromkeys(FLAGS, True))
    if "sweater" in info:
        performance["sweater"] = info["sweater"]
    if info["textureSize"] == 1024:
        performance["portraitMap"] = True
    performance.update(
        nativeShade={"mouth": True, "eyes": True},
        identity=dict(
            id=expected,
            format=FORMAT,
            sha256=info["sha256"],
            rig=RIG,
            neutralSha256=info["neutralSha256"],
            guidesSha256=info["guidesSha256"],
        ),
    )
    for name in ("eyePivotLiftMm", "upperLidFold", "lowerLidCrease", "irisScale"):
        if name in info:
            performance["identity"][name] = info[name]
    return files


def _triangles(model, name, count):
    # meshfile.glb emits only packed uint16/uint32 triangles.
    p = model.meshes[name]["primitives"][0]
    index = model.d["accessors"][p["indices"]]
    v = model.d["bufferViews"][index["bufferView"]]
    dtype = {5123: "<u2", 5125: "<u4"}[index["componentType"]]
    n = index["count"]
    if (
        type(n) != int
        or not 0 < n <= 1_500_000
        or n % 3
        or index["type"] != "SCALAR"
        or "byteStride" in v
        or "sparse" in index
        or v["byteLength"] != n * np.dtype(dtype).itemsize
    ):
        raise ValueError("Unsupported portrait triangles")
    start = model.base + v.get("byteOffset", 0) + index.get("byteOffset", 0)
    ids = np.frombuffer(model.buf, dtype, n, start).reshape(-1, 3)
    if ids.max() >= count:
        raise ValueError("Out-of-range portrait triangle")
    return ids.copy()


def probes(folder):
    """Check the actual cached GLBs, including float32 rounding and UV splits."""
    from timing import HERE, Mesh, landmark_map

    kits = {}
    for filename, names in (
        ("face", ("Face", "Mouth")),
        ("eyes", ("EyeR", "EyeL")),
        ("oral", ("OralUpper", "OralLower", "OralTongue")),
    ):
        obj = Mesh(folder / (filename + ".glb"))
        parts = kits[filename] = []
        if filename == "face":
            ids, _ = landmark_map(HERE, obj)
        for name in names:
            xyz = obj.attr(name).astype(float) * 10
            if (
                xyz.ndim != 2
                or xyz.shape[1] != 3
                or not 0 < len(xyz) <= 150000
                or not np.isfinite(xyz).all()
            ):
                raise ValueError("Unexpected portrait topology")
            part = dict(name=name, positions=xyz, triangles=_triangles(obj, name, len(xyz)), poses={})
            if filename == "eyes":
                part["uv"] = obj.attr(name, "TEXCOORD_0").astype(float)
            if "targets" in obj.meshes[name]["primitives"][0]:
                for k, delta in obj.deltas(name):
                    if k in part["poses"] or delta.shape != xyz.shape or not np.isfinite(delta).all():
                        raise ValueError("Invalid morph for " + name)
                    part["poses"][k] = xyz + delta.astype(float) * 10
            parts.append(part)
    skin = kits["face"][0]

    def landmarks(p):
        return {key: p[j] for key, j in ids.items()}

    return (
        landmarks(skin["positions"]),
        {k: landmarks(skin["poses"][k]) for k in ("blink", "seal", "open")},
        kits,
    )
