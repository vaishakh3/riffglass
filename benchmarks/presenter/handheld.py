"""Optional hand-held phone operator for the five-second presenter scene."""

from random import Random

import numpy as np

from cast import PHONE
from cues import DURATION, FPS, _fit, sample
from direct import _num


def _ease(t):
    u = np.clip(t, 0, 1)
    return u * u * (3 - 2 * u)


def _breath(tracks, seconds):
    t, v = np.asarray(tracks["breath"]).T
    return (np.interp(seconds, t, v) - v[0]) / (np.ptp(v) or 1)


def views_at(keys, seconds):
    """Sample the same time-weighted Catmull–Rom curve as curved withViews."""
    ms, xyz = np.asarray(keys)[:, 0], np.asarray(keys)[:, 1:]
    t = np.clip(1000 * np.asarray(seconds), ms[0], ms[-1])
    i = np.clip(np.searchsorted(ms, t) - 1, 0, len(ms) - 2)
    row = np.arange(len(ms))
    a, b = np.maximum(row - 1, 0), np.minimum(row + 1, len(ms) - 1)
    speed = (xyz[b] - xyz[a]) / (ms[b] - ms[a])[:, None]
    span = ms[i + 1] - ms[i]
    u = ((t - ms[i]) / span)[..., None]
    tangent = ((1 - u) * speed[i] - u * speed[i + 1]) * span[..., None]
    return xyz[i] + _ease(u) * (xyz[i + 1] - xyz[i]) + u * (1 - u) * tangent


def path(tracks, seed):
    """41 keys, three frames apart. Work in mm until the final conversion."""
    rng = Random(seed)
    hand = 1 if seed % 2 == 0 else -1
    ms = np.arange(0, DURATION + 1, 125)
    t = ms / 1000

    def drift(hz):
        return np.sin(2 * np.pi * (hz * t + rng.random()))

    # A slight wrist correction as recording starts, then a slower relaxation
    # as the line ends. The arm follows the sternum with a short delay.
    grip = 1 - _ease(t / 0.63) - 0.14 * np.exp(-(((t - 0.71) / 0.27) ** 2))
    release = _ease((t - 3.81) / 1.17)
    air = sum(_breath(tracks, t - lag) for lag in (0.02, 0.12, 0.22)) / 3
    sweep = 6.7 * drift(0.233) + 2.9 * drift(0.51) + 0.55 * drift(1.07)
    lift = 3.6 * drift(0.28) + 1.7 * drift(0.62) + 0.36 * drift(1.23)
    x = 45 + hand * (5.5 + sweep + 5.7 * grip + 1.5 * air)
    y = 768 + lift + 2.6 * air - 6.7 * grip - 2.7 * release
    z = 801 + 6.7 * drift(0.197) + 2.6 * drift(0.47) + 9.8 * grip + 4.6 * release - 3.2 * air

    # Let some travel pass through the frame. The rest changes viewpoint and
    # background parallax. Neither the head pose nor the iris drives the aim.
    ax = -4 - hand * (11.8 + 0.42 * sweep + 4.8 * grip - 3.2 * release) + 1.2 * drift(0.75)
    ay = 685 + 0.54 * lift + 1.3 * drift(0.42) - 3.3 * grip + 2.2 * release + 0.8 * air
    lanes = np.column_stack((x, y, z, ax, ay)) * 0.001
    return np.column_stack((ms, np.round(lanes, 7)))


def lenses(keys):
    """The probe sees the moving operator, including on a deliberate glance."""
    return views_at(keys, np.arange(5 * FPS) / FPS)[:, :3]


