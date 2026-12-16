"""One level of constrained Catmull-Clark for the presenter skin.

The input remains the SDK pose, in native metres. The output is a separate
display mesh. A single geometry vertex is shared across materials and UV cuts.
"""

import gzip
import json
from pathlib import Path

import numpy as np


_REGIONS = {"Face": ("skin",), "Neck": ("neck",), "Socket": ("r-eye", "l-eye"), "Mouth": ("mouth",)}
_DIAGONAL = [0, 1, 2, 0, 2, 3]


def _edges(q):
    """Index undirected sides, retaining incidence and both adjacent faces."""
    sides = np.stack((q, np.roll(q, -1, axis=1)), axis=-1).reshape(-1, 2)
    pair, inverse, counts = np.unique(
        np.sort(sides, axis=1), axis=0, return_inverse=True, return_counts=True
    )
    inverse = inverse.reshape(-1)
    if counts.max() != 2 or np.count_nonzero(counts == 1) != 46:
        raise ValueError("Expected a manifold head ending in the 46-edge neck ring")
    start = np.cumsum(counts) - counts
    order = np.argsort(inverse, kind="stable")
    left = order[start]
    right = order[start + counts - 1]
    inside = counts == 2
    if not np.array_equal(sides[left[inside]], sides[right[inside], ::-1]):
        raise ValueError("Inconsistent quad orientation")
    return pair, inverse.reshape(-1, 4), left // 4, right // 4, inside


def _brow_support(p, q, brow):
    """Mark whole original triangles supporting the pre-bound brow follicles."""
    selected = np.zeros(len(q), bool)
    if brow is None:
        return selected
    skin = p[q]
    lower, upper = skin.min(1), skin.max(1)
    # Test in the bind pose only. A modest pad includes the brow root caps.
    x = brow[:, 0]
    for l in np.arange(-0.056, 0.056, 0.004):
        row = brow[(x >= l) & (x < l + 0.004)]
        if len(row):
            selected |= (row.min(0) - 0.00055 <= upper).all(1) & (row.max(0) + 0.00055 >= lower).all(1)
    return selected


