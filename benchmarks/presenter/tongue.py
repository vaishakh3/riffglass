"""Optional tongue-blade elevation on the existing oral mesh after jaw morphs."""

import re

import numpy as np

from cues import FPS
from labiodental import _smooth


END = 5 * FPS
# English alveolars. Stops use a slightly smaller peak lift than laterals.
GAIN = dict(l=1, el=1, t=.96, d=.96, n=.97, en=.97)


def plan(speech, opened, seal, origin):
    """Resolve samples onto the display clock, with anticipatory lift and release."""
    if (speech["sampleRate"], speech["samples"]) != (48000, 240000):
        raise ValueError("Expected five seconds of aligned 48 kHz speech")
    opened, seal = np.round([opened, seal], 8)
    for values in (opened, seal):
        if values.shape != (END,) or not np.all((0 <= values) & (values <= 1)):
            raise ValueError("Expected five seconds of sampled mouth weights")
    if np.shape(origin) != (3,) or not np.isfinite(origin).all():
        raise ValueError("Expected a finite mouth centre")
    frame = np.arange(END)
    envelope = np.zeros(END)
    step = speech["sampleRate"] // FPS
    previous = 0
    for p in speech["phones"]:
        lo, hi = p["startSample"], p["endSample"]
        if not (type(lo) is type(hi) is int and previous <= lo < hi <= speech["samples"]):
            raise ValueError("Invalid phone interval")
        previous = hi
        name = p["phone"].lower().rstrip("012")
        if name not in GAIN:
            continue
        start, end = lo / step, hi / step
        # Keep part of an extended L, even when it spans several frames.
        centre = min(END - 1, int((start + end) * .5 + .5))
        hold = max(0., (end - start - 2.5) * .35)
        before = _smooth(frame, centre - hold - 2.75, centre - hold)
        # When a bilabial releases halfway through a short consonant,
        # finish the lift on the next frame as the mouth opens.
        release = centre + hold
        if 0 < centre < END - 1 and seal[centre - 1] >= .85 > seal[centre] > seal[centre + 1]:
            release = max(release, centre + 1)
        after = 1 - _smooth(frame, release, release + 2.5)
        envelope = np.maximum(envelope, GAIN[name] * before * after)

    # The blade follows the opening jaw. Limit forward travel on a
    # nearly closed jaw. Prevent overshoot after a B, M or P closure.
    ceiling = np.clip(19.25 + 15 * opened, 19.25, 23.5)
    lift = -ceiling * envelope * (1 - _smooth(seal, .12, .85))
    angles = np.round(lift, 4)
    active = np.flatnonzero(angles)
    if not len(active):
        return None
    guards = np.unique(np.r_[0, np.maximum(0, active - 1), active, active + 1, END])
    return dict(
        origin=[round(float(v), 9) for v in origin],
        pitchFrames=[[int(i), float(angles[i]) if i < END and angles[i] else 0] for i in guards],
    )


def shares(rest, origin):
    """The tongue root and lateral margins follow the existing oral shapes."""
    x, _, z = ((rest - origin) * 1000).T
    return _smooth(z, -55, -25) * (1 - _smooth(np.abs(x), 7, 22))


def apply(rest, points, origin, degrees):
    """Evaluate the part-local pitch in metres, in head space."""
    if not degrees:
        return points
    share = shares(rest, origin)
    angle = np.deg2rad(degrees)
    c, s = np.cos(angle) - 1, np.sin(angle)
    y = points[:, 1] - (origin[1] + .020)
    z = points[:, 2] - (origin[2] - .050)
    out = points.copy()
    out[:, 1] += share * (c * y - s * z)
    out[:, 2] += share * (s * y + c * z)
    return out


def declaration(track):
    """Use the oral actor only. The lower teeth retain the original jaw morphs."""
    x, y, z = track["origin"]
    keys = ",\n".join(
        f'    jointKey(seconds({i}, 24fps), "tongue", pitch = {v}deg)'
        for i, v in track["pitchFrames"]
    )
    return f"""const bladePivot = point3(0m, {y + .020:.9f}m, {z - .050:.9f}m)
const bladeRig = skeleton([
    joint("head", miraPivot), joint("tongue", bladePivot, parent = "head")
])
const bladeWeight = fieldInput("z").smoothstep({z - .055:.9f}, {z - .025:.9f})
    .multiply(fieldInput("x").scale(1, {-x:.9f}).abs().smoothstep(0.007, 0.022).oneMinus())
const bladeKeys = [
{keys}
]
const bladeMotion = jointMotion(5s, miraTurns.concat(bladeKeys), loop = false)
const oralRig = miraMouth(oralBase.skinned(bladeRig)
    .withWeights([influence("head", fieldValue(1))])
    .withWeights([influence("head", bladeWeight.oneMinus()), influence("tongue", bladeWeight)],
        part = "OralTongue")
    .withClip("line", bladeMotion))"""


def read(text):
    pivot = re.search(r"const bladePivot = point3\(0m, ([.0-9]+)m, ([.0-9]+)m\)", text)
    offset = re.search(r'fieldInput\("x"\)\.scale\(1, ([-.0-9]+)\)\.abs\(\)', text)
    if not (pivot and offset):
        raise ValueError("Missing tongue origin")
    x = -float(offset.group(1))
    y, z = map(float, pivot.groups())
    keys = re.findall(r'jointKey\(seconds\((\d+), 24fps\), "tongue", pitch = ([-0-9.]+)deg\)', text)
    rows = [[int(i), float(v) if v != "0" else 0] for i, v in keys]
    if not (2 <= len(rows) <= END + 1 and rows[0][0] == 0 and rows[-1] == [END, 0]
            and all(i < j for (i, _), (j, _) in zip(rows, rows[1:]))
            and all(-23.5 <= v <= 0 for _, v in rows)):
        raise ValueError("Invalid tongue track")
    origin = [round(x, 9), round(y - .020, 9), round(z + .050, 9)]
    track = dict(origin=origin, pitchFrames=rows)
    if declaration(track) not in text:
        raise ValueError("Unexpected tongue binding")
    return track
