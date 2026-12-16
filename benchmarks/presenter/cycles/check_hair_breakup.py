"""Check fitted widths, cuticle controls and frontal hairline on an SDK capture.

This compares geometric obstruction by tapered control spans. It omits light
transport through a hair, the unchanged inner sheets, defocus and filtering.
"""

import argparse
import hashlib
import json
from pathlib import Path
import sys
from types import SimpleNamespace

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]

from bridge import Source
from check_hair_locks import comb, motion
import cycles_hair
from face_subdivision import FaceSubdivision
import hair_breakup
import hair_locks
import parting
from wave_motion import Flex


def _fit(capture, project, bob):
    seal = hashlib.sha256()
    for name in ("performance.json", "main.rg", "guides.npz"):
        seal.update((project / name).read_bytes())
    with capture.open("rb") as stream:
        if json.loads(stream.readline())["take"] != seal.hexdigest():
            raise ValueError("Expected a matching capture and presenter project")
    src = Source(capture.read_bytes())
    archive = Path(cycles_hair.__file__).resolve().parent.parent / "source" / "portrait.json.gz"
    detail = FaceSubdivision(src.actors["face"], archive, brows=src.actors["brows"])
    skin = cycles_hair._skin_triangles(SimpleNamespace(source=src, face_subdivision=detail))
    hair = src.actors["hair"]
    shot = src.at(min(104, src.frames - 1))
    head = shot.poses["hair"].joints["head"] @ hair.inverse[list(hair.joints).index("head")]
    camera = (shot.camera[:3, 3] - head[:3, 3]) @ head[:3, :3]
    eye = camera[[0, 2, 1]] * [1, -1, 1]
    return skin, hair_breakup._hairline(hair, skin), eye, Flex(src) if bob else None


def _visible(eye, skin, chart, xyz, ends, old, new):
    """Sample a six-millimetre strip across the leading edge of the forehead."""
    phi = np.linspace(-0.58, 0.58, 23)
    frame = np.stack([np.interp(phi, chart[:, 0], row) for row in chart.T[1:]], axis=1)
    line = frame[:, None, :3] + frame[:, None, 3:6] * np.linspace(-0.003, 0.003, 25)[None, :, None]
    p = line.reshape(-1, 3)
    n = parting._radial(p)
    p += n * cycles_hair._in_skin(p, n, skin)[:, None]
    if not np.isfinite(p).all():
        raise ValueError("A probe missed the visible forehead")

    # Project to a plane one metre from the camera in the head's bind frame.
    def project(points):
        q = points - eye.astype("f")
        q[:, (0, 2)] /= q[:, 1:2]
        return q

    points, probe = project(xyz), project(p)
    keep = np.ones(len(points), bool)
    keep[ends] = False
    # Conservative screen-space culling of line segments near the probe strip.
    for j in (0, 2):
        left, right = points[:-1, j], points[1:, j]
        keep[:-1] &= np.minimum(left, right) < probe[:, j].max() + 0.0003
        keep[:-1] &= np.maximum(left, right) > probe[:, j].min() - 0.0003
    ids = np.flatnonzero(keep)
    a, b = points[ids], points[ids + 1]
    d = b - a
    denom = np.maximum(d[:, 0] ** 2 + d[:, 2] ** 2, 1.0e-15)
    clear = np.zeros(2)
    for sample in probe:
        delta = sample.astype("f") - a
        u = np.clip((delta[:, 0] * d[:, 0] + delta[:, 2] * d[:, 2]) / denom, 0, 1)
        error = delta - u[:, None] * d
        gap = np.hypot(error[:, 0], error[:, 2]) * (sample[1] - error[:, 1])
        for i, radius in enumerate((old, new)):
            width = (1 - u) * radius[ids] + u * radius[ids + 1]
            clear[i] += not np.any((error[:, 1] > 0) & (gap <= width))
    return clear / len(probe)


def main(capture, project, density):
    if not 0 < density <= 1:
        raise ValueError("Expected 0 < --density <= 1")
    bob = json.loads((project / "performance.json").read_bytes())["performer"] == "ines"
    skin, chart, eye, flex = _fit(capture, project, bob)
    path = project / "guides.npz"
    xyz, radius, counts, pigment = comb(path, skin, bob, density)
    hair_locks.dress(xyz, radius, counts, pigment, bob=bob)
    hair_locks.accents(xyz, radius, counts, bob=bob)
    hair_locks.loosen(xyz, counts, parting._seam(path, skin), bob=bob, radius=radius)
    original, old = xyz.copy(), radius.copy()
    gloss, tilt = hair_breakup.refine(xyz, radius, counts, chart, bob=bob)
    np.testing.assert_array_equal(xyz, original)
    root = np.r_[0, counts.cumsum()[:-1]]
    ends = root + counts - 1
    fixed = np.r_[root, root + 1, ends, np.flatnonzero(xyz[:, 2] < 0.668)]
    np.testing.assert_array_equal(radius[fixed], old[fixed])
    if not np.all((radius > 0) & (radius <= old)):
        raise ValueError("Unexpected shaft width")
    if not (np.all((gloss >= -0.301) & (gloss <= 1)) and np.all(abs(tilt) <= 1)):
        raise ValueError("Unexpected cuticle variation")
    if flex:
        motion(original, xyz, flex)
    del original
    length = np.linalg.norm(np.diff(xyz, axis=0), axis=1)
    length[ends[:-1]] = 0
    area = np.array([np.sum(length * (r[1:] + r[:-1]), dtype=float) for r in (old, radius)])
    if not 0.98 < area[1] / area[0] < 1:
        raise ValueError("Unexpected total change in geometric area")
    clear = _visible(eye, skin, chart, xyz, ends, old, radius)
    if clear[1] < clear[0]:
        raise ValueError("Additional obstructions at the hairline")
    print("Fitted position SHA-256", hashlib.sha256(xyz).hexdigest())
    print("Curves, controls and changed radii", len(counts), len(xyz), np.count_nonzero(old != radius))
    print("Retained integrated diameter fraction", area[1] / area[0])
    print("Frontal strip clear fraction before and after", clear)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("project", type=Path)
    parser.add_argument("--density", type=float, default=0.45)
    main(**vars(parser.parse_args()))
