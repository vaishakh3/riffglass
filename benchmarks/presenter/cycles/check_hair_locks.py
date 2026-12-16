"""Check a real fitted capture through the detail, parting and fine-lock passes.

No Blender or image output.
The assertions check curve shape, anchor positions and lower bob motion. They
do not prove hair self-collision, illumination, optical resolution or speed.
"""

import argparse
import gc
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]

from bridge import Source
import cycles_hair
import cycles_wave
from face_subdivision import FaceSubdivision
import groom
import hair_locks
import parting
from wave_motion import Flex, _Patch


def fitted(capture, bob):
    src = Source(capture.read_bytes())
    archive = Path(cycles_hair.__file__).resolve().parent.parent / "source" / "portrait.json.gz"
    detail = FaceSubdivision(src.actors["face"], archive, brows=src.actors["brows"])
    rig = SimpleNamespace(source=src, face_subdivision=detail)
    return cycles_hair._skin_triangles(rig), Flex(src) if bob else None


def comb(path, skin, bob, density):
    """The same seeded geometry as the two builders followed by refine and comb."""
    builder = cycles_wave if bob else cycles_hair
    pigments = []
    xyz, radius, counts = builder.strand_data(path, density=density, skin=skin, pigment=pigments)
    xyz = np.asarray(xyz, dtype="f")
    pigment = np.concatenate(pigments)
    locks, fringe = np.random.SeedSequence(461017, spawn_key=(7191, int(bob))).spawn(2)
    steps = 37 if bob else 25
    rows = np.flatnonzero(counts == steps)
    ids = np.r_[0, counts.cumsum()[:-1]][rows, None] + np.arange(steps)
    xyz[ids], pigment[rows] = groom._dress(xyz[ids], pigment[rows], bob, np.random.default_rng(locks), 1.0)
    extra = list(groom._fringe(path, skin, np.random.default_rng(fringe), density))
    xyz = np.concatenate([xyz, *[p.reshape(-1, 3) for p, _, _ in extra]])
    radius = np.concatenate([radius, *[r.ravel() for _, r, _ in extra]])
    counts = np.concatenate([counts, *[np.full(len(p), p.shape[1], dtype="i") for p, _, _ in extra]])
    pigment = np.concatenate([pigment, *[m for _, _, m in extra]])
    parting.swaths(xyz, radius, counts, pigment, bob=bob)
    parting.arrange(xyz, counts, path, skin, bob=bob)
    return xyz, radius, counts, pigment


def geometry(original, result, counts):
    p, r = original
    q, width, melanin = result
    root = np.r_[0, counts.cumsum()[:-1]]
    pinned = np.r_[root, root + 1, root + counts - 1]
    np.testing.assert_array_equal(q[pinned], p[pinned])
    np.testing.assert_array_equal(width[pinned], r[pinned])
    if not (np.isfinite(q).all() and np.all((width > 0) & (width < 80e-6))):
        raise ValueError("Invalid shaft position or radius")
    if not np.all((melanin > 0) & (melanin < 1)):
        raise ValueError("Unexpected melanin value")

    area = np.zeros(2)
    changed = 0
    for steps in np.unique(counts):
        rows = np.flatnonzero(counts == steps)
        for start in range(0, len(rows), 256):
            ids = root[rows[start : start + 256], None] + np.arange(steps)
            a, b = p[ids], q[ids]
            moved = np.any(a != b, axis=(1, 2))
            changed += moved.sum()
            if moved.any() and not parting._safe(b[moved], a[moved]).all():
                raise ValueError("A lock folded or stretched")
            for index, (pos, radii) in enumerate(((a, r), (b, width))):
                ds = np.linalg.norm(np.diff(pos, axis=1), axis=2)
                rr = radii[ids]
                area[index] += np.sum(ds * (rr[:, 1:] + rr[:, :-1]), dtype=float)
    print(len(counts), "curves,", len(p), "controls,", changed, "altered curves")
    print("Linear integral of diameter along the shafts", area, "ratio", area[1] / area[0])


def motion(p, q, flex):
    i = np.flatnonzero(p[:, 2] < 0.668)
    np.testing.assert_array_equal(i, np.flatnonzero(q[:, 2] < 0.668))
    a, b = _Patch(p[i]), _Patch(q[i])
    np.testing.assert_array_equal(a.flex, b.flex)
    frames = np.r_[np.arange(flex.frames), flex.frames - 0.2, 0.0, flex.frames * 0.25, 0.0]
    for t in frames:
        delta = flex.sample(t)
        if not np.array_equal(a.at(delta), b.at(delta)):
            raise ValueError(f"Flexible ends changed at frame {t}")
    print(len(i), "flexible bob controls matched across", len(frames), "poses")


def main(capture, project, density):
    if not 0 < density <= 1:
        raise ValueError("Expected 0 < --density <= 1")
    name = json.loads((project / "performance.json").read_bytes())["performer"]
    bob = name == "ines"
    skin, flex = fitted(capture, bob)
    gc.collect()
    path = project / "guides.npz"
    xyz, radius, counts, pigment = comb(path, skin, bob, density)
    print(name, density)
    print("Combed geometry SHA-256", hashlib.sha256(xyz).hexdigest())
    old = xyz.copy(), radius.copy()
    hair_locks.dress(xyz, radius, counts, pigment, bob=bob)
    hair_locks.accents(xyz, radius, counts, bob=bob)
    hair_locks.loosen(xyz, counts, parting._seam(path, skin), bob=bob, radius=radius)
    geometry(old, (xyz, radius, pigment), counts)
    if flex:
        motion(old[0], xyz, flex)
    print("Finished geometry SHA-256", hashlib.sha256(xyz).hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("project", type=Path)
    parser.add_argument("--density", type=float, default=0.45)
    main(**vars(parser.parse_args()))
