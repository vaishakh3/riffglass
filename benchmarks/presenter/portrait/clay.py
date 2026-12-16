"""Inspect presenter skin in clay from the fitted camera. No portrait pixels are read.

Run from benchmarks/presenter with
python3 -m portrait.clay start.npz candidate.npz views
Supply actual skin vertices in millimetres for either neutral or posed views.
"""

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

from .fit import ORIGIN
from .texture import _raster


ANGLES = (-90, -75, -30, -15, 0, 15, 30, 75, 90)
LIGHTS = {"axial": (-0.24, 0.56, 1), "left": (-1, 0.28, 0.29), "right": (1, 0.28, 0.29)}
PIVOT = np.array([0, 742, 53])  # centre of the cranium, in native millimetres


def _unit(a):
    return a / np.maximum(1e-12, np.linalg.norm(a, axis=-1, keepdims=True))


def _surface(q, tris, ids):
    """Angle-weighted normals shared across UV cuts, plus local diffuse occlusion."""
    p, f = np.asarray(q, dtype=float), np.asarray(tris)
    if (
        p.ndim != 2
        or p.shape[1] != 3
        or not np.isfinite(p).all()
        or f.ndim != 2
        or f.shape[1] != 3
        or not len(f)
        or not np.issubdtype(f.dtype, np.integer)
        or f.min() < 0
        or f.max() >= len(p)
    ):
        raise ValueError("Expected finite N by 3 skin vertices and indexed triangles")
    if ids is None:
        index = np.arange(len(p))
    else:
        if np.shape(ids) != (len(p),) or not np.issubdtype(np.asarray(ids).dtype, np.integer):
            raise ValueError("Expected an integer geometry ID per vertex")
        _, first, index = np.unique(ids, return_index=True, return_inverse=True)
        index = index.reshape(-1)
        if not np.allclose(p[first[index]], p, rtol=0, atol=1e-5):
            raise ValueError("Split copies of one geometry vertex must coincide")
    v = p[f].transpose(1, 0, 2)
    cross = np.cross(v[1] - v[0], v[2] - v[0])
    scale = np.linalg.norm(cross, axis=1)
    face = _unit(cross)
    n = np.zeros_like(p)
    for k in range(3):
        a, b = v[k - 1] - v[k], v[(k + 1) % 3] - v[k]
        angle = np.arctan2(scale, np.einsum("ij,ij->i", a, b))
        np.add.at(n, index[f[:, k]], face * angle[:, None])
    n = _unit(n[index])
    # Approximate the solid angle subtended by nearby opposing facets.
    # This is object-space, so a concavity stays shaded as the head turns.
    centers = v.mean(0)
    tree = cKDTree(centers)
    ambient = np.ones(len(p))
    for start in range(0, len(p), 384):
        block = slice(start, start + 384)
        dist, j = tree.query(p[block], k=min(len(f), 96))
        j = j.reshape(len(p[block]), -1)
        dist = dist.reshape(j.shape)
        ray = _unit(centers[j] - p[block, None])
        cosine = np.maximum(0, np.einsum("ijk,ik->ij", ray, n[block]))
        facing = np.maximum(0, -np.einsum("ijk,ijk->ij", ray, face[j]))
        area = 0.5 * scale[j]
        omega = area / np.maximum(1e-9, np.pi * dist**2 + area)
        obscured = cosine * facing * omega * np.maximum(0, 1 - (dist / 26)**2)
        ambient[block] = np.exp(-1.65 * obscured.sum(1))
    return p, f, n, ambient


