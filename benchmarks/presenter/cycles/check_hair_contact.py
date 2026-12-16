"""Test the first short segment against the posed display scalp on the capture grid."""

import argparse
from pathlib import Path
from types import SimpleNamespace
import sys
import json

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from bridge import Source
import cycles_hair
from face_subdivision import FaceSubdivision
from groom import _fringe


def dot(a, b):
    return (a * b).sum(-1)


def check(capture, project, density):
    if not 0 < density <= 1:
        raise ValueError("Expected 0 < hair density <= 1")
    archive = HERE.parent / "source" / "portrait.json.gz"
    src = Source(capture.read_bytes())
    actor = src.actors["face"]
    face = FaceSubdivision(actor, archive)
    rig = SimpleNamespace(source=src, face_subdivision=face)
    skin = cycles_hair._skin_triangles(rig)
    name = json.loads((project / "performance.json").read_bytes())["performer"]
    seed = np.random.SeedSequence(461017, spawn_key=(7191, int(name == "ines"))).spawn(2)[1]
    samples = _fringe(project / "guides.npz", skin, np.random.default_rng(seed), density)
    paths = np.concatenate([q[:, :2] for q, _, _ in samples])
    start = paths[:, :1, :].astype(float)
    step = paths[:, 1:2, :] - start
    native = face.evaluate(actor.vertices)
    faces = face.faces[face.slots == 0]
    faces = faces[native[faces, 1].min(1) > 0.73]
    tri = native[faces][:, :, [0, 2, 1]] * [1, -1, 1]
    centers = tri.mean(1)
    score = dot(centers, centers) - 2 * start[:, 0] @ centers.T
    candidates = np.argpartition(score, 15, axis=1)[:, :16]
    used, mapping = np.unique(faces[candidates], return_inverse=True)
    mapping = mapping.reshape(len(paths), 16, 3)
    (weights,) = [
        w for target, w in src.tracks if target.get("node") == actor.index and target["path"] == "weights"
    ]
    if not native[used, 1].min() > 0.668:
        raise ValueError("Fringe reached lower face")
    # The attachment applies exactly one rigid transform to both sides.
    head = list(actor.joints).index("head")
    np.testing.assert_allclose(face.evaluate(actor.shares[head])[used], 1, atol=1e-7, rtol=0)
    fitted = np.stack([face.evaluate(dp)[used] for dp, _ in actor.deltas])
    samples = native[used][None] + (weights @ fitted.reshape(len(fitted), -1)).reshape(len(weights), -1, 3)
    samples = samples[:, :, [0, 2, 1]] * [1, -1, 1]
    depth = []
    for points in samples:
        a, b, c = points[mapping].transpose(2, 0, 1, 3)
        normal = np.cross(b - a, c - a)
        den = dot(step, normal)
        t = dot(a - start, normal) / np.maximum(den, 1.0e-20)
        inside = (den > 0) & (t > 0) & (t < 1)
        hit = start + step * t[..., None]
        for x, y in ((a, b), (b, c), (c, a)):
            inside &= dot(normal, np.cross(y - x, hit - x)) >= -1.0e-18
        depth.extend(np.where(inside, t, np.inf).min(1))
    depth = np.asarray(depth)
    print(
        name,
        len(samples),
        "keys,",
        len(paths),
        "new roots,",
        len(depth),
        "segments,",
        np.isfinite(depth).sum(),
        "outward crossings, t",
        np.percentile(depth, [0, 50, 100]),
    )
    if not np.isfinite(depth).all():
        raise ValueError("One or more fibres missed the scalp")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("project", type=Path)
    parser.add_argument("--density", type=float, default=0.45)
    args = parser.parse_args()
    check(args.capture, args.project, args.density)
