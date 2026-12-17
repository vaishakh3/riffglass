"""Sample portrait lash centre lines against the moving lid and globe triangles.

Run with python3 check_lashes.py CAPTURE.bin TAKE/project
Replicates --portrait-surface --lash-fan --lid-fit. Checks displayed
frames, optionally extra SDK keys and shutter taps. Three chords per span
approximate each centre line. Add --radius to check the shaft thickness
as well. Use --source-view IDENTITY to check all independent fitted
inspection poses instead. Add --source-fixate to steer gaze at the lens.
No mode certifies motion between the requested poses.
"""

import argparse
import hashlib
import json
from pathlib import Path
import sys
from types import SimpleNamespace

import numpy as np
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]

from bridge import Source
from cast import lid_folds
from face_subdivision import FaceSubdivision
from lashes import _Groom
from check_lash_radius import MARGIN_MM, _clearance, _spans
from lid_follow import LidFollow
from orbit import Tissue
from render_log import verify_models
from shutter import schedule
import tearfilm_soft as film
from vellus import Groom as Down

STEPS = 3


def _chords(points):
    """Sample Catmull-Rom with repeated end controls and keep all stations."""
    p = np.pad(points, ((0, 0), (1, 1), (0, 0)), mode="edge")
    a, b, c, d = (p[:, i : i + points.shape[1] - 1] for i in range(4))
    terms = np.stack((b, (c - a) * 0.5, a - 2.5 * b + 2 * c - 0.5 * d, (-a + 3 * b - 3 * c + d) * 0.5))
    t = (np.arange(STEPS) / STEPS) ** np.arange(4)[:, None]
    samples = np.einsum("ri,rnmd->nmid", t, terms)
    return np.concatenate((samples.reshape(len(points), -1, 3), points[:, -1:]), axis=1)


def _pairs(left, right, surfaces):
    """Enclose boxes in spheres, then prune any disjoint box pairs."""
    lo, hi = np.minimum.reduce(surfaces.swapaxes(0, 1)), np.maximum.reduce(surfaces.swapaxes(0, 1))
    ids = np.flatnonzero(((lo <= right.max(0)) & (hi >= left.min(0))).all(axis=1))
    if not len(ids):
        return ids, ids
    near = surfaces[ids]
    center = (lo[ids] + hi[ids]) * 0.5
    radius = (
        np.linalg.norm(near - center[:, None, :], axis=-1).max(1)
        + np.linalg.norm(right - left, axis=1).max() * 0.5
    )
    tree = cKDTree((left + right) * 0.5)
    candidates = tree.query_ball_point(center, radius + 1e-10, return_sorted=False)
    n = np.fromiter(map(len, candidates), dtype=np.intp, count=len(ids))
    j = np.repeat(ids, n)
    if not len(j):
        return j, j
    i = np.concatenate(candidates[n > 0])
    keep = ((right[i] >= lo[j]) & (left[i] <= hi[j])).all(1)
    return i[keep], j[keep]


def _hits(lines, surfaces, candidates=None):
    """Count two-sided Möller-Trumbore triangle hits per chord, in millimetres."""
    if not np.isfinite(lines).all() or not np.isfinite(surfaces).all():
        raise ValueError("Nonfinite lash or surface sample")
    a, b = lines[:, :-1].reshape(-1, 3), lines[:, 1:].reshape(-1, 3)
    if candidates is None:
        i, j = _pairs(np.minimum(a, b), np.maximum(a, b), surfaces)
    else:
        # The thick span encloses all of its straight centre-line chords.
        # Reuse its triangle list, including the embedded root span.
        spans, faces = candidates
        i = (spans[:, None] * STEPS + np.arange(STEPS)).ravel()
        j = np.repeat(faces, STEPS)
    start, delta = a[i], b[i] - a[i]
    a, b, c = surfaces[j].transpose(1, 0, 2)
    ab, ac = b - a, c - a
    h = np.cross(delta, ac)

    def dot(x, y):
        return np.einsum("ij,ij->i", x, y)

    det = dot(ab, h)
    inv = np.divide(1.0, det, out=np.zeros_like(det), where=np.abs(det) > 1e-12)
    r = start - a
    f = np.cross(r, ab)
    u, v, t = dot(r, h) * inv, dot(delta, f) * inv, dot(ac, f) * inv
    inside = (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 0) & (t <= 1)
    shape = lines[:, :-1].shape[:2]

    # det < 0 for an outward crossing of the oriented skin. Keep both
    # directions, since summing signed crossings could hide a re-entry.
    def count(mask):
        return np.bincount(i[mask], minlength=shape[0] * shape[1]).reshape(shape)

    return count(inside), count(inside & (det < 0))


def _check(lines, skin, globes, frame, candidates=(None, None)):
    hits, exits = _hits(lines, skin, candidates[0])
    early = hits[:, :STEPS].sum(1)
    late = hits[:, STEPS:].sum(1)
    eye = _hits(lines, globes, candidates[1])[0].sum(1)
    out = exits[:, :STEPS].sum(1)
    bad = np.flatnonzero((early != 1) | (out != 1) | (late > 0) | (eye > 0))
    if len(bad):
        i = bad[0]
        raise ValueError(
            f"Frame {frame:g}, lash {i}: expected one skin exit in the first span. "
            f"Found {early[i]} early ({out[i]} outward), {late[i]} later and {eye[i]} globe hits."
        )