def follow(tracks, keys, *, refocus=None, fixation=None):
    """Re-aim only the two eye channels, preserving the intended glance."""
    from scipy.spatial.transform import Rotation

    # Keep the rest convergence baked into the phone's two globes. Their
    # shared look/up channels move both axes relative to the same eye plane.
    sampled = set(range(0, DURATION + 1, 5))
    for name in ("look", "up", "pitch", "yaw", "roll"):
        sampled.update(round(1000 * t) for t, _ in tracks[name])
    ms = np.array(sorted(sampled))
    seconds = ms / 1000

    def lane(name):
        return np.interp(seconds, *np.asarray(tracks[name]).T)

    pitch, yaw, roll = map(lane, ("pitch", "yaw", "roll"))
    offsets = np.column_stack((yaw + 8 * lane("look"), 6 * lane("up") - pitch))
    lens = np.tile(PHONE.eye, (len(ms), 1)) if keys is None else views_at(keys, seconds)[:, :3]
    target = lens.copy()
    target[:, :2] += (target[:, 2:] - 0.12) * np.tan(np.radians(offsets))
    if refocus is not None:
        from refocus import aim

        if keys is None:
            original = target.copy()
        aim(ms, lens, target, refocus)
    if fixation is not None:
        from fixation import motion

        aim = np.degrees(np.arctan2(target[:, :2] - lens[:, :2], lens[:, 2:] - 0.12))
        offset = motion(ms, tracks, aim, fixation)
    target[:, 1] -= 0.0014 * _breath(tracks, seconds)
    pivot = np.array([0, 0.69, 0.032])
    turn = Rotation.from_euler("xyz", np.column_stack((pitch, yaw, roll)), degrees=True)
    eye = np.array([0, 0.727, 0.12])
    local = turn.inv().apply(target - pivot) + pivot - eye
    rest = PHONE.eye - eye
    change = local / np.linalg.norm(local, axis=1, keepdims=True)
    if keys is None and refocus is not None:
        # The fixed phone uses the original approximate counter-rotation.
        # Keep its small residual movements. Apply only the difference
        # between directions to the old and new points on the same plane.
        original[:, 1] -= 0.0014 * _breath(tracks, seconds)
        before = turn.inv().apply(original - pivot) + pivot - eye
        difference = change - before / np.linalg.norm(before, axis=1, keepdims=True)
        # Keep full lens-plane accuracy on the display itself. Return to
        # the baseline over the rising saccade, before the first word.
        baseline = np.column_stack((lane("look"), lane("up"))) * np.sin(np.radians([8, 6]))
        adjusted = difference[:, :2] + baseline
        if refocus["screen"]:
            rise = _ease(np.interp(ms, refocus["screen"]["timesMs"], [0, 1]))[:, None]
            absolute = change[:, :2] - (rest / np.linalg.norm(rest))[:2]
            adjusted = absolute + rise * (adjusted - absolute)
        change[:, :2] = adjusted
    else:
        change -= rest / np.linalg.norm(rest)
    if fixation is not None:
        change[:, :2] += np.sin(np.radians(offset))
    result = dict(tracks)
    for i, (name, axis, extent) in enumerate((("look", "yaw", -8), ("up", "pitch", 6))):
        # Include every change of head slope. Both ends of the editable
        # eyeContact * headSway range then bound each linear segment.
        values = change[:, i] / np.sin(np.radians(abs(extent)))
        pins = {round(1000 * t) for t, _ in tracks[axis]}
        fitted = _fit(dict(zip(ms.tolist(), values.tolist())), pins, 0.002)
        for row in fitted:
            c = sample(tracks[axis], row[0]) / extent
            lo, hi = max(c, -0.25 * c) - 0.99999, min(c, -0.25 * c) + 0.99999
            row[1] = min(hi, max(lo, row[1]))
        result[name] = fitted
    return result


def stage(studio, keys):
    """Install editable view keys on the original narrated clip."""
    shot = "sceneShot(portrait(lens), 5s)"
    if studio.count(shot) != 1 or studio.count("// CAMERA") != 1:
        raise ValueError("Expected the presenter camera and five-second shot")
    entries = [
        "    phoneFrame(" + _num(ms) + "ms, " + ", ".join(_num(v) + "m" for v in values) + ")"
        for ms, *values in keys
    ]
    motion = (
        """// Independent operator motion. The neutral lens defines the original eye convergence.
fn phoneFrame(t: Time, x: Length, y: Length, z: Length, aimX: Length, aimY: Length) -> ViewKey {
    return viewKey(t, perspective(point3(x, y, z), point3(aimX, aimY, 0.079m), 36deg), "linear")
}

const phoneViews = [
"""
        + ",\n".join(entries)
        + "\n]\n"
    )
    return studio.replace("// CAMERA", "// CAMERA\n" + motion).replace(
        shot, shot + '.withViews(phoneViews, "curved")'
    )
