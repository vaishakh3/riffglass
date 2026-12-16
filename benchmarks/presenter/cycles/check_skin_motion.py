"""Inspect skin detail on the same facial surface across verified Cycles PNGs."""

import argparse
from hashlib import sha256
import io
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree

import face_subdivision
from bridge import Source
from check_flicker import _frame


# Bind-space x/y in mm, from the camera-facing side of the neutral head.
PATCHES = {
    "forehead": (-20, 758, 20, 773),
    "rightCheek": (-41, 695, -23, 709),
    "leftCheek": (23, 695, 41, 709),
}
STEP = 0.5


def _hits(points, triangles):
    """Find all containing triangles in 2D, including shared edges."""
    lo, hi = triangles.min(axis=1), triangles.max(axis=1)
    use = np.flatnonzero(((lo <= points.max(0)) & (hi >= points.min(0))).all(1))
    center = (lo[use] + hi[use]) / 2
    radius = np.linalg.norm(hi[use] - center, axis=1)
    near = cKDTree(points).query_ball_point(center, radius + 1e-9)
    counts = np.array([len(ids) for ids in near], dtype=int)
    if not counts.sum():
        raise ValueError("No surface under probe")
    i, j = np.concatenate(near[counts > 0]), np.repeat(use, counts)
    a, b, c = triangles[j].transpose(1, 0, 2)
    ab, ac, ap = b - a, c - a, points[i] - a

    def cross(u, v):
        return u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]

    area = cross(ab, ac)
    valid = abs(area) > 1e-10
    denom = np.where(valid, area, 1.0)
    u, v = cross(ap, ac) / denom, cross(ab, ap) / denom
    weights = np.column_stack((1.0 - u - v, u, v))
    inside = valid & (weights.min(axis=1) >= -1e-8)
    return i[inside], j[inside], weights[inside]


def _bind(rest, faces, box):
    """Trace parallel rays onto the nearest skin, retaining actual triangle indices."""
    x0, y0, x1, y1 = box
    y, x = np.mgrid[y0:y1:STEP, x0:x1:STEP]
    xy = np.column_stack((x.ravel(), y.ravel())) + STEP / 2
    i, j, weights = _hits(xy, rest[faces, :2])
    z = (weights * rest[faces[j], 2]).sum(axis=1)
    order = np.lexsort((-z, i))
    ids, at = np.unique(i[order], return_index=True)
    chosen = order[at]
    if len(ids) != len(xy) or np.min(z[chosen]) < 95:
        raise ValueError("Expected continuous front skin on the presenter topology")
    return y.shape, faces[j[chosen]], weights[chosen], j[chosen]


def _project(points, frame, size):
    # The SDK camera looks down -Z and Blender fits the vertical aperture.
    width, height = size
    view = (points - frame.camera[:3, 3]) @ frame.camera[:3, :3]
    depth = -view[:, 2]
    lens = frame.optics
    if not (
        "yfov" in lens and 0 < lens["yfov"] < np.pi
        and np.all(np.isfinite(view))
        and depth.min() > lens["znear"] and depth.max() < lens["zfar"]
    ):
        raise ValueError("Expected a visible perspective presenter")
    focal = height * 0.5 / np.tan(lens["yfov"] * 0.5)
    xy = (np.array(size) - 1) * 0.5 + view[:, :2] * [focal, -focal] / depth[:, None]
    return xy, depth


def _track(pose, faces, projected, probes, frame, size):
    # Interpolate in 3D first. Interpolating projected vertices would give
    # the wrong material point whenever a triangle is tilted towards us.
    shape, tri, weights, _ = probes
    xyz = np.einsum("ij,ijk->ik", weights, pose[tri])
    xy, depth = _project(xyz, frame, size)
    if (xy < 0).any() or (xy > np.array(size) - 1).any():
        raise ValueError("Skin probe outside image")
    # Reject grazing angles and self-occlusion to keep the same
    # sample population in each frame.
    a, b, c = pose[tri].transpose(1, 0, 2)
    normal = np.cross(b - a, c - a)
    toward = frame.camera[:3, 3] - xyz
    magnitude = np.linalg.norm(toward, axis=1) * np.linalg.norm(normal, axis=1)
    if np.any((normal * toward).sum(axis=1) <= 0.4 * magnitude):
        raise ValueError("Expected front-facing skin away from the silhouette")
    screen, z = projected
    i, j, bary = _hits(xy, screen[faces])
    nearest = np.zeros(len(xy))
    np.maximum.at(nearest, i, (bary / z[faces[j]]).sum(axis=1))
    if (nearest <= 0).any() or np.any(1 / nearest < depth - 0.00005):
        raise ValueError("Skin probe hidden by the face")
    return xy.reshape(*shape, 2)


