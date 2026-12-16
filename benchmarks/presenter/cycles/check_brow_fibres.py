"""Check Cycles brow identity and sampled skin clearance on an SDK capture."""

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
from brow_fibres import BrowFibres
from cast import CAST
import face_subdivision
from lashes import _Brows, _unit


def _samples(p):
    """Include the root and all free controls, plus free Catmull-Rom midpoints."""
    q = np.concatenate((p, 2 * p[:, -1:] - p[:, -2:-1]), axis=1)
    mid = (9 * (q[:, 1:5] + q[:, 2:6]) - q[:, :4] - q[:, 3:7]) / 16
    return np.concatenate((p, mid), axis=1)


class _Support:
    """Measure signed distance to the triangle under each sample in head XY."""

    def __init__(self, detail, skin, points):
        self.tri = detail.faces.reshape(-1, 8, 3)[detail.brow_quads].reshape(-1, 3)
        tri = skin[self.tri]
        lo, hi = tri.min(1) - 0.001, tri.max(1) + 0.001
        # Cache nearby display triangles. Re-test barycentric membership after
        # each expression and fail if any sample leaves this neighbourhood.
        x, y, _ = points.reshape(-1, 3).T[:, :, None]
        self.i, self.j = np.nonzero(
            (x >= lo[:, 0]) & (x <= hi[:, 0]) & (y >= lo[:, 1]) & (y <= hi[:, 1])
        )

    def gap(self, skin, points):
        i, j = self.i, self.j
        a, b, c = skin[self.tri].transpose(1, 0, 2)
        e, f = b - a, c - a
        normal = np.cross(e, f)
        det = normal[j, 2]
        flat = points.reshape(-1, 3)
        delta = flat[i] - a[j]
        x, y, _ = delta.T
        u = x * f[j, 1] - y * f[j, 0]
        v = y * e[j, 0] - x * e[j, 1]
        hit = (det > 0) & (u >= 0) & (v >= 0) & (u + v <= det)
        height = np.einsum("ij,ij->i", delta[hit], _unit(normal)[j[hit]])
        result = np.full(len(flat), np.inf)
        np.minimum.at(result, i[hit], height)
        if not np.isfinite(result).all():
            raise ValueError("A brow sample left the visible protected skin")
        return result.reshape(points.shape[:-1])


def _profile(groom, bind):
    curves = groom.positions(bind)
    length = np.linalg.norm(np.diff(curves[..., :2], axis=1), axis=2)
    area = (length * (groom.radius[:, 1:] + groom.radius[:, :-1])).sum(1)
    return area.sum(), np.average(groom.pigment, weights=area)


def check(capture, project, *, portrait_surface=False):
    take = json.loads((project / "performance.json").read_bytes())
    seal = hashlib.sha256()
    for name in ("performance.json", "main.rg", "guides.npz"):
        seal.update((project / name).read_bytes())
    with capture.open("rb") as stream:
        if json.loads(stream.readline())["take"] != seal.hexdigest():
            raise ValueError("Capture and project do not match")
    src = Source(capture.read_bytes())
    face, brows = src.actors["face"], src.actors["brows"]
    src.actors = dict(face=face, brows=brows)
    archive = Path(face_subdivision.__file__).resolve().parent.parent / "source" / "portrait.json.gz"
    detail = face_subdivision.FaceSubdivision(face, archive, brows=brows)
    original = _Brows(brows, np.random.default_rng(630528))
    bind = SimpleNamespace(poses=src.actors)
    old, before = _profile(original, bind)
    if portrait_surface:
        from portrait_strands import PortraitBrows

        if "identity" not in take:
            raise ValueError("--portrait-surface needs a baked portrait identity")
        groom = PortraitBrows(_Brows(brows, np.random.default_rng(630528)), src, detail)
        color = groom.tone
        new, _ = _profile(groom, bind)
        if not np.all((0 < color) & (color < 1)) or not np.all(
            (0 < groom.radius) & (groom.radius < 71e-6)
        ):
            raise ValueError("Invalid portrait brow radius or colour")
    else:
        groom = BrowFibres(src, detail, CAST[take["performer"]])
        new, after = _profile(groom, bind)
        if not (0.80 < new / old < 1.25 and abs(before - after) < 0.04):
            raise ValueError("Unexpected change to brow area or pigment")
    support = _Support(detail, detail.evaluate(face.vertices), _samples(groom.positions(bind)))
    radius = _samples(groom.radius)
    inverse = face.inverse[list(face.joints).index("head")]
    clearance = np.full(2, np.inf)
    first = groom.positions(src.at(0))
    for index in range(src.frames):
        frame = src.at(index)
        curves = groom.positions(frame)
        roots = original.positions(frame)[:, 0]
        actor = frame.poses["face"]
        if portrait_surface:
            np.testing.assert_array_equal(curves[: len(roots), 0], roots)
            # Check new roots separately against their moving triangles.
            tri = groom.faces[::6]
            w = groom.weights[::6, :, None]
            surface = (actor.vertices[tri] * w).sum(axis=1)
            normal = _unit((actor.normals[tri] * w).sum(axis=1))
            expected = surface - 0.00011 * normal
            np.testing.assert_allclose(curves[len(roots) :, 0], expected, rtol=0, atol=1e-12)
        else:
            np.testing.assert_array_equal(curves[:, 0], roots)
        head = actor.joints["head"] @ inverse

        def local(p):
            return (p - head[:3, 3]) @ head[:3, :3]

        skin = local(detail.evaluate(actor.vertices))
        depth = support.gap(skin, _samples(local(curves)))
        depth[:, 0] *= -1
        margin = depth - radius
        if not np.all(margin > 0):
            raise ValueError(f"Exposed root or buried brow shaft at frame {index}")
        clearance = np.minimum(clearance, [margin[:, 0].min(), margin[:, 1:].min()])
    np.testing.assert_array_equal(first, groom.positions(src.at(0)))
    print("Checked poses and anchored curves", src.frames, len(first))
    if portrait_surface:
        print(
            "Summed frontal area ratio and median linear hair RGB", new / old, np.median(color, axis=0)
        )
    else:
        print("Summed frontal area ratio and change in weighted melanin", new / old, after - before)
    print("Minimum root cover and free shaft gap in mm", clearance * 1000)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("project", type=Path)
    parser.add_argument("--portrait-surface", action="store_true", help="check fitted portrait curves")
    args = parser.parse_args()
    check(args.capture, args.project, portrait_surface=args.portrait_surface)
