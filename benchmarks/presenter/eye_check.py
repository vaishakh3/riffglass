"""Measure Mira's animated eyelid aperture and approximate optical axes.

Use the raw kits from build.construct, before GLB serialization. Distances in
those kits are decimetres. Sample the displayed frames at the default controls.
The numbers describe projected seams and fitted globe axes. They do not
model optical refraction, lashes or renderer-specific visibility.

For this five-second performance, expect two sampled bilateral closures
(>=98% reduction and <=0.75 mm peak residual gap), intermediate frames,
and 90% reopening within four pictures. Test gaze while at least half the
median open area is exposed. These are regression limits for this asset.
"""

import numpy as np
from cast import STUDIO
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation

from cues import FPS
from lid_rings import SEAMS


def _animated(part, ids, weights):
    base = np.asarray(part["positions"])[ids]
    points = np.broadcast_to(base, (len(weights["blink"]), *base.shape)).astype(float)
    for name, target in part["poses"].items():
        delta = np.asarray(target)[ids] - base
        points += np.multiply.outer(weights[name], delta)
    return points


def _centre(rim, pivot_mm=0.0):
    # The 12.3 mm eye pivot in eyes._Cornea comes from the bind waterlines,
    # independently of the iris mesh and its gaze targets.
    x = 0.95 * rim[0, 7, 0] + 0.05 * rim[0, 8, 0]
    (top, a), (bottom, b) = [
        [np.interp(x, edge[:, 0], edge[:, j]) for j in (1, 2)]
        for edge in (row[row[:, 0].argsort()] for row in rim)
    ]
    return np.array([x, bottom + 0.52 * (top - bottom) + pivot_mm / 100, 0.5 * (a + b) - 0.123])


def _opening(lids, pupil, camera):
    # Project both rims from the lens onto the local frontal plane through
    # the pupil. Measure vertical clearance on its axis and integrate positive
    # gaps across the entire opening. Overlap cannot cancel a lateral leak.
    k = (pupil[2] - camera[2]) / (lids[..., 2:3] - camera[2])
    xy = (camera[:2] - pupil[:2] + k * (lids[..., :2] - camera[:2])) * 100.0
    edges = [row[row[:, 0].argsort()] for row in xy]
    lo, hi = max(e[0, 0] for e in edges), min(e[-1, 0] for e in edges)
    if not lo < 0 < hi:
        raise ValueError("Pupil outside the projected canthi")
    x = np.unique(np.clip(xy[..., 0], lo, hi))
    a, b = [np.interp(np.r_[0.0, x], *edge.T) for edge in edges]
    # Insert zero crossings before integrating the positive part of the
    # piecewise linear gap. This retains even narrow leaks at the corners.
    gap = a[1:] - b[1:]
    cross = gap[:-1] * gap[1:] < 0
    roots = x[:-1][cross] - gap[:-1][cross] * np.diff(x)[cross] / np.diff(gap)[cross]
    samples = np.sort(np.r_[x, roots])
    positive = np.maximum(0.0, np.interp(samples, x, gap))
    area = 0.5 * np.dot(positive[:-1] + positive[1:], np.diff(samples))
    return a[0] - b[0], min(a[0], -b[0]), area, positive.max()


def _measure(tag, ids, face, eye, weights, camera, aim, pivot_mm=0.0):
    uv = np.asarray(eye["uv"])
    centre_ids = np.flatnonzero(np.max(np.abs(uv - 0.5), axis=1) < 1.0e-6)
    if len(centre_ids) != 1:
        raise ValueError(f"{tag} needs one iris centre at UV (0.5, 0.5)")
    pupil = _animated(eye, centre_ids[0], weights)
    lids = _animated(face, ids, weights)
    centre = _centre(np.asarray(face["positions"])[ids], pivot_mm)
    sight = pupil - centre
    radius = np.linalg.norm(sight, axis=1) * 100.0
    if not ((radius >= 11.0) & (radius <= 14.0)).all():
        raise ValueError(f"{tag} iris centre is off the fitted globe")

    def angle(point):
        target = point - centre
        return np.degrees(
            np.arctan2(np.linalg.norm(np.cross(sight, target), axis=1), np.sum(sight * target, axis=1))
        )

    # Visibility always comes from the actual lens, including during a glance.
    data = np.array([_opening(*args) for args in zip(lids, pupil, camera)])
    lens = angle(camera)
    error = lens if aim is None else angle(aim)
    if not np.isfinite(data).all() or not np.isfinite((lens, error)).all():
        raise ValueError(f"Non-finite {tag} geometry")
    return (*data.T, error, lens)


