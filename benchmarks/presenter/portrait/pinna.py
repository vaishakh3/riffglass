"""Shape and shade the outer ear in donor space. All distances are in mm."""

import numpy as np

from .surface import skin_ids
from .texture import _raster, _smooth


def _relief(q, keys):
    # Isolate the two pinnae on the adult template. A spatial box alone
    # also moves scalp vertices under the rim. Protect all four fit anchors.
    ids = np.asarray(keys)
    active = ((5414 <= ids) & (ids <= 5769)) | ((12013 <= ids) & (ids <= 12366))
    # These two additional posterior attachments also feed the scalp fit.
    active &= ~np.isin(ids, [5440, 12044, 5769, 12366, 5761, 12358])
    x, y, z = q[active].T
    # The upper right ear sits slightly higher and further out on the donor.
    bias = (x < 0) * _smooth(y, 695, 726)
    a, y = abs(x) - 0.56 * bias, y - 2.65 * bias
    weight = _smooth(a, 63, 69) * _smooth(z, 24, 31) * (1 - _smooth(z, 52, 59))
    weight *= _smooth(y, 679, 685) * (1 - _smooth(y, 736, 743))

    def bell(v, width):
        return np.exp(-((v / width) ** 2))

    def patch(height, depth, h, d):
        return bell(y - height, h) * bell(z - depth, d)

    # Roll the helix over the scapha. The antihelix arcs toward the lobe
    # and divides above the concha. Lift its forward branch separately.
    rim = patch(734.8, 45, 8, 11)
    groove = patch(725, 39, 5.5, 8)
    branch = bell(y - 720.5 - 0.39 * (z - 39), 3.1) * bell(z - 40, 5.3)
    ridge = bell(z - 36.5 - 0.023 * (y - 715) ** 2, 3.8) * bell(y - 714, 11)
    bowl = patch(711, 42, 6, 6)
    notch = patch(701, 49, 3.4, 6.8)
    lobe = patch(689, 49, 6.5, 9)
    taper = bell(y - 687, 7) * _smooth(a, 67, 72)
    outer = patch(715, 31, 5, 5)
    anti = patch(706, 43, 3.8, 4.3)
    tragus = patch(711, 53, 5, 4.5)
    root = patch(717, 53, 4, 5.5)

    dx = -rim - 1.1 * groove + 0.66 * branch + 1.38 * ridge - 0.73 * bowl - 0.9 * notch
    dx += -0.86 * lobe - 0.63 * taper - 1.27 * outer + 0.66 * anti + 0.82 * tragus - 0.42 * root
    dy = 2.0 * rim - 1.26 * lobe + 1.65 * taper - 0.29 * notch + 0.54 * anti
    dz = 1.6 * rim - 0.91 * groove + 0.83 * branch + 2.44 * ridge - 1.9 * bowl
    dz += -0.9 * notch + 1.14 * lobe + 0.8 * anti + 0.6 * tragus
    result = np.zeros_like(q)
    result[active] = weight[:, None] * np.column_stack((np.sign(x) * dx, dy, dz))
    return result


def sculpt(meshes, q, keys, source):
    """Apply one static correction to every pose. Leave heavily stretched fits alone."""
    delta = _relief(q, keys)
    index = {k: i for i, k in enumerate(keys)}
    quad = np.array([[index[i] for i, _ in row] for row in source["f"]])
    tri = quad[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
    tri = tri[delta[tri].any(axis=(1, 2))]

    def normals(p):
        a, b, c = p[tri].transpose(1, 0, 2)
        return np.cross(b - a, c - a)

    # Constrain the change relative to both the donor and the solved pose.
    # Do not use the number of expression targets to decide the neutral shape.
    fitted = meshes[0]
    donor, before = normals(q), normals(fitted)
    for strength in (1, 0.5, 0.25):
        after = normals(fitted + strength * delta)
        ratio = (after * donor).sum(1) / (donor * donor).sum(1)
        change = (after * before).sum(1)
        area = (before * before).sum(1)
        if ((ratio > 0.32) & (ratio < 2.8) & (change > 0.5 * area) & (change < 1.8 * area)).all():
            meshes += strength * delta
            return


def _cavity(p, normal, tri):
    """Approximate local self-occlusion from the solid angle of nearby facets."""
    x, y, z = p.T
    ear = (abs(x) > 58) & (665 < y) & (y < 757) & (14 < z) & (z < 69)
    result = np.zeros(len(p))
    for sign in (1, -1):
        side = ear & (sign * x > 0)
        a, b, c = p[tri[side[tri].any(1)]].transpose(1, 0, 2)
        area = 0.5 * np.cross(b - a, c - a)
        size = np.linalg.norm(area, axis=1)
        centre = (a + b + c) / 3
        # Pair only facing patches within the same ear. The disk-area
        # term limits the influence of a large adjacent triangle.
        indices = np.flatnonzero(side)
        for first in range(0, len(indices), 64):
            rows = indices[first : first + 64]
            ray = centre[None] - p[rows, None]
            r2 = np.maximum(np.einsum("ijk,ijk->ij", ray, ray), 1e-7)
            receive = np.einsum("ijk,ik->ij", ray, normal[rows]).clip(0)
            cast = np.einsum("ijk,jk->ij", ray, -area).clip(0)
            gain = np.exp(-r2 / 144) * receive * cast / (r2 * (np.pi * r2 + size))
            result[rows] = gain.sum(1)
    return result


def absorption(face, shape):
    """Warm the cartilage folds on the compressed ear UVs without a fixed light direction."""
    p, tri = face["positions"] * 100, face["triangles"]
    x, y, z = p.T
    # Separate the vascular tint under the upper rim and the lower notch
    # from geometric occlusion in the bowl. Follow the fitted rim height.

    ids = skin_ids()
    top = np.where(x < 0, y[ids == 5414][0], y[ids == 12013][0])
    y = 693 + (y - 693) * 45 / (top - 693)

    def fold(h, d, ry, rz):
        return np.exp(-(((y - h) / ry) ** 2 + ((z - d) / rz) ** 2))

    cavity = _cavity(p, face["normals"], tri)
    tissue = 0.44 * fold(727, 39, 5.3, 8) + 0.28 * fold(701, 48, 2.8, 6.5)
    weight = _smooth(abs(x), 62, 69) * _smooth(z, 23, 28) * (1 - _smooth(z, 53, 61))
    weight *= _smooth(y, 679, 695) * (1 - _smooth(y, 732, 741))
    field = weight * (1.03 * cavity + tissue + 0.16 * fold(715, 42, 6, 7.5))

    # Only a few columns span the entire concha. Integrate four horizontal
    # subsamples without allocating a complete supersampled face texture.
    h, w = shape
    out = np.zeros(shape, dtype=np.float32)
    tri = tri[field[tri].any(axis=1)]
    if len(tri):
        uv = face["uv"] * [4 * w, h] - 0.5
        for u, v, i, bary in _raster(uv, tri, (h, 4 * w)):
            values = np.einsum("ij,ij->i", bary, field[tri[i]])
            np.add.at(out, (v, u // 4), 0.25 * values)
    return out.clip(0, 0.7)