def _detail(image, coords):
    """Sample a common physical grid, then measure local band-limited contrast."""
    patch = map_coordinates(image, coords[..., ::-1].transpose(2, 0, 1), order=1, output=float)
    signal = gaussian_filter(patch, 0.22 / STEP) - gaussian_filter(patch, 0.95 / STEP)
    return signal[4:-4, 4:-4]


def _base_color(src, part):
    """Use the SDK's packed, untransformed, opaque PNG on TEXCOORD_0."""
    ref = part.info["pbrMetallicRoughness"]["baseColorTexture"]
    texture = src.gltf["textures"][ref["index"]]
    entry = src.gltf["images"][texture["source"]]
    if ref.get("texCoord", 0) or ref.get("extensions") or entry["mimeType"] != "image/png":
        raise ValueError("Expected a presenter base colour on TEXCOORD_0")
    data = src.view(entry["bufferView"])
    with Image.open(io.BytesIO(data), formats=["PNG"]) as image:
        if (
            image.mode not in ("RGB", "RGBA") or max(image.size) > 2048
            or getattr(image, "n_frames", 1) != 1 or "transparency" in image.info
            or (image.mode == "RGBA" and image.getchannel("A").getextrema() != (255, 255))
        ):
            raise ValueError("Expected one opaque presenter base colour up to 2048 px")
        return np.asarray(image.convert("RGB")) @ [0.2126, 0.7152, 0.0722], sha256(data).hexdigest()


def _material_grid(paint, uv, probe):
    # Keep per-corner UVs. Adjacent triangles can share a position at a seam.
    shape, _, weights, ids = probe
    coords = np.einsum("ij,ijk->ik", weights, uv[ids])
    if not np.isfinite(coords).all() or np.any((coords < 0) | (coords > 1)):
        raise ValueError("Expected skin UV coordinates inside the atlas")
    return _detail(paint, coords.reshape(*shape, 2) * paint.shape[::-1] - 0.5)


def _agreement(values, reference):
    """Mean framewise Pearson correlation. A constant patch has no correlation."""
    samples = np.reshape(values, (len(values), -1))
    samples = samples - samples.mean(axis=1, keepdims=True)
    target = reference.ravel() - reference.mean()
    denominator = np.linalg.norm(target) * np.linalg.norm(samples, axis=1)
    valid = denominator > 1e-10
    rho = (samples[valid] @ target) / denominator[valid]
    return dict(validFrames=len(rho), correlation=float(rho.mean()) if len(rho) else None)


def _rms(a):
    return float(np.sqrt(np.mean(np.square(a))))


def _metrics(values, controls, motion, indices):
    """Orthogonal spatial/temporal energy split, plus a fixed-screen control."""
    samples = np.stack(values)
    mean = samples.mean(axis=0)
    result = dict(samplesPerFrame=mean.size, detailRms=_rms(samples))
    if len(samples) == 1:
        return result
    result.update(meanMapRms=_rms(mean), temporalRms=_rms(samples - mean))
    # Average distinct-frame dot product. Unlike meanMapRms ** 2,
    # this omits each image's own power, including uncorrelated noise.
    result["sharedPower"] = float(np.mean(mean**2) - np.mean((samples - mean)**2) / (len(samples) - 1))
    pairs = []
    for j, (a, b) in enumerate(zip(indices, indices[1:])):
        pairs.append(dict(
            first=a, last=b, gap=b - a, motionRmsPx=motion[j],
            trackedDeltaRms=_rms(samples[j + 1] - samples[j]),
            screenDeltaRms=_rms(controls[j] - samples[j]),
        ))
    result["pairs"] = pairs
    if all(row["gap"] == 1 for row in pairs):
        result["adjacent"] = dict(
            trackedDeltaRms=_rms(np.diff(samples, axis=0)),
            screenDeltaRms=_rms(np.stack(controls) - samples[:-1]),
        )
        if len(samples) >= 3:
            error = samples[1:-1] - 0.5 * (samples[:-2] + samples[2:])
            worst = int(np.argmax(np.mean(error**2, axis=(1, 2))))
            result["triplets"] = dict(
                middleErrorRms=_rms(error), peakFrame=indices[worst + 1], peakRms=_rms(error[worst])
            )
    return result