def _radius(points, radii, skin, globes, frame):
    spans = _spans(points, radii)
    p, r = spans[..., :3], spans[..., 3:] + MARGIN_MM
    left = (p - r).min(2).reshape(-1, 3)
    right = (p + r).max(2).reshape(-1, 3)
    candidates = []
    for name, triangles in (("skin", skin), ("globe", globes)):
        ids, faces = _pairs(left, right, triangles)
        candidates.append((ids, faces))
        if name == "skin":
            free = ids % spans.shape[1] != 0
            ids, faces = ids[free], faces[free]
        _clearance(spans, triangles, ids, faces, frame, name)
    return candidates


def _times(src, keys, taps):
    frames = np.arange(src.frames, dtype=float)
    if keys:
        # Exclude the terminal hold. Source validates that the SDK time
        # grid already includes every displayed frame.
        if src.grid is None:
            raise ValueError("Missing SDK keys")
        frames = src.grid[:-1].astype(float) * src.fps
    if taps == 1:
        return frames
    # Sample count only splits the ray budget. The exposure instants depend
    # on tap count. Deduplicate by the same float32 seconds as Source.at.
    times = [t for i in range(src.frames) for t, _, _ in schedule(i, src.frames, taps, taps)]
    all_times = np.concatenate((frames, times))
    _, first = np.unique((all_times / src.fps).astype(np.float32), return_index=True)
    return all_times[first]


def _inspection(src, take, project, folder, fixate):
    from source_view import Inspection, POSES

    return Inspection(src, take, SimpleNamespace(
        source_view=folder, project=project, source_height=None, source_pose=list(POSES),
        source_smooth=True, source_light_yaw=0, source_fixate=fixate,
    ))


def check(
    capture, project, *, keys=False, taps=1, radius=False, source_view=None, source_fixate=False, round_rim=False
):
    if source_view is not None and (keys or taps != 1):
        raise ValueError("Independent portrait poses cannot use SDK keys or shutter taps")
    if source_fixate and source_view is None:
        raise ValueError("--source-fixate requires --source-view")
    stream = capture.read_bytes()
    seal = hashlib.sha256()
    for name in ("performance.json", "main.rg", "guides.npz"):
        seal.update((project / name).read_bytes())
    if json.loads(stream.partition(b"\n")[0]).get("take") != seal.hexdigest():
        raise ValueError("Capture and project do not match")
    take = json.loads((project / "performance.json").read_bytes())
    verify_models(project, take)
    if not take.get("identity") or not take.get("sockets"):
        raise ValueError("Expected a fitted portrait project")
    src = Source(stream)
    if src.frames != take["frames"] or src.fps != take["fps"] or src.frames < 1:
        raise ValueError("Capture timing does not match the take")
    if source_view is not None:
        src = _inspection(src, take, project, source_view, source_fixate)
    face, eyes = src.actors["face"], src.actors["eyes"]
    detail = FaceSubdivision(face, HERE.parent / "source/portrait.json.gz", brows=src.actors["brows"])
    eyeballs = [next(p.faces for p in eyes.parts if p.name == name) for name in ("EyeR", "EyeL")]
    lids = SimpleNamespace(
        grids=[film._grid(eyes, f) for f in eyeballs],
        seams=film._seams(detail),
        bind=eyes.inverse[list(eyes.joints).index("head")],
        portrait=True,
    )
    follow = LidFollow(
        src, lids, detail, fit="portrait", source_fixate=source_fixate, round_rim=round_rim
    )
    rig = SimpleNamespace(source=src, face_subdivision=detail)
    groom = _Groom(rig, lids, sockets=True, lash_fan=True)
    skin = Tissue(detail, face, groom, Down(rig), take["performer"], folds=lid_folds(take["identity"]))
    triangles = detail.faces[detail.slots == skin.slot]
    globe = np.concatenate(eyeballs)
    src.actors = dict(face=face, eyes=eyes)
    frames = _times(src, keys, taps)
    if radius:
        radii = np.concatenate([row.radius for row in groom.rows]) * 1000
    for i in frames:
        pose = follow(src.at(i))
        points = groom.positions(pose) * 1000
        lines = _chords(points)
        surface = skin.deform(pose.poses["face"])[triangles] * 1000
        eye = pose.poses["eyes"].vertices[globe] * 1000
        try:
            candidates = _radius(points, radii, surface, eye, i) if radius else (None, None)
            _check(lines, surface, eye, i, candidates)
        except ValueError as error:
            if source_view is None:
                raise
            raise ValueError(f"Inspection pose {src.poses[int(i)]}: {error}") from error
    result = dict(
        identity=take["identity"]["id"],
        neutral=take["identity"]["neutralSha256"],
        frames=src.frames,
        poses=len(frames),
        lashes=len(lines),
        checks=len(lines) * len(frames),
    )
    if round_rim:
        result.update(roundRim=True)
    if source_view is not None:
        result.update(inspection=src.info)
    if radius:
        result.update(
            radiusMarginUm=MARGIN_MM * 1000,
            skinFromControl=1,
            captureSha256=hashlib.sha256(stream).hexdigest(),
            projectSha256=seal.hexdigest(),
        )
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("project", type=Path)
    parser.add_argument("--keys", action="store_true", help="include every nonterminal SDK key")
    parser.add_argument(
        "--taps", type=int, choices=(1, 3, 4, 5), default=1, help="also check Cycles shutter instants"
    )
    parser.add_argument(
        "--radius", action="store_true", help="also check shaft thickness from the first free control"
    )
    parser.add_argument("--round-rim", action="store_true", help="test the rounded portrait waterline")
    parser.add_argument("--source-view", type=Path, metavar="IDENTITY", help="check all smoothed still poses")
    parser.add_argument("--source-fixate", action="store_true", help="aim inspection eyes at the fitted lens")
    print(json.dumps(check(**vars(parser.parse_args()))))
