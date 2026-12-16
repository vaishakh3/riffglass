"""Run with NumPy only. No application instance or renderer is required."""

import argparse
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import tearfilm_soft as cornea
import time

import numpy as np
from bridge import Source
from face_subdivision import FaceSubdivision


def normal(triangles):
    a, b, c = triangles.transpose(1, 0, 2)
    raw = np.cross(b - a, c - a)
    area = np.linalg.norm(raw, axis=1)
    return raw / area[:, None], 0.5 * area


def area(uv):
    a, b, c = uv.transpose(1, 0, 2)
    s, t = (b - a).T
    u, v = (c - a).T
    return s * v - t * u


def check(args):
    source = Source(args.input.read_bytes())
    model = source.actors["face"]
    brows = source.actors["brows"]
    eyes = source.actors["eyes"]
    baseline = FaceSubdivision(model, args.archive, protected=False)
    m = FaceSubdivision(model, args.archive, brows=brows)
    # An affine stencil must commute with any rigid pose or linear shape mix.
    p = model.vertices.astype(float)
    matrix = np.array([[0.86, 0.1, -0.05], [-0.14, 0.97, 0.03], [0.29, -0.18, 1.02]])
    offset = np.array([0.031, -0.21, 0.52])
    assert np.max(np.abs(m.evaluate(p @ matrix + offset) - (m.evaluate(p) @ matrix + offset))) < 1.0e-12
    posed = p + model.deltas[0][0]
    assert np.allclose(
        m.evaluate(0.69 * p + 0.31 * posed),
        0.69 * m.evaluate(p) + 0.31 * m.evaluate(posed),
        rtol=0,
        atol=1.0e-12,
    )
    print(
        "controls, welded, refined, triangles", len(model.vertices), m.count, m.vertex_count, len(m.faces)
    )
    # Each side has its exact reversed partner save for the 92 perimeter segments.
    edge = np.stack((m.faces, np.roll(m.faces, -1, axis=1)), axis=-1).reshape(-1, 2)
    pairs, idx, cnt = np.unique(np.sort(edge, axis=1), axis=0, return_inverse=True, return_counts=True)
    idx = idx.ravel()
    assert (cnt == 1).sum() == 92 and cnt.max() == 2
    assert np.all(np.bincount(idx, np.sign(edge[:, 0] - edge[:, 1]))[cnt == 2] == 0)
    border = np.unique(pairs[cnt == 1])
    assert np.array_equal(border, np.sort(np.r_[m.neck, m.count + np.flatnonzero(~m.inside)]))
    assert np.array_equal(np.bincount(m.slots), [4 * len(p.faces) for p in model.parts])
    # The subdivision preserves both signed UV triangles of every old cell.
    prior = np.concatenate([p.faces for p in model.parts])
    ancestor = np.arange(len(prior)).reshape(-1, 2)[:, [0, 1, 0, 0, 1, 0, 1, 1]].ravel()
    old_area = area(model.uvs[prior].astype(float))[ancestor]
    new_area = area(m.loop_uv.astype(float).reshape(-1, 3, 2))
    assert np.array_equal(np.sign(old_area), np.sign(new_area))
    assert np.max(abs(new_area - 0.25 * old_area)) < 2.0e-8
    print("max UV area error", np.max(abs(new_area - 0.25 * old_area)))
    # Exact affine reproduction of triangle-sourced brow follicles and bindings.
    support = m.quads[m.brow_quads]
    lids = np.r_[m.rings["r-eye"][3:5], m.rings["l-eye"][3:5]]
    pins = np.unique(np.r_[lids.ravel(), m.neck, support.ravel(), m.rings["mouth"][1]])
    edgepins = np.flatnonzero(np.isin(m.pair, pins).all(1))
    nose = model.vertices[m.to_glb]
    full = baseline.evaluate(model.vertices)[: m.count]
    print(
        "max unprotected lid/brow displacement mm",
        *(float(np.linalg.norm(full[i] - nose[i], axis=-1).max() * 1000) for i in [lids, support])
    )
    bind = eyes.inverse[list(eyes.joints).index("head")]
    rims = cornea._seams(m)
    assert np.array_equal(np.sort(np.unique(m.canonical[rims])), np.sort(lids[::2].ravel()))
    globes = [next(p.faces for p in eyes.parts if p.name == key) for key in ("EyeR", "EyeL")]
    # Reduce only this isolated check's pose work by skipping unrelated actors.
    source.actors = {"face": model, "eyes": eyes}
    worst = (1.0, -1)
    min_area = float("inf")
    duration = 0
    frames = list(range(source.frames)) if not args.quick else [0, 11, 16, 23, 27, 40, 81, 104, 108, 119]
    maxshift = 0
    maxpin = 0
    for frame in frames:
        shot = source.at(frame)
        pose = shot.poses["face"].vertices
        p = pose[m.to_glb]
        assert np.array_equal(p[m.canonical], pose)
        start = time.process_time()
        z = m.evaluate(pose)
        normals = m.normals(z)
        duration += time.process_time() - start
        assert np.isfinite(z).all() and np.isfinite(normals).all()
        assert np.max(abs(np.linalg.norm(normals, axis=1) - 1)) < 1.0e-6
        assert np.array_equal(z[pins], p[pins])
        edge_midpoints = p[m.pair[edgepins]].mean(axis=1)
        assert np.array_equal(z[m.count + edgepins], edge_midpoints)
        brow_center = p[support[:, [0, 2]]].mean(axis=1)
        assert np.array_equal(z[m.count + len(m.pair) + np.flatnonzero(m.brow_quads)], brow_center)
        base_normal, _ = normal(pose[prior])
        refined, ar = normal(z[m.faces])
        value = np.sum(base_normal[ancestor] * refined, axis=-1)
        worst = min(worst, (float(value.min()), frame))
        min_area = min(min_area, float(ar.min()))
        maxshift = max(maxshift, float(np.linalg.norm(z[: m.count] - p, axis=1).max()))
        assert np.isfinite(value).all()
        eye = shot.poses["eyes"]
        rot = (eye.joints["head"] @ bind)[:3, :3]
        for row, globe in zip(rims, globes):
            native = pose[row] @ rot
            projected = z[m.canonical[row]] @ rot
            maxpin = max(maxpin, np.linalg.norm(native - projected, axis=-1).max())
            surface, visible = cornea._strip(projected, eye.vertices[globe] @ rot)
            assert np.isfinite(surface).all()
    print(
        "checked frames", len(frames), "max anchor error m", maxpin, "max vertex shift mm", maxshift * 1000
    )
    print("minimum triangle area mm²", min_area * 1.0e6, "worst source/child cosine and frame", worst)
    print("evaluate + normal CPU ms per frame", duration * 1000 / len(frames))
    assert min_area > 0 and worst[0] > 0 and maxpin == 0


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("input", type=Path)
    p.set_defaults(archive=Path(__file__).resolve().parent.parent / "source" / "portrait.json.gz")
    p.add_argument("--quick", action="store_true")
    if not __debug__:
        p.error("Re-enable assertions to verify the subdivision")
    check(p.parse_args())