def _inputs(capture, folder, indices):
    raw = (folder / "render.json").read_bytes()
    meta = json.loads(raw)
    stream = capture.read_bytes()
    shot = json.loads(stream.split(b"\n", 1)[0])
    settings = meta["settings"]
    subdivision = Path(face_subdivision.__file__).resolve()
    archive = subdivision.parents[1] / "source/portrait.json.gz"
    if not (
        meta["version"] == 1 and meta["shot"] == shot and sha256(stream).hexdigest() == meta["capture"]
        and settings["pitch"] == settings["yaw"] == 0
        and shot["frames"] == 120 and shot["fps"] == 24
        and type(shot["width"]) is type(shot["height"]) is int
        and 270 <= shot["width"] <= 1080 and shot["width"] * 16 == shot["height"] * 9
        and all(
            meta["scripts"][p.name] == sha256(p.read_bytes()).hexdigest()
            for p in (archive, subdivision)
        )
    ):
        raise ValueError("Expected matching front-view Cycles frames, SDK capture and face topology")
    if (
        not indices or not all(type(i) is int and 0 <= i < shot["frames"] for i in indices)
        or list(indices) != sorted(set(indices))
    ):
        raise ValueError("Expected increasing distinct frame numbers from 0 through 119")
    report = dict(
        schema="presenter.skin-motion/1", render=sha256(raw).hexdigest(), capture=meta["capture"],
        shot=shot, settings=settings, png={}, regions={},
        checker=sha256(Path(__file__).read_bytes()).hexdigest(),
    )
    return Source(stream), archive, report, meta


def _matched(meta, other):
    def split(item):
        fields = dict(item)
        fields["settings"] = dict(fields["settings"])
        enabled = fields["settings"].pop("skin_signal", False)
        scripts = fields.pop("scripts")
        return fields, enabled, scripts

    a, enabled, scripts = split(meta)
    b, baseline, before = split(other)
    if enabled is not True or baseline is not False or a != b:
        raise ValueError("Expected the same capture and recipe with --skin-signal off in the baseline")
    changed = sorted(k for k in scripts.keys() | before.keys() if scripts.get(k) != before.get(k))
    if {"bridge.py", "face_subdivision.py", "portrait.json.gz"} & set(changed):
        raise ValueError("Expected matching camera, subdivision and topology")
    return changed


def check(capture, folder, indices=range(120), *, material=False, against=None):
    src, archive, report, meta = _inputs(capture, folder, indices)
    actor = src.actors["face"]
    detail = face_subdivision.FaceSubdivision(actor, archive, brows=src.actors.get("brows"))
    src.actors = {"face": actor}  # Keep camera animation, skip unrelated rigs.
    slot = next(i for i, part in enumerate(actor.parts) if part.name == "Face")
    surface = detail.slots == slot
    skin = detail.faces[surface]
    rest = detail.evaluate(actor.vertices) * 1000
    probes = {name: _bind(rest, skin, box) for name, box in PATCHES.items()}
    size = (src.width, src.height)
    runs = [(folder, report)]
    if against is not None:
        raw = (against / "render.json").read_bytes()
        other = json.loads(raw)
        report["differentScripts"] = _matched(meta, other)
        report["baseline"] = dict(render=sha256(raw).hexdigest(), png={}, regions={})
        runs.append((against, report["baseline"]))
        material = True
    if material:
        paint, report["baseColorSha256"] = _base_color(src, actor.parts[slot])
        uv = detail.loop_uv.reshape(-1, 3, 2)[surface]
        reference = {k: _material_grid(paint, uv, p) for k, p in probes.items()}
        report["controlShiftPx"] = src.width / 135
    tracks = [{k: ([], [], [], []) for k in probes} for _ in runs]
    previous = {}
    for i in indices:
        frame = src.at(i)
        pose = detail.evaluate(frame.poses["face"].vertices)
        projected = _project(pose, frame, size)
        grids = {k: _track(pose, detail.faces, projected, p, frame, size) for k, p in probes.items()}
        for (path, out), track in zip(runs, tracks):
            digest, image = _frame(path, i, out["render"], size)
            out["png"][i] = digest
            if src.width > 540:
                # Limit aliasing before resampling larger frames on a 0.5 mm lattice.
                image = gaussian_filter(image, 0.5 * src.width / 540, output=float)
            for name, xy in grids.items():
                values, controls, motion, shifted = track[name]
                if name in previous:
                    last = previous[name]
                    controls.append(_detail(image, last))
                    motion.append(float(np.sqrt(np.mean(np.sum((xy - last)**2, axis=2)))))
                values.append(_detail(image, xy))
                if material:
                    offset = xy + [report["controlShiftPx"], 0.0]
                    if (offset[..., 0] > src.width - 1).any():
                        raise ValueError("Shifted skin control outside image")
                    shifted.append(_detail(image, offset))
        previous = grids
    for (_, out), track in zip(runs, tracks):
        for name, (values, controls, motion, shifted) in track.items():
            result = out["regions"][name] = _metrics(values, controls, motion, indices)
            if material:
                result["baseColor"] = _agreement(values, reference[name])
                result["shifted"] = _agreement(shifted, reference[name])
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--frames", type=int, nargs="+", default=range(120), help="increasing 0-based indices")
    parser.add_argument("--material", action="store_true", help="check the embedded base colour")
    parser.add_argument("--against", type=Path, help="matched image folder without --skin-signal")
    args = parser.parse_args()
    report = check(args.capture, args.folder, args.frames, material=args.material, against=args.against)
    print(json.dumps(report, indent=2, allow_nan=False))
