"""Check a fitted crew, signed breathing and the jaw cut on a Cycles capture."""

import argparse
from pathlib import Path

import numpy as np

from bridge import Source
from check_fabric import WEIGHTS, _area_controls, _orientation
from clearance import MARGIN, PAD, boxes, check_pair, mesh, near, require
import fabric
import neck_drape


def check(source):
    shot = neck_drape.tailor(source)
    head, body = (shot.actors[k] for k in ("face", "outfit"))
    require(not body.joints, "Expected rigid wardrobe motion")
    require(head.deltas is source.actors["face"].deltas, "Facial expression channels changed")
    for target, keys in shot.tracks:
        if target.get("node") == body.index and target["path"] == "weights":
            require((abs(keys) <= 1).all(), "Capture uses an inhale outside the signed range")

    def chain(actor):
        return np.stack((actor.vertices, actor.deltas[0][0]), axis=1).astype(float) * 1000

    old, new = chain(source.actors["outfit"]), chain(body)
    # The two copies of the angular wrap can differ by sin(2π) roundoff.
    _, first, weld = np.unique(old.round(7), axis=0, return_index=True, return_inverse=True)
    weld = weld.ravel()
    require(abs(new - new[first[weld]]).max() < 2e-7, "A sewn edge opened")
    parts = {p.name: p.faces for p in body.parts}
    faces = np.vstack(list(parts.values()))
    lower = _orientation(old, new, faces)
    slope = body.deltas[0][1]
    ends = np.stack((body.normals - slope, body.normals + slope), axis=1)
    cosign = np.einsum("nac,nktc->nakt", _area_controls(new, faces), ends[faces])
    require((cosign > 0).all(), "Reversed normal within the signed breath")
    print("Minimum relative area bound", round(lower, 4))

    # Check the turned rib against the other panels, excluding only
    # triangles sharing a vertex of their original welded contact.
    left = parts.pop("OutfitRoll")
    right = np.vstack(list(parts.values()))
    a, b = mesh(new, left), mesh(new, right)
    pad = MARGIN + PAD
    pairs = near(boxes(a, WEIGHTS), boxes(b, WEIGHTS), pad)
    i, j = pairs.T
    adjacent = (weld[left[i, :, None]] == weld[right[j, None, :]]).any(axis=(1, 2))
    pairs = pairs[~adjacent]
    witness = check_pair(a, b, pairs, WEIGHTS, pad)
    require(witness is None, f"Unresolved rib contact at {witness}")
    print("Swept rib pairs", len(pairs), "clearance mm", MARGIN)

    # Select corresponding indices before the warp. The upper neck can
    # flex with the head. Check the split at every displayed pose.
    cut = fabric._panel(parts["OutfitNeck"][:15 * 46 * 2], 16)[0]
    upper = source.actors["face"].vertices
    index = np.linalg.norm(upper[:, None] * 1000 - old[cut, 0], axis=2).argmin(axis=0)
    require(len(np.unique(index)) == 46, "Unexpected jaw cut")
    require(abs(head.normals[index] - body.normals[cut]).max() < 1e-5, "Jaw normals diverged")
    worst = 0.0
    for frame in range(shot.frames):
        pose = shot.at(frame).poses
        gap = pose["face"].vertices[index] - pose["outfit"].vertices[cut]
        error = float(abs(gap).max()) * 1000
        require(error < 1e-4, f"Jaw seam opened at frame {frame}")
        worst = max(worst, error)
    print("Frames", shot.frames, "max seam error mm", worst)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("--fabric", action="store_true", help="check the combined garment fit")
    args = parser.parse_args()
    src = Source(args.capture.read_bytes())
    check(fabric.tailor(src) if args.fabric else src)