class FaceSubdivision:
    """Build the static correspondence once. Only evaluate() runs per pose."""

    def __init__(self, actor, archive, *, brows=None, strength=1.0, protected=True):
        if not 0 <= strength <= 1:
            raise ValueError("Subdivision strength must be between 0 and 1")
        root = json.loads(gzip.decompress(Path(archive).read_bytes()))["head"]
        quads = np.asarray(root["f"], dtype=np.int32)
        if (
            actor.name != "face"
            or actor.uvs is None
            or actor.colors is not None
            or {p.name for p in actor.parts} != set(_REGIONS)
        ):
            raise ValueError("Expected the four named presenter face materials")
        self.ids = ids = np.asarray([i for i, *_ in root["v"]], dtype=np.int32)
        order, slots, draw = [], [], []
        for slot, part in enumerate(actor.parts):
            rows = [i for key in _REGIONS[part.name] for i in root["regions"][key]]
            if len(part.faces) != 2 * len(rows):
                raise ValueError("Retained quads do not match " + part.name)
            order.extend(rows)
            slots.extend([slot] * len(rows))
            draw.append(part.faces)
        q = np.searchsorted(ids, quads[order, :, 0])
        self.quads = q
        self.rings = {key: np.searchsorted(ids, value) for key, value in root["rings"].items()}
        self.neck = np.searchsorted(ids, root["neck"])
        self.count = nv = len(ids)
        # Map by original triangle *corners*, independent of glTF vertex order.
        # Assert every split copy has the same rig and deltas before welding it.
        triangles = np.concatenate(draw).astype(np.intp).reshape(-1, 6)
        corners = q[:, _DIAGONAL]
        to_glb = np.full(nv, -1, dtype=np.intp)
        to_glb[corners] = triangles
        canonical = np.full(len(actor.vertices), -1, dtype=np.intp)
        canonical[triangles] = corners
        if (to_glb < 0).any() or (canonical < 0).any() or not np.array_equal(canonical[triangles], corners):
            raise ValueError("The SDK triangle ordering no longer matches the source")
        for arr in (actor.vertices, *[delta for delta, _ in actor.deltas], *actor.shares):
            if not np.array_equal(arr, arr[to_glb[canonical]]):
                raise ValueError("A seam copy has a different position or motion binding")
        self.to_glb, self.canonical = to_glb, canonical
        uv = actor.uvs[triangles].astype(float)
        if not np.array_equal(uv[:, [0, 2]], uv[:, [3, 4]]):
            raise ValueError("Unexpected internal UV cut on a retained quad")
        uv = uv[:, [0, 1, 2, 5]]
        # Retain the two exact linear charts of every source quad. This preserves
        # tangent handedness even on narrow texture triangles at the ears.
        edge_uv = 0.5 * (uv + np.roll(uv, -1, axis=1))
        mid_uv = np.broadcast_to(0.5 * (uv[:, 0:1] + uv[:, 2:3]), uv.shape)
        uvc = np.stack((uv, edge_uv, mid_uv, np.roll(edge_uv, 1, axis=1)), axis=2)
        self.loop_uv = uvc[:, :, _DIAGONAL].reshape(-1, 2).astype("f")
        self.slots = np.repeat(np.asarray(slots, dtype=np.intc), 8)
        pair, e, left, right, inside = _edges(q)
        self.pair, self.edge_ids = pair, e
        self.left, self.right, self.inside = left, right, inside
        if not np.array_equal(np.unique(pair[~inside]), np.sort(self.neck)):
            raise ValueError("Unexpected open ring")
        # The lower actor shares this pinned ring. Keep its exact shading
        # normals on the cut and interpolate them at the new edge midpoints.
        bind = actor.normals[to_glb].astype(float)
        self.cut = np.r_[self.neck, nv + np.flatnonzero(~inside)]
        self.cut_normals = np.concatenate((bind[self.neck], bind[pair[~inside]].mean(axis=1)))
        self.vertex_count = nv + len(pair) + len(q)
        midpoint = nv + e
        center = nv + len(pair) + np.arange(len(q))[:, None]
        self.children = np.stack(
            (q, midpoint, np.broadcast_to(center, q.shape), np.roll(midpoint, 1, axis=1)), axis=2
        ).reshape(-1, 4)
        # Fixed diagonals avoid tessellation flips during the lip and blink poses.
        self.faces = self.children[:, _DIAGONAL].reshape(-1, 3).astype(np.intc)

        # Pre-index the one-ring reduction. Interior valence can vary.
        degree = np.bincount(q.ravel())
        self.valence = degree[:, None].astype(float)
        self.offset = np.cumsum(degree) - degree
        by_vertex = np.argsort(q.ravel(), kind="stable")
        self.face_row = by_vertex // 4
        self.other = np.roll(q, -1, axis=1).ravel()[by_vertex]
        self.brow_quads = np.zeros(len(q), bool)
        w = np.ones(nv)
        if protected:
            # Rigid attachment bands are defined by the donor's ordered rings.
            # At the tear duct and lip corners the narrowest cells can collapse
            # during a blink or seal. Keep their two original triangular maps.
            lateral = np.abs(actor.vertices[to_glb, 0])
            for name in ("r-eye", "l-eye"):
                # Rings 3 and 4 anchor the waterline and both rows of lashes.
                values = [0.8, 0.62, 0.23, 0.0, 0.0, 0.33, 0.77, 1.0]
                area = self.rings[name]
                w[area] = np.asarray(values)[:, None]
                w[area[:5]] *= np.clip((lateral[area[:5]] - 0.020) / 0.004, 0.0, 1.0)
            # Preserve interior lip closure. Let the vermilion round into the skin.
            w[self.rings["mouth"]] = np.array([0.12, 0.0, 0.05, 0.22, 0.52, 0.81, 0.95, 1.0])[:, None]
            corners = self.rings["mouth"][:4]
            w[corners] *= np.clip((0.019 - lateral[corners]) / 0.003, 0.0, 1.0)
            # The mouth lining has severe folds around the incisors. Its
            # external neighbours still transition to the smoothed lip.
            mouth = next(i for i, part in enumerate(actor.parts) if part.name == "Mouth")
            w[q[np.asarray(slots) == mouth]] = 0.0
            if brows is not None:
                self.brow_quads = _brow_support(actor.vertices[to_glb], q, brows.vertices)
                w[q[self.brow_quads]] = 0
        # The neck is stitched to a separate, independently animated actor.
        w[self.neck] = 0
        self.vertex_weight = (strength * w)[:, None]
        self.edge_weight = (strength * np.mean(w[pair], axis=1) * inside)[:, None]
        self.face_weight = (strength * np.mean(w[q], axis=1))[:, None]
        if protected:
            # A few long, sparse cells under the chin would otherwise retract
            # by 5 mm. Bound all individual shape changes, keeping the same linear weights
            # for all expressions, camera angles and intermediate frames.
            shifts = np.zeros(self.vertex_count)
            for pose in [actor.vertices] + [actor.vertices + delta for delta, _ in actor.deltas]:
                rest = pose[to_glb].astype(float)
                original = np.concatenate((rest, rest[pair].mean(axis=1), rest[q[:, [0, 2]]].mean(axis=1)))
                shifts = np.maximum(shifts, np.linalg.norm(self.evaluate(pose) - original, axis=1))
            factor = 0.001 / np.maximum(0.001, shifts)
            self.vertex_weight *= factor[:nv, None]
            self.edge_weight *= np.minimum(factor[nv : nv + len(pair)], factor[:nv][pair].mean(1))[:, None]
            self.face_weight *= np.minimum(factor[nv + len(pair) :], factor[:nv][q].mean(1))[:, None]

    def evaluate(self, vertices):
        """Only a few indexed sums. No topology searches or fitting per frame."""
        p = np.asarray(vertices[self.to_glb], dtype=np.float64)
        q = p[self.quads]
        face = np.mean(q, axis=1)
        center = 0.5 * (q[:, 0] + q[:, 2])
        center += self.face_weight * (face - center)
        mid = 0.5 * (p[self.pair[:, 0]] + p[self.pair[:, 1]])
        mid += self.edge_weight * 0.25 * (face[self.left] + face[self.right] - 2 * mid)
        # Classic (F + 2R + (n - 3)P) / n, folded into an offset.
        total = np.add.reduceat(face[self.face_row] + p[self.other], self.offset, axis=0)
        n = self.valence
        p += self.vertex_weight * (total - 2 * n * p) / (n * n)
        return np.concatenate((p, mid, center))

    def normals(self, p):
        """One normal per *geometric* vertex, including every material seam."""
        q = self.children
        normal = np.cross(p[q[:, 2]] - p[q[:, 0]], p[q[:, 3]] - p[q[:, 1]])
        flat = q.ravel()
        sums = np.stack(
            [np.bincount(flat, np.repeat(row, 4), minlength=len(p)) for row in normal.T], axis=1
        )
        sums[self.cut] = self.cut_normals
        return sums / np.maximum(np.linalg.norm(sums, axis=1, keepdims=True), 1.0e-16)
