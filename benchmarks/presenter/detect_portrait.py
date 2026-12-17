"""Draft reviewable v1 portrait landmarks from a single upright image using a local Face Landmarker."""

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d, map_coordinates

from portrait import source


MODEL_BYTES = 3758596
MODEL = "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff"
# MediaPipe Face Landmarker v1. Subjects' right sides appear on image left.
EYES = (
    (33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7),
    (362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373, 374, 380, 381, 382),
)
BROWS = ((70, 63, 105, 66, 107, 55, 65, 52, 53, 46), (336, 296, 334, 293, 300, 276, 283, 282, 295, 285))
LIPS = (61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146)
INNER_TOP = (78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308)
INNER_BASE = (78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308)
FOREHEAD = (127, 162, 21, 54, 103, 67, 109, 10, 338, 297, 332, 284, 251, 389, 356)
JAW = (
    454,
    323,
    361,
    288,
    397,
    365,
    379,
    378,
    400,
    377,
    152,
    148,
    176,
    149,
    150,
    136,
    172,
    58,
    132,
    93,
    234,
)


def detect(rgb, model):
    payload = source.read_bytes(model, MODEL_BYTES)
    if sha256(payload).hexdigest() != MODEL:
        raise ValueError(
            "Expected the pinned Face Landmarker float16 v1 model. Check the digest in TRACE.md."
        )
    try:
        import mediapipe as mp
    except (ImportError, OSError) as exc:
        raise ValueError("Install the optional MediaPipe dependencies in portrait/TRACE.md") from exc
    base = mp.tasks.BaseOptions(model_asset_buffer=payload, delegate=mp.tasks.BaseOptions.Delegate.CPU)
    # Two slots let us reject ambiguous portraits instead of silently picking a face.
    options = mp.tasks.vision.FaceLandmarkerOptions(base_options=base, num_faces=2)
    with mp.tasks.vision.FaceLandmarker.create_from_options(options) as detector:
        result = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
    height, width = rgb.shape[:2]
    faces = [
        np.array([(p.x * width - 0.5, p.y * height - 0.5) for p in face]) for face in result.face_landmarks
    ]
    return faces, mp.__version__


def _frontal(faces, shape):
    if len(faces) != 1:
        raise ValueError("Expected exactly one detectable adult face. Use an unobstructed single portrait.")
    p = np.asarray(faces[0], float)
    if p.shape != (478, 2) or not np.isfinite(p).all():
        raise ValueError("Expected 478 finite landmarks including the iris centers")
    if (p < 0).any() or (p > [shape[1] - 1, shape[0] - 1]).any():
        raise ValueError("Include the entire face and leave some margin for hair and ears")
    across = p[473] - p[468]
    width = across[0]
    if width < 80 or abs(across[1]) > width * 0.17:
        raise ValueError("Use an upright portrait with at least 80 pixels between the eyes")
    if abs(np.dot(p[4] - (p[468] + p[473]) / 2, across)) > 0.16 * (across @ across):
        raise ValueError("Use a near-frontal view with the nose centered between the eyes")
    if min(p[145, 1] - p[159, 1], p[374, 1] - p[386, 1]) < 0.05 * width:
        raise ValueError("Use a portrait with both eyes open")
    if np.linalg.norm(p[14] - p[13]) > 0.045 * width:
        raise ValueError("Use a neutral portrait with the lips gently closed")
    return p, float(np.linalg.norm(across))


def _sample(luma, xy):
    return map_coordinates(luma, [xy[..., 1], xy[..., 0]], order=1, mode="nearest")