def _report(tag, data, blink, travel, display=None):
    gap, clearance, area, peak, angle, lens = data
    rest = blink < 0.01
    reference = np.median(area[rest]) if rest.any() else 0.0
    if not (
        rest.any()
        and reference > 0
        and gap[rest].min() >= 6.0
        and gap[rest].max() <= 12.0
        and clearance[rest].min() >= 1.0
    ):
        raise ValueError(f"{tag} open lids obscure the pupil or have an implausible aperture")
    closed = np.flatnonzero((gap <= 0.25) & (peak <= 0.75) & (area <= 0.02 * reference))
    if len(closed) != 2 or not np.array_equal(closed, np.flatnonzero(blink >= 0.9999)):
        raise ValueError(f"{tag} closure frames {closed.tolist()} disagree with the two full blinks")
    if (gap[closed] < -2.0).any() or (clearance[closed] > 0).any():
        raise ValueError(f"{tag} excessive lid overlap or exposed pupil at full blink")
    visible = area >= 0.5 * reference
    worst = int(np.argmax(np.where(visible, angle, -1)))
    if angle[worst] > 2.0:
        point = "glance target" if travel is not None and travel[worst] else "lens"
        if display is not None and display[worst]:
            point = "phone screen"
        raise ValueError(f"{tag} misses the {point} by {angle[worst]:.2f} degrees at frame {worst}")

    def rounded(x):
        return round(float(x), 3)

    events = []
    for f in closed:
        before = area[max(0, f - 4) : f]
        after = area[f + 1 : f + 5]
        reopened = np.flatnonzero(after >= 0.9 * reference)
        if not len(reopened) or not (before >= 0.9 * reference).any():
            raise ValueError(f"{tag} blink at {f} lacks an open eye before or after it")
        if not all(0.05 * reference < a < 0.9 * reference for a in (before[-1], after[0])):
            raise ValueError(f"{tag} blink at {f} lacks a partial downstroke or upstroke")
        events.append(
            dict(
                frame=int(f),
                reopenedFrame=int(f + 1 + reopened[0]),
                signedGapMm=rounded(gap[f]),
                peakGapMm=rounded(peak[f]),
                areaReductionPercent=rounded(100 * (1 - area[f] / reference)),
            )
        )
    result = dict(
        openGapMm=[rounded(gap[rest].min()), rounded(gap[rest].max())],
        medianOpenAreaMm2=rounded(reference),
        minPupilClearanceMm=rounded(clearance[rest].min()),
        blinks=events,
        maxGazeErrorDegrees=rounded(angle[worst]),
        maxGazeErrorFrame=worst,
    )
    if display is not None:
        shown = visible & (display == 1)
        if np.count_nonzero(shown) < 3:
            raise ValueError(f"{tag} did not hold the phone screen in view")
        result["screen"] = dict(
            frames=np.flatnonzero(shown).tolist(),
            minLensOffsetDegrees=rounded(lens[shown].min()),
            maxAimErrorDegrees=rounded(angle[shown].max()),
        )
    if travel is not None:
        if np.count_nonzero(visible & (travel == 1)) < 2:
            raise ValueError(f"{tag} did not hold a visible glance")
        result["maxLensOffsetDegrees"] = rounded(lens[visible].max())
        result["glance"] = [
            dict(frame=int(i), lensDegrees=rounded(lens[i]), aimErrorDegrees=rounded(angle[i]))
            for i in np.flatnonzero(visible & (travel > 0))
        ]
    return result


def check_eyes(head, poses, tracks, kits, *, camera=STUDIO.eye, glance=None, screen=None, pivots=(0, 0)):
    """Return JSON-ready measurements. Camera gives one lens position in metres or one per frame."""
    time = np.arange(5 * FPS) / FPS
    weights = {name: np.interp(time, *np.asarray(keys).T) for name, keys in tracks.items()}
    # Match direct.py and skeleton.mjs. Bring the camera into head coordinates
    # with the inverse of breathing translation and Rz(roll) Ry(yaw) Rx(pitch).
    pivot = np.array([0.0, 6.9, 0.32])
    positions = np.broadcast_to(camera, (len(time), 3))
    lens = 10.0 * positions
    span = np.ptp(np.asarray(tracks["breath"])[:, 1]) or 1.0
    lens[:, 1] -= 0.014 * (weights["breath"] - weights["breath"][0]) / span
    angles = np.column_stack([weights[k] for k in ("pitch", "yaw", "roll")])
    inverse = Rotation.from_euler("xyz", angles, degrees=True).inv()
    local = inverse.apply(lens - pivot) + pivot
    aim = travel = None
    if glance:
        # A point in the lens plane, offset from the current camera as seen
        # from the nominal 12 cm eye plane. Use the plan, never the eye keys.
        travel = np.interp(1000 * time, glance["timesMs"], [0, 1, 1, 0])
        amount = travel**2 * (3 - 2 * travel)
        direction = np.array([glance["xDegrees"], glance["yDegrees"], 0.0])
        shift = 10 * (positions[:, 2:] - 0.12) * np.tan(np.radians(direction))
        aim = local + inverse.apply(amount[:, None] * shift)
    display = None
    if screen:
        # Independently project the point below the lens. All smaller
        # refixations must still satisfy the original eye contact bound.
        display = np.interp(1000 * time, screen["timesMs"], [1, 0])
        weight = display**2 * (3 - 2 * display)
        offset = np.array([*screen["offsetMm"], 0.0]) / 100
        aim = (local if aim is None else aim) + inverse.apply(weight[:, None] * offset)
    parts = {p["name"]: p for key in ("face", "eyes") for p in kits[key]}
    face = parts["Face"]
    tree = cKDTree(face["positions"])
    report = dict(frames=len(time))
    for tag, rows, mm in zip(("EyeR", "EyeL"), SEAMS, pivots, strict=True):
        # Match the anatomical landmarks to the actual UV-split mesh vertices.
        def points(model):
            return np.array([[model[i] for i in row] for row in rows[:2]])

        dist, ids = tree.query(points(head))
        if dist.max() > 1.0e-5 or not np.allclose(
            np.asarray(face["poses"]["blink"])[ids], points(poses["blink"]), atol=1.0e-5, rtol=0
        ):
            raise ValueError(f"{tag} lid seam differs from the authored head")
        data = _measure(tag, ids, face, parts[tag], weights, local, aim, mm)
        report[tag] = _report(tag, data, weights["blink"], travel, display)
    return {"eyeGeometry": report}
