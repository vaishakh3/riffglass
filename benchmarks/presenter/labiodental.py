"""Optional lower lip roll for the fitted HM08 jaw at 24 fps.

The rigid child rotates after shape deformation. Distances here use metres.
F/V have a short visible hold. Full bilabial seals always take priority.
"""

import numpy as np

from cues import FPS, sample


PITCH = {"f": -10.65, "v": -12.5}
END = 5 * FPS


def plan(speech, seal, origin):
    """Key only displayed F/V frames, with zero guards at each side."""
    if (speech["sampleRate"], speech["samples"]) != (48000, 240000):
        raise ValueError("Expected five seconds of 48 kHz alignment")
    # Resolve against the same seven decimal places as direct._shape.
    seal = [(round(t * 1000, 7) / 1000, round(v, 7)) for t, v in seal]
    active = {}
    step = 48000 // FPS
    previous = 0
    for p in speech["phones"]:
        lo, hi = p["startSample"], p["endSample"]
        if not (type(lo) is type(hi) is int and previous <= lo < hi <= speech["samples"]):
            raise ValueError("Invalid phone interval")
        previous = hi
        key = p["phone"].lower().rstrip("012")
        if key not in PITCH:
            continue
        for i in range((lo + step - 1) // step, (hi + step - 1) // step):
            # A zero at each adjacent frame protects a seal reached there.
            # Also protect seals reached between display samples.
            if sample(seal, i / FPS) >= 0.6 or any(
                i - 1 < t * FPS < i + 1 and v >= 1 for t, v in seal
            ):
                continue
            active[i] = PITCH[key]
    if not active:
        return None
    frames = {0, END}
    for i in active:
        frames.update((max(0, i - 1), i, i + 1))
    return dict(
        origin=[0, round(float(origin[1]), 9), round(float(origin[2]), 9)],
        pitchFrames=[[i, active.get(i, 0)] for i in sorted(frames)],
    )


def pitch(track):
    """Return pitch in degrees at the 120 display starts."""
    keys, values = np.asarray(track["pitchFrames"], dtype=float).T
    return np.interp(np.arange(END), keys, values)


def _smooth(x, lo, hi):
    t = np.clip((x - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def shares(rest, origin):
    """Influence field on both copies of the lip seam, before morphs."""
    x, y, z = ((np.asarray(rest) - origin) * 1000).T
    x = np.abs(x)
    width = 1 - _smooth(x, 0, 13.9)
    rise = _smooth(y, -8.5, -2.8)
    inner = rise * (1 - _smooth(y, -.78, .10)) * _smooth(z, -10, -6) * (1 - _smooth(z, -3.8, -2.8))
    arc = y - 1.25 * _smooth(x, 3.15, 6)
    front = _smooth(z, -.04, .29)
    rim = _smooth(z, -2.4, -1.7) * (1 - _smooth(z, -1.31, -.95))
    outer = np.maximum(front, rim) * rise * .60 * (1 - _smooth(arc, .10, .61))
    return width * np.maximum(inner, outer)


def apply(rest, points, origin, degrees):
    """Evaluate a posed set in head space without modifying source geometry."""
    if not degrees:
        return points
    share = shares(rest, origin)
    angle = np.deg2rad(degrees)
    c, s = np.cos(angle) - 1, np.sin(angle)
    y = points[:, 1] - (origin[1] - .0145)
    z = points[:, 2] - (origin[2] - .0108)
    out = points.copy()
    out[:, 1] += share * (c * y - s * z)
    out[:, 2] += share * (s * y + c * z)
    return out


def declarations(track, turns):
    """Emit the same rest-space field and exact frame instants in Riffglass."""
    _, y, z = track["origin"]

    def f(n):
        return f"{n:.9f}"

    neck = f"""const lipPivot = point3(0m, {f(y - .0145)}m, {f(z - .0108)}m)
const miraNeck = skeleton([
    joint("base", miraOrigin), joint("head", miraPivot, parent = "base"),
    joint("lip", lipPivot, parent = "head")
])
const lipWidth = fieldInput("x").abs().smoothstep(0, 0.0139).oneMinus()
const lipRise = fieldInput("y").smoothstep({f(y - .0085)}, {f(y - .0028)})
const lipEdge = fieldInput("y").smoothstep({f(y - .00078)}, {f(y + .0001)}).oneMinus()
const lipDepth = fieldInput("z").smoothstep({f(z - .010)}, {f(z - .006)})
const lipInner = lipRise.multiply(lipEdge).multiply(lipDepth)
    .multiply(fieldInput("z").smoothstep({f(z - .0038)}, {f(z - .0028)}).oneMinus())
const lipArc = fieldInput("y").subtract(fieldInput("x").abs().smoothstep(0.00315, 0.006).scale(0.00125))
const lipFront = fieldInput("z").smoothstep({f(z - .00004)}, {f(z + .00029)})
const lipRim = fieldInput("z").smoothstep({f(z - .0024)}, {f(z - .0017)})
    .multiply(fieldInput("z").smoothstep({f(z - .00131)}, {f(z - .00095)}).oneMinus())
const lipOuter = lipFront.max(lipRim).multiply(lipRise).scale(0.60)
    .multiply(lipArc.smoothstep({f(y + .00010)}, {f(y + .00061)}).oneMinus())
const lipWeight = lipWidth.multiply(lipInner.max(lipOuter))"""
    keys = ",\n".join(
        f'    jointKey(seconds({i}, 24fps), "lip", pitch = {v:g}deg)'
        for i, v in track["pitchFrames"]
    )
    # Joint clips on the rigid actors cannot contain the extra joint.
    motion = f"""const miraTurns = {turns}
const miraMotion = jointMotion(5s, miraTurns, loop = false)
const lipKeys = [
{keys}
]
const faceMotion = jointMotion(5s, miraTurns.concat(lipKeys), loop = false)"""
    rig = """    .withWeights([influence("base", miraHeadWeight.oneMinus()),
        influence("head", miraHeadWeight.multiply(lipWeight.oneMinus())),
        influence("lip", miraHeadWeight.multiply(lipWeight))])
    .withClip("line", faceMotion))"""
    return neck, motion, rig


def read(text, turns):
    """Accept only the generated binding. Verify it against the actual project source."""
    import re

    pivot = re.search(r"const lipPivot = point3\(0m, ([.0-9]+)m, ([.0-9]+)m\)", text)
    if pivot is None:
        raise ValueError("Missing lip pivot")
    y, z = map(float, pivot.groups())
    keys = re.findall(r'jointKey\(seconds\((\d+), 24fps\), "lip", pitch = ([-0-9.]+)deg\)', text)
    frames = [[int(i), float(v)] for i, v in keys]
    if not (
        2 <= len(frames) <= END + 1 and frames[0][0] == 0 and frames[-1] == [END, 0]
        and all(i < j for (i, _), (j, _) in zip(frames, frames[1:]))
        and all(v == 0 or v in PITCH.values() for _, v in frames)
    ):
        raise ValueError("Invalid lip track")
    track = dict(origin=[0, round(y + .0145, 9), round(z + .0108, 9)], pitchFrames=frames)
    if not all(section in text for section in declarations(track, "[" + turns + "]")):
        raise ValueError("Unexpected lip binding")
    return track