def _camera(p, camera, yaw, width, samples=1):
    f = float(camera["f"])
    r = np.asarray(camera["R"], dtype=float)
    t = np.asarray(camera["t"], dtype=float)
    principal = np.asarray(camera["principal"], dtype=float)
    if (
        r.shape != (3, 3)
        or t.shape != (3,)
        or principal.shape != (2,)
        or not np.isfinite(np.r_[f, r.ravel(), t, principal, yaw]).all()
        or f <= 0
        or not np.allclose(r @ r.T, np.eye(3), atol=1e-5)
        or np.linalg.det(r) < 0
    ):
        raise ValueError("Invalid fitted camera or yaw")
    # portrait.fit places the principal point at the mean of the first
    # and last pixel centres. Preserve this framing for both geometries.
    w, h = 2 * principal + 1
    if not isinstance(width, (int, np.integer)) or width < 1 or w < 1 or h < 1:
        raise ValueError("Expected positive frame dimensions")
    if samples not in (1, 2) or not isinstance(samples, (int, np.integer)):
        raise ValueError("Expected one or two samples per axis")
    scale = width * samples / w
    shape = (max(1, round(h * width / w)) * samples, width * samples)
    if shape[0] * shape[1] > 4_000_000:
        raise ValueError("Diagnostic view exceeds four million raster samples")
    angle = np.deg2rad(yaw)
    c, s = np.cos(angle), np.sin(angle)
    turn = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
    points = ((p - PIVOT) @ turn.T + PIVOT - ORIGIN) @ r.T + t
    if (points[:, 2] >= -1e-6).any():
        raise ValueError("The camera must be in front of the entire head")
    xy = (principal + 0.5 + points[:, :2] * [f, -f] / -points[:, 2:]) * scale - 0.5
    return points, r @ turn, xy, shape


def _shadow(points, faces, light):
    """Orthographic key-light depth map with all actual skin triangles as casters."""
    side = _unit(np.cross([0, 1, 0], light))
    basis = np.stack((side, np.cross(light, side), light), axis=1)
    raw = points @ basis
    size = 256
    center = (raw[:, :2].min(0) + raw[:, :2].max(0)) / 2
    step = max(np.ptp(raw[:, :2], axis=0).max() / (size - 3), 1e-6)
    xy = (raw[:, :2] - center) / step + (size - 1) / 2
    z = np.full((size, size), -np.inf, dtype="f")
    depth = raw[:, 2][faces]
    for x, y, i, w in _raster(xy, faces, z.shape):
        np.maximum.at(z, (y, x), np.einsum("ij,ij->i", depth[i], w))
    return np.column_stack((xy, raw[:, 2])), z, step