def _hairline(p, span, luma):
    """Follow a persistent dark hair edge along rays out of the forehead.

    The mesh's upper oval stops inside the forehead. Search a bounded
    annulus and favor the first broad drop, not isolated strands. The prior
    closes the mask when the root is uncertain. It never measures skull depth.
    """
    middle = (p[468] + p[473]) / 2
    anchors = p[list(FOREHEAD)].copy()
    # More rays around the peak to retain an irregular widow's peak and parting.
    x = np.linspace(0, len(anchors) - 1, 29)
    base = np.stack([np.interp(x, np.arange(len(anchors)), c) for c in anchors.T], axis=1)
    d = base - middle
    lengths = np.linalg.norm(d, axis=1, keepdims=True)
    if np.any(lengths < 1):
        raise ValueError("Check the forehead outline above the eyes")
    d /= lengths
    rise = np.clip(-d[:, 1], 0, 1)
    prior = (0.34 * rise**2 - 0.027) * span
    steps = np.linspace(-0.17, 0.76, 187) * span
    xy = base[:, None, :] + d[:, None, :] * steps[None, :, None]
    a = gaussian_filter1d(_sample(luma, xy), 3, axis=1)
    change = a[:, :-16] - a[:, 16:]
    radius = steps[8:-8]
    tolerance = (0.095 + 0.18 * rise) * span
    score = change * np.exp(-0.5 * ((radius[None] - prior[:, None]) / tolerance[:, None]) ** 2)
    # Reject hair-to-background transitions and strong but narrow cast shadows.
    score[a[:, 16:] > 0.76 * a[:, :-16]] = 0
    pick = np.argmax(score, axis=1)
    confident = np.max(score, axis=1) >= 14
    distances = np.where(confident, radius[pick], prior)
    distances = gaussian_filter1d(distances, 0.78, mode="nearest")
    edge = base + d * distances[:, None]
    if np.any(edge < 0) or np.any(edge > [luma.shape[1] - 1, luma.shape[0] - 1]):
        raise ValueError("Leave more space between the top of the forehead and the image boundary")
    return edge, int((~confident).sum())


def _wing(p, wing, direction, luma, span):
    """Search for the fold where the ala meets the cheek.

    Project several short parallel sections onto the local eye axis and
    compare the trough with its two flanks. Fall back to the anatomical
    prior rather than following a monotonic lighting gradient.
    """
    outward = np.asarray(p[263] - p[33], dtype=float) * direction
    length = np.linalg.norm(outward)
    if length < 1:
        raise ValueError("Check the outer eye positions")
    outward /= length
    down = np.array([-outward[1], outward[0]]) * direction
    x = np.linspace(-0.106, 0.106, 107)
    y = np.linspace(-0.04, 0.04, 17)
    samples = p[wing] + span * (x[:, None, None] * outward + y[None, :, None] * down)
    paths = gaussian_filter1d(_sample(luma, samples), 2, axis=0)
    flank = 18
    center = paths[flank:-flank]
    # Use relative contrast. Confidence does not depend on absolute skin tone.
    scale = np.maximum(12.0, center)
    inner = (paths[: -2 * flank] - center) / scale
    outer = (paths[2 * flank :] - center) / scale
    score = (np.minimum(inner, outer) + 0.25 * (inner + outer)).mean(axis=1)
    score *= np.exp(-0.5 * (x[flank:-flank] / 0.052) ** 2)
    i = int(np.argmax(score))
    if score[i] < 0.035:
        return p[wing].copy(), False
    estimate = p[wing] + span * x[i + flank] * outward
    return estimate, True


def _nostril(p, sign, span, luma):
    """Localize the dark opening within the wing, excluding the outer alar fold."""
    i = 239 if sign == 1 else 459
    center = p[i] + np.array([-0.014 * sign, 0.019]) * span
    u = np.linspace(-0.078, 0.078, 45)
    v = np.linspace(-0.051, 0.051, 31)
    x, y = np.meshgrid(u, v)
    slope = 0.22 * sign
    samples = center + span * np.stack([x, y + x * slope], axis=-1)
    data = _sample(luma, samples)
    depth = np.quantile(data, 0.70) - data
    w = np.maximum(depth - 0.55 * depth.max(), 0)
    w *= np.exp(-((x / 0.063) ** 2 + (y / 0.034) ** 2))
    reliable = depth.max() > 23 and np.count_nonzero(w) > 12
    if reliable:
        center = np.sum(samples * w[..., None], axis=(0, 1)) / w.sum()
    t = np.arange(10) * (np.pi / 5)
    dx = np.cos(t) * 0.061
    dy = np.sin(t) * 0.021 + slope * dx
    return center, center + np.column_stack((dx, dy)) * span, bool(reliable)


