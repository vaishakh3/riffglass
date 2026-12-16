"""Check a sampled presenter wardrobe over the entire signed inhale range, without Blender."""

import argparse
from pathlib import Path

import numpy as np

from bridge import Source
from clearance import PAD, boxes, check_pair, mesh, near, require
import fabric


# A performance has normalized shape weights between -1 and +1. The common
# body translation cancels when comparing any two panels from the same actor.
WEIGHTS = np.array([[1.0, -1.0], [1.0, 1.0]])


def _area_controls(chain, faces):
    # Both triangle edges are linear polynomials. Their cross product is
    # a quadratic Bézier curve, contained in the hull of these three vectors.
    ends = np.einsum("ka,vac->kvc", WEIGHTS, chain)
    a, b, c = ends[:, faces].transpose(2, 0, 1, 3)
    x, y = b - a, c - a
    outer = np.cross(x, y)
    mid = (np.cross(x[0], y[1]) + np.cross(x[1], y[0])) * 0.5
    return np.stack((outer[0], mid, outer[1]), axis=1)


def _orientation(old, new, faces):
    a = _area_controls(old, faces)
    b = _area_controls(new, faces)
    bound = np.sum(a * a, axis=2).max(axis=1)
    # Any dot product between the two hulls is bounded by the smallest
    # pairwise dot. This positive value also bounds the relative area.
    dots = (a @ b.transpose(0, 2, 1)).min(axis=(1, 2))
    require((bound > 0).all() and (dots > 0).all(), "Triangle orientation not established")
    return float((dots / bound).min())


def _separation(old, new, parts):
    changed = (old != new).any(axis=(1, 2))

    by_name = {p.name.removeprefix("Outfit"): p.faces for p in parts}

    def group(names):
        if isinstance(names, str):
            names = (names,)
        return np.concatenate(
            [f for k, f in by_name.items() if k in names or (k[-1] in "LR0123" and k[:-1] in names)]
        )

    def check(first, second, margin, *, retain=False):
        left, right = group(first), group(second)
        a, b = mesh(new, left), mesh(new, right)
        pad = margin + PAD
        pairs = near(boxes(a, WEIGHTS), boxes(b, WEIGHTS), pad)
        if retain:
            # The knitted collars already fold into their yoke or throat.
            # Permit existing contacts only when both triangles keep exactly
            # the same positions and signed motion as in the original rig.
            pairs = pairs[changed[left[pairs[:, 0]]].any(1) | changed[right[pairs[:, 1]]].any(1)]
        witness = check_pair(a, b, pairs, WEIGHTS, pad)
        require(witness is None, f"Unresolved cloth separation {first} / {second} at {witness}")
        print(first, "vs", second, "mm", margin, "swept candidates", len(pairs))

    if any(p.name == "OutfitDenimR" for p in parts):
        check("Binding", "Neck", 0.01, retain=True)
        check(("Stand", "Point"), ("Binding", "Neck"), 0.5)
        check(("Denim", "Facing", "Hem"), ("Binding", "Jersey"), 0.01)
        check(("Point", "Stand"), "Jersey", 0.01)
        check(("Point", "Hem"), "Denim", 0.01)
    else:
        check("Roll", ("Neck", "Yoke", "R", "L", "Back", "Lock"), 0.01, retain=True)


def check(source):
    native = source.actors["outfit"]
    require(not native.joints, "Expected a presenter wardrobe with one common rigid transform")
    for target, keys in source.tracks:
        if target.get("node") == native.index and target["path"] == "weights":
            require((abs(keys) <= 1).all(), "Capture uses an inhale weight outside the checked range")
    fitted = fabric.tailor(source).actors["outfit"]
    require(fitted.parts is native.parts and fitted.uvs is native.uvs, "Changed garment topology or UVs")

    def chain(actor):
        return np.stack((actor.vertices, actor.deltas[0][0]), axis=1).astype(float) * 1000

    old, new = chain(native), chain(fitted)
    for values in (*fabric.fields(fitted), new, fitted.normals, fitted.deltas[0][1]):
        require(np.isfinite(values).all(), "Non-finite cloth field")
    # Gather all split copies with coincident position and motion.
    _, first, ids = np.unique(old, axis=0, return_index=True, return_inverse=True)
    require(np.array_equal(new, new[first[ids.ravel()]]), "A material seam opened")
    minimum = 1.0
    for part in native.parts:
        if part.name in ("OutfitBrass", "OutfitEyelets", "OutfitNeck"):
            v = np.unique(part.faces)
            require(np.array_equal(old[v], new[v]), "Pinned surface moved")
        if part.name.startswith(("OutfitBinding", "OutfitStand", "OutfitPoint")):
            # No corner normal may cross the geometric tangent plane, even
            # through the narrowest part of the rounded turn at full inhale.
            v = part.faces
            normal, slope = fitted.normals[v], fitted.deltas[0][1][v]
            ends = np.stack((normal - slope, normal + slope), axis=2)
            cosign = np.einsum("nac,nktc->nakt", _area_controls(new, v), ends)
            require((cosign > 0).all(), f"Reversed fabric normal in {part.name}")
        for lo in range(0, len(part.faces), 4096):
            minimum = min(minimum, _orientation(old, new, part.faces[lo : lo + 4096]))
    count = sum(len(p.faces) for p in native.parts)
    print("vertices", len(old), "seam copies", len(old) - len(first), "triangles", count)
    print("relative area lower bound", round(minimum, 4))
    move = np.linalg.norm(new[:, 0] - old[:, 0], axis=1)
    print("largest rest adjustment mm", round(float(move.max()), 3))
    _separation(old, new, native.parts)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    check(Source(parser.parse_args().capture.read_bytes()))