def _view(surface, camera, yaw, width, light, samples):
    if light not in LIGHTS:
        raise ValueError("Expected axial, left or right key light")
    p, f, normals, occlusion = surface
    pos, rotation, xy, shape = _camera(p, camera, yaw, width, samples)
    key = _unit(np.asarray(LIGHTS[light], dtype=float))
    light_pos, shadow, step = _shadow(pos, f, key)
    # Exclude rear-facing skin from the eye, mouth and neck openings.
    a, b, c = xy[f].transpose(1, 0, 2)
    front = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) < (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    faces = f[front]
    if not len(faces):
        raise ValueError("No visible front-facing triangles")
    inverse = 1 / -pos[faces, 2]
    # Interpolate attributes using reciprocal camera depth. This is
    # essential around the ear, cheek and nose at oblique angles.
    attributes = np.column_stack((normals @ rotation.T, occlusion, light_pos, _unit(-pos)))
    depth = np.zeros(shape)
    lum = np.zeros(shape, dtype="f")
    fill = np.zeros(shape, dtype="f")
    blocked = np.zeros(shape, dtype="f")
    for x, y, i, weights in _raster(xy, faces, shape):
        w = weights * inverse[i]
        z = w.sum(1)
        np.maximum.at(depth, (y, x), z)
        keep = depth[y, x] == z
        if not keep.any():
            continue
        y, x = y[keep], x[keep]
        values = np.einsum("ij,ijk->ik", w[keep], attributes[faces[i[keep]]]) / z[keep, None]
        n = _unit(values[:, :3])
        ambient = values[:, 3]
        lx, ly = np.rint(values[:, 4:6]).astype(int).T
        cosine = np.maximum(0, n @ key)
        bias = step * (0.48 + 0.66 / np.maximum(cosine, 0.16))
        gap = shadow[ly, lx] - values[:, 6] - bias
        fraction = np.clip(gap / (2.8 * step), 0, 1)
        blocked[y, x] = fraction * fraction * (3 - 2 * fraction)
        halfway = _unit(values[:, 7:] + key)
        spec = np.maximum(0, np.einsum("ij,ij->i", n, halfway))**26
        lum[y, x] = (0.47 * cosine + 0.064 * spec) * ambient**0.46
        # Include indirect fill in a separate pass below.
        fill[y, x] = (0.105 + 0.039 * n[:, 1] + 0.022 * n[:, 0]) * ambient
    mask = depth > 0
    if not mask.any():
        raise ValueError("The head is outside the fitted camera")
    lum *= 1 - 0.93 * gaussian_filter(blocked, max(0.55, shape[1] / 245))
    lum += fill
    np.divide(1, depth, out=depth, where=mask)
    y = np.linspace(0, 1, shape[0], dtype="f")[:, None]
    background = 0.081 - 0.057 * y
    lum = np.where(mask, lum, background)
    return lum, mask, depth


def _reduce(a, aa):
    h, w = a.shape
    return a.reshape(h // aa, aa, w // aa, aa).mean((1, 3))


def _render(surface, camera, yaw, width, light, samples):
    lum, mask, depth = _view(surface, camera, yaw, width, light, samples)
    if samples == 2:
        lum, mask, depth = (_reduce(a, 2) for a in (lum, mask, depth))
        np.divide(depth, mask, out=depth, where=mask > 0)
    x = np.clip(lum, 0, 1)
    srgb = np.where(x < 0.0031308, 12.92 * x, 1.055 * x**(1 / 2.4) - 0.055)
    image = np.rint(srgb * 255).astype("u1")
    coverage = np.rint(mask * 255).astype("u1")
    y, x = np.nonzero(coverage)
    summary = dict(
        yaw=float(yaw), light=light, size=[image.shape[1], image.shape[0]],
        areaPx=float(mask.sum()), bounds=[int(x.min()), int(y.min()), int(x.max()), int(y.max())],
        depthRangeMm=[float(depth[y, x].min()), float(depth[y, x].max())],
    )
    return dict(image=image, mask=coverage, depth=depth.astype("f"), summary=summary)


def render(q, tris, camera, *, ids=None, yaw=0, width=448, light="axial", samples=2):
    """Return uint8 image and coverage mask, camera depth in mm (0 outside), and summary.

    q contains skin vertices in mm. Use the same geometry IDs for split UV
    copies. Positive yaw moves the nose towards the right of the image.
    """
    return _render(_surface(q, tris, ids), camera, yaw, width, light, samples)


def _name(yaw, light):
    angle = str(abs(float(yaw))).removesuffix(".0")
    view = "front" if yaw == 0 else ("left-" if yaw < 0 else "right-") + angle
    return view if light == "axial" else view + "-key-" + light


def _pair(a, b):
    u = a["mask"].astype("f") / 255
    v = b["mask"].astype("f") / 255
    union = np.maximum(u, v).sum()
    overlap = (u >= 0.5) & (v >= 0.5)
    delta = b["depth"][overlap] - a["depth"][overlap]
    return dict(
        before=a["summary"], fitted=b["summary"],
        maskIoU=float(np.minimum(u, v).sum() / union),
        changedAreaPx=float(np.abs(u - v).sum()),
        meanDepthShiftMm=float(delta.mean()) if delta.size else None,
        depthMAEMm=float(np.abs(delta).mean()) if delta.size else None,
        absDepthP95Mm=float(np.percentile(np.abs(delta), 95)) if delta.size else None,
    )


def _sheet(out, jobs, filename, thumb):
    rows = ("before", "fitted")
    with Image.open(out / rows[0] / (jobs[0][0] + ".png")) as first:
        height = round(thumb * first.height / first.width)
    gap, header, margin = 3, 32, 57
    width = margin + len(jobs) * (thumb + gap)
    sheet = Image.new("L", (width, header + 2 * (height + gap)), 24)
    try:
        font = ImageFont.load_default(size=13)
    except TypeError:
        font = ImageFont.load_default()
    draw = ImageDraw.Draw(sheet)
    for j, (key, title) in enumerate(jobs):
        left = margin + j * (thumb + gap)
        draw.text((left + thumb / 2, header / 2), title, font=font, fill=235, anchor="mm")
        for i, row in enumerate(rows):
            top = header + i * (height + gap)
            if j == 0:
                draw.text((margin / 2, top + height / 2), row.title(), font=font, fill=220, anchor="mm")
            with Image.open(out / row / (key + ".png")) as im:
                sheet.paste(im.resize((thumb, height), Image.Resampling.LANCZOS), (left, top))
    sheet.save(out / filename)


def compare(before, fitted, tris, camera, out, *, ids=None, width=448, angles=ANGLES, samples=2):
    """Render matched skin geometry from the fitted viewpoint.

    Save before and fitted PNGs, coverage masks, contact sheets and JSON.
    Positive depth shifts indicate the fitted skin recedes from the camera.
    Measurements compare visible surfaces at the same pixel, including any
    occlusion changes at the nose and ears. They are not fit residuals.
    """
    if np.shape(before) != np.shape(fitted):
        raise ValueError("Before and fitted vertices must share the same topology")
    angles = tuple(float(a) for a in angles)
    if not angles or not np.isfinite(angles).all() or len(set(angles)) != len(angles):
        raise ValueError("Expected distinct, finite yaw angles")
    surfaces = [_surface(p, tris, ids) for p in (before, fitted)]
    out = Path(out)
    for row in ("before", "fitted"):
        (out / row).mkdir(parents=True, exist_ok=True)
        (out / "masks" / row).mkdir(parents=True, exist_ok=True)
    report = dict(
        camera={k: np.asarray(camera[k]).tolist() for k in ("f", "R", "t", "principal")},
        pivotMm=PIVOT.tolist(), vertices=len(fitted), triangles=len(tris),
        samplesPerAxis=samples, views={},
    )
    jobs = [(a, "axial") for a in angles]
    if 0 in angles:
        jobs.extend([(0, "left"), (0, "right")])
    for yaw, light in jobs:
        key = _name(yaw, light)
        pair = [_render(s, camera, yaw, width, light, samples) for s in surfaces]
        for row, view in zip(("before", "fitted"), pair):
            Image.fromarray(view["image"]).save(out / row / (key + ".png"))
            if light == "axial":
                Image.fromarray(view["mask"]).save(out / "masks" / row / (key + ".png"))
        report["views"][key] = _pair(*pair)
    overview = [(_name(a, "axial"), "Front" if a == 0 else f"{a:+g} deg") for a in angles]
    _sheet(out, overview, "overview.png", min(214, width))
    if 0 in angles:
        studies = [(_name(0, k), k.title() + " key") for k in ("left", "axial", "right")]
        _sheet(out, studies, "relight.png", min(448, width))
    (out / "summary.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("fitted", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--width", type=int, default=448)
    parser.add_argument("--samples", type=int, choices=(1, 2), default=2)
    parser.add_argument("--angles", type=float, nargs="+", default=ANGLES)
    parser.add_argument("--vertices", default="mm", help="Fitted N-by-3 vertex field in millimetres")
    args = parser.parse_args()
    with np.load(args.before, allow_pickle=False) as base, np.load(args.fitted, allow_pickle=False) as fit:
        if not np.array_equal(base["tris"], fit["tris"]) or not np.array_equal(base["ids"], fit["ids"]):
            raise ValueError("Both inputs must use the same triangles and geometry IDs")
        compare(
            base["mm"], fit[args.vertices], fit["tris"], fit, args.out, ids=fit["ids"],
            width=args.width, angles=args.angles, samples=args.samples,
        )


if __name__ == "__main__":
    main()