def _lip_contact(p, luma, span):
    # Adjacent teeth or a cast shadow can be darker than the lip. Search
    # only between the anatomical rims and preserve the corner anchors.
    centers = (p[list(INNER_TOP)] + p[list(INNER_BASE)]) * 0.5
    shifts = np.linspace(-0.032, 0.032, 25) * span
    cols = centers[:, None, :] + np.column_stack((np.zeros_like(shifts), shifts))
    vals = gaussian_filter1d(_sample(luma, cols), 1.0, axis=1)
    weight = (np.median(vals, axis=1, keepdims=True) - vals) * np.exp(-0.5 * (shifts / (0.019 * span)) ** 2)
    centers[:, 1] += np.where(weight.max(1) > 7, shifts[weight.argmax(1)], 0.0)
    return np.vstack((p[61], centers, p[291]))


def draft(rgb, info, faces, version, *, identity, focal_pixels, groom):
    """Return a v1 trace. No learned depth, emotion, identity or lighting is retained."""
    p, span = _frontal(faces, rgb.shape)
    luma = rgb.astype(np.float32) @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    hair, weak = _hairline(p, span, luma)
    seam = _lip_contact(p, luma, span)
    noses = [_nostril(p, sign, span, luma) for sign in (1, -1)]

    def xy(values):
        return np.round(values, 3).tolist()

    def mark(value, confidence=0.8, *, held=False):
        return dict(
            xy=xy(value), confidence=confidence, visible=bool(confidence), set="hold" if held else "fit"
        )

    points = {}
    wings = []
    # Blend the outer corner with the adjacent canthus to include the lateral crease.
    for k, side in enumerate(("right", "left")):
        outer, canthus, inner, top, lower, wing, corner, peak, ear, lobe = (
            (33, 130, 133, 159, 145, 102, 61, 37, 127, 132),
            (263, 359, 362, 386, 374, 331, 291, 267, 356, 361),
        )[k]
        points[side + "OuterEye"] = mark((p[outer] + p[canthus]) / 2)
        points[side + "InnerEye"] = mark(p[inner])
        # Our lid pair spans one vertical section of the aperture. The
        # detector's upper/lower vertices are often several px apart in x.
        # Do not pull these anchors toward a held-out iris during a glance.
        section = (p[inner, 0] + 0.5 * (p[outer, 0] + p[canthus, 0])) * 0.5
        for key, vertex in (("LidTop", top), ("LidBase", lower)):
            ring = EYES[k]
            index = ring.index(vertex)
            arc = p[list(ring[index - 1 : index + 2])]
            arc = arc[np.argsort(arc[:, 0])]
            points[side + key] = mark(np.array([section, np.interp(section, arc[:, 0], arc[:, 1])]), 0.7)
        loc, observed = _wing(p, wing, 2 * k - 1, luma, span)
        wings.append(observed)
        points[side + "Wing"] = mark(loc, 0.65 if observed else 0.35)
        points[side + "Nostril"] = mark(noses[k][0], 0.7 if noses[k][2] else 0.25)
        points[side + "Corner"] = mark(p[corner])
        points[side + "Peak"] = mark(p[peak], 0.65)
        # MediaPipe has no ear landmarks. Leave handles on the nearest contour
        # for manual placement. Invisible with zero weight by construction.
        points[side + "Ear"] = mark(p[ear], 0)
        points[side + "Lobe"] = mark(p[lobe], 0)
    points["tip"] = mark(p[4], 0.65)
    points["seam"] = mark(seam[len(seam) // 2])
    for name, i in zip(
        ("rightIris", "leftIris", "rightRim", "leftRim", "upperLip", "lowerLip", "noseBase"),
        (468, 473, 20, 250, 0, 17, 2),
        strict=True,
    ):
        points[name] = mark(p[i], 0.65, held=True)

    eyes = [p[list(k)].copy() for k in EYES]
    eyes[0][0] = points["rightOuterEye"]["xy"]
    eyes[1][8] = points["leftOuterEye"]["xy"]
    contours = dict(
        hairline=xy(hair),
        outline=xy(np.vstack((hair, p[list(JAW)]))),
        eyes=[xy(k) for k in eyes],
        iris=xy(p[[468, 473]]),
        brows=[xy(p[list(k)]) for k in BROWS],
        lips=xy(p[list(LIPS)]),
        seam=xy(seam),
        nostrils=[xy(n[1]) for n in noses],
        nose=xy(p[[168, 6, 197, 4, 2]]),
    )
    notes = [
        "Automatic draft. Correct eyelid edges, lip contact, brow shapes and nostril openings before fitting.",
        "Ear and lobe markers start on the face outline. Place visible ones on the actual ears and give them positive confidence.",
        f"Inspect the full hairline. {weak} of {len(hair)} rays use the forehead prior. Light hair and occluders can fool the edge search.",
        "All seven held points share a detector with fit points. Use independent annotations to judge accuracy.",
    ]
    if not all(n[2] for n in noses):
        notes.append("Weak nostril contrast. Check the opening center and contour on each side.")
    if not all(wings):
        notes.append(
            "The crease between a nose wing and cheek was uncertain. Review the width of the nose."
        )
    metadata = dict(
        wingEvidence=wings,
        format="riffglass.landmark-draft/v1",
        provider="MediaPipe Face Landmarker",
        version=version,
        modelSha256=MODEL,
        mode="IMAGE",
        faceLimit=2,
        input="oriented sRGB",
        backend="CPU",
        depthUsed=False,
        hairlinePriorCount=weak,
        nostrilEvidence=[n[2] for n in noses],
        review=notes,
    )
    return source.validate(
        dict(
            format="riffglass.portrait-points/v1",
            identity=identity,
            groom=groom,
            image={k: info[k] for k in ("width", "height", "sha256")},
            coordinates="oriented-pixel-centres",
            focalPixels=focal_pixels,
            points=points,
            contours=contours,
            draft=metadata,
        ),
        info,
    )


def write_trace(photo, model, out, *, identity, focal_pixels, groom):
    source.check_name(identity)
    if out.suffix.lower() != ".json":
        raise ValueError("Choose an unused JSON destination")
    if out.exists():
        raise FileExistsError(f"Choose a new trace file at {out}")
    rgb, info = source.image(source.read_bytes(photo, 32 << 20))
    faces, version = detect(rgb, model)
    ann = draft(rgb, info, faces, version, identity=identity, focal_pixels=focal_pixels, groom=groom)
    payload = json.dumps(ann, allow_nan=False, indent=2) + "\n"
    with open(
        out, "x", encoding="utf-8", newline="\n", opener=lambda path, flags: os.open(path, flags, 0o600)
    ) as f:
        f.write(payload)
    return ann


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("photo", type=Path)
    parser.add_argument("out", type=Path, metavar="NEW.json")
    parser.add_argument("--model", type=Path, required=True, help="local Face Landmarker float16 v1 .task")
    parser.add_argument("--id", dest="identity", required=True)
    parser.add_argument(
        "--focal-pixels", type=float, required=True, help="lens prior in oriented image pixels"
    )
    parser.add_argument(
        "--groom", choices=("knot", "coil", "textured", "ponytail", "loose-knot"), default="knot"
    )
    try:
        ann = write_trace(**vars(parser.parse_args()))
    except (ValueError, OSError, RuntimeError) as exc:
        parser.exit(1, f"Portrait detection failed. {exc}\n")
    print("\n".join(ann["draft"]["review"]))


if __name__ == "__main__":
    main()
