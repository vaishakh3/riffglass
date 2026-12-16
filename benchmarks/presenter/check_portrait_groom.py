"""Compare a portrait's selected groom with the original knot on the same head.

From the checkout root, run
python3 -B benchmarks/presenter/check_portrait_groom.py PHOTO LANDMARKS --density 0.68

This is a diagnostic of the *input* trace and bind geometry. It cannot measure
hair growth, the hidden side of a head, the quality of light transport, or
whether a person recognises the subject.
"""

import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from time import process_time

import numpy as np
from scipy.ndimage import binary_dilation
from scipy.spatial import cKDTree

from cycles.cycles_hair import _in_skin, _unit, strand_data
from head import SOURCE
from mara_hair import hair as knot
from meshfile import glb
from native_hair import _basis, native_hair
from portrait import source
from portrait.fit import fit, project
from portrait.groom import hair
from portrait.texture import _raster
from rig import template
from write_guides import write_guides


def _distances(values):
    return dict(mean=float(values.mean()), max=float(values.max()))


def _root_distance(body, camera, line):
    # First row of the two brow panels and the leading 15 temple lanes.
    panels = body["positions"][:4200].reshape(2, 70, 30, 3)
    root = np.concatenate((panels[0, 42:0:-1, 0], panels[1, :43, 0]))
    edge = project(root * 100, camera)[0]
    q = line[:, None] - edge[:-1]
    v = np.diff(edge, axis=0)
    t = np.clip((q * v).sum(-1) / np.maximum(1e-12, (v * v).sum(-1)), 0, 1)
    distance = np.linalg.norm(q - t[..., None] * v, axis=2).min(1)
    return _distances(distance)


def _depth(part, camera, shape):
    xy, z = project(part["positions"] * 100, camera)
    if (z <= 0).any() or not np.isfinite(xy).all():
        raise ValueError("Hair is behind the calibrated camera")
    # Half-resolution, two-sided, pinhole coverage. Use reciprocal depth.
    xy = (xy + 0.5) / 2 - 0.5
    out = np.zeros(shape)
    faces = part["triangles"]
    inverse = 1 / z[faces]
    for x, y, i, w in _raster(xy, faces, shape):
        np.maximum.at(out, (y, x), np.einsum("ij,ij->i", inverse[i], w))
    return out


def _edge_distance(face, hair_depth, line):
    front = hair_depth > face
    boundary = (face > 0) & ~front & binary_dilation(front)
    if not boundary.any():
        raise ValueError("No visible hair and skin boundary in the portrait")
    edges = (np.stack(np.where(boundary)[::-1], axis=1) + 0.5) * 2 - 0.5
    return _distances(cKDTree(edges).query(line)[0])


def _roots(p, skin):
    n = _unit((p - [0, -0.05, 0.746]) / np.square([0.070, 0.092, 0.090]))
    depth = 1000 * _in_skin(p, n, skin)
    if not len(depth) or not np.all((depth > 0) & (depth < 0.7)):
        raise ValueError("Unplanted guide or missed surface at a tested root")
    return dict(count=len(p), minMm=float(depth.min()), maxMm=float(depth.max()))


def _guides(kit):
    buffer = BytesIO()
    write_guides(buffer, kit)
    return buffer.getvalue()


def check(photo, landmarks, density=0.68, style=None):
    if not 0 < density <= 1:
        raise ValueError("Choose hair density in (0, 1]")
    _, im, ann = source.load(photo, landmarks)
    style = style or ann["groom"]
    if style not in ("textured", "ponytail", "loose-knot"):
        raise ValueError("Select a fitted groom via --style or the portrait annotation")
    line = np.asarray(ann["contours"]["hairline"], float)
    head, poses = template(
        "mira",
        {},
        refine=True,
        mandible=True,
        nasal_shape=True,
        alar_roll=True,
        smile_shape=True,
        sockets=True,
        chin_shape=True,
        incisor_contours=True,
        portrait_map=True,
        independent_cheeks=True,
    )
    head, _, camera, *_ = fit(head, poses, SOURCE, ann)
    index = {key: i for i, key in enumerate(head)}
    quads = [SOURCE["f"][i] for i in SOURCE["regions"]["skin"]]
    q = np.array([[index[j] for j, _ in quad] for quad in quads])
    face = dict(
        name="Face",
        positions=np.asarray(list(head.values())),
        triangles=q[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3),
    )
    shape = ((im["height"] + 1) // 2, (im["width"] + 1) // 2)
    depth = _depth(face, camera, shape)
    skin = _basis(face["positions"][face["triangles"]])
    skin = skin[skin[:, :, 2].max(1) > 0.658]
    report = dict(
        imageSha256=im["sha256"],
        actor=ann["identity"],
        style=style,
        tracePoints=len(line),
        rasterSize=shape[::-1],
        units="original source pixels, in sample",
    )
    for label, build in (("knot", lambda: knot(head)), ("fitted", lambda: hair(head, camera, line, style))):
        stamp = process_time()
        kit = build()
        cpu = process_time() - stamp
        guides = _guides(kit)
        native = native_hair(kit, face, bob=False)
        blob = glb(native)
        main = _depth(native[0], camera, shape)
        all_hair = np.maximum(main, _depth(native[1], camera, shape))
        item = dict(
            leadingRowPx=_root_distance(native[0], camera, line),
            visiblePanelsPx=_edge_distance(depth, main, line),
            visiblePanelsAndWispsPx=_edge_distance(depth, all_hair, line),
            nativeTriangles=sum(len(part["triangles"]) for part in native),
            nativeGlbBytes=len(blob),
            nativeGlbSha256=sha256(blob).hexdigest(),
            guideBytes=len(guides),
            guideSha256=sha256(guides).hexdigest(),
            buildCpuSeconds=cpu,
        )
        report[label] = item
        if label == "knot":
            continue
        with np.load(BytesIO(_guides(native)), allow_pickle=False) as archive:
            counts = archive["counts"]
            item["nativeRoots"] = _roots(archive["fibres"][(counts.cumsum() - counts)[counts == 7]], skin)
        stamp = process_time()
        p, _, k = strand_data(BytesIO(guides), skin=skin, density=density)
        item["cycles"] = dict(
            density=density,
            strands=len(k),
            controls=len(p),
            strandCpuSeconds=process_time() - stamp,
            outerRoots=_roots(p[(k.cumsum() - k)[(k == 25) | (k == 73)]], skin),
        )
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("photo", type=Path)
    parser.add_argument("landmarks", type=Path)
    parser.add_argument("--style", choices=("textured", "ponytail", "loose-knot"))
    parser.add_argument("--density", type=float, default=0.68)
    try:
        print(json.dumps(check(**vars(parser.parse_args())), indent=2, allow_nan=False))
    except (ValueError, OSError, KeyError, TypeError) as exc:
        parser.exit(1, f"Groom check failed. {exc}\n")
