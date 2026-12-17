"""Check the optional eyelid pass against a real SDK capture without Blender."""

import argparse
from pathlib import Path
import sys
from types import SimpleNamespace

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from bridge import Source
from face_subdivision import FaceSubdivision
from lid_follow import LidFollow
import tearfilm_soft as film


def _measure(rows, grid, camera):
    """Signed aperture on the projected pupil axis, and margin depth, mm."""
    center = grid[10, 24]
    scale = (center[2] - camera[2]) / (rows[..., 2:] - camera[2])
    edge = (rows[..., :2] - camera[:2]) * scale + (camera[:2] - center[:2])
    high, low = [np.interp(0, *curve[curve[:, 0].argsort()].T) for curve in edge]
    depth = rows[..., 2] - film._front(grid, rows[..., 0], rows[..., 1])
    return (high - low) * 1000, depth * 1000


def _cross(p, faces):
    a, b, c = p[faces].transpose(1, 0, 2)
    return np.cross(b - a, c - a)


def _turns(vertices, seams, camera):
    """Peak projected change of tangent at each lower rim's mobile knots."""
    points = (vertices[seams[:, 1]] - camera[:3, 3]) @ camera[:3, :3]
    xy = points[..., :2] / -points[..., 2:]
    x, y = np.diff(xy, axis=1).transpose(2, 0, 1)
    angle = np.unwrap(np.arctan2(y, x), axis=1)
    return np.degrees(np.abs(np.diff(angle, axis=1)[:, 2:9]).max(axis=1))


def check(path, quick=False, *, fit=None, round_rim=False):
    src = Source(path.read_bytes())
    model, eyes = src.actors["face"], src.actors["eyes"]
    detail = FaceSubdivision(model, HERE.parent / "source/portrait.json.gz", brows=src.actors["brows"])
    src.actors = {"face": model, "eyes": eyes}
    seams = film._seams(detail)
    grids = [
        film._grid(eyes, next(p.faces for p in eyes.parts if p.name == name)) for name in ("EyeR", "EyeL")
    ]
    lids = SimpleNamespace(seams=seams, grids=grids)
    follow = LidFollow(src, lids, detail, fit=fit, round_rim=round_rim)
    control = LidFollow(src, lids, detail, fit=fit) if round_rim else None
    bends = []
    active = np.concatenate([side[0] for side in follow.sides])
    changed = detail.canonical[active]
    pinned = np.r_[detail.neck, detail.quads[detail.brow_quads].ravel(), detail.rings["mouth"].ravel()]
    if np.isin(changed, pinned).any():
        raise ValueError("Support crossed a pinned region")
    # Also include one neighbouring quad for the subdivision stencil.
    marked = np.isin(detail.quads, changed).any(1)
    affected = np.isin(detail.quads, detail.quads[marked]).any(1)
    triangles = detail.faces.reshape(-1, 8, 3)[affected].reshape(-1, 3)
    openings, max_error, min_cosine, closed = [], 0.0, 1.0, []
    for i in range(src.frames):
        raw = src.at(i)
        pose = raw.poses["face"]
        blink = pose.weights["blink"]
        if quick and i % 15 and not blink:
            continue
        updated = follow(raw)
        before, after = pose.vertices, updated.poses["face"].vertices
        if updated.poses["eyes"] is not raw.poses["eyes"]:
            raise ValueError("Modified an eye actor")
        if blink >= 1:
            if not np.array_equal(before, after):
                raise ValueError("Modified full blink")
            closed.append(i)
        corners = seams[:, :, [0, -1]]
        if not np.array_equal(before[corners], after[corners]):
            raise ValueError("Modified canthus")
        if not np.array_equal(after[detail.to_glb[detail.canonical]], after):
            raise ValueError("Split skin seam")
        if control is not None:
            baseline = control(raw).poses["face"].vertices
            fixed = np.r_[seams[:, 0].ravel(), seams[:, 1, :2].ravel(), seams[:, 1, 10:].ravel()]
            if not np.array_equal(after[fixed], baseline[fixed]):
                raise ValueError("Rounded margin moved an upper lid or a fixed endpoint")
            if not blink:
                bends.extend(zip(_turns(baseline, seams, raw.camera), _turns(after, seams, raw.camera)))
        a = _cross(detail.evaluate(before), triangles)
        b = _cross(detail.evaluate(after), triangles)
        if not np.all(np.sum(a * b, axis=1) > 0):
            raise ValueError(f"Inverted lid at frame {i}")
        min_cosine = min(min_cosine, np.sum(film._unit(a) * film._unit(b), axis=1).min())
        transform = pose.joints["head"] @ follow.inverse
        turn, shift = transform[:3, :3], transform[:3, 3]
        camera = (raw.camera[:3, 3] - shift) @ turn
        for rim, indices in zip(seams, grids):
            grid = (raw.poses["eyes"].vertices[indices] - shift) @ turn
            gap, z = _measure((before[rim] - shift) @ turn, grid, camera)
            moved, zz = _measure((after[rim] - shift) @ turn, grid, camera)
            max_error = max(max_error, np.max(abs(z - zz)))
            if not blink:
                if fit and not 6.0 <= moved <= 12.0:
                    raise ValueError(f"Unusual pupil-axis opening at frame {i}")
                openings.append((gap, moved))
    if not openings or not closed or max_error > 1e-5:
        raise ValueError(f"Missing open or closed eyes, or altered landmark clearance {max_error} mm")
    if control is not None:
        print("Mean peak open rim turn before and after rounding (degrees)", np.mean(bends, axis=0))
    print("Mean open gaps before and after (mm)", np.mean(openings, axis=0))
    print("Full blinks", closed, "worst triangle cosine", min_cosine)
    print("Maximum change of free-margin landmark clearance (mm)", max_error)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("--quick", action="store_true", help="sample all blinks and every fifteenth frame")
    parser.add_argument("--fit", choices=("mira", "ines", "portrait"), help="test --lid-fit for this presenter")
    parser.add_argument("--round-rim", action="store_true", help="test --round-rim with --fit portrait")
    args = parser.parse_args()
    if args.round_rim and args.fit != "portrait":
        parser.error("--round-rim requires --fit portrait")
    check(args.capture, args.quick, fit=args.fit, round_rim=args.round_rim)
