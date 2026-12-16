"""Optional lower lip roll for the fitted HM08 jaw at 24 fps.

The rigid child rotates after shape deformation. Distances here use metres.
F/V have a short visible hold. Full bilabial seals always take priority.
"""

from itertools import groupby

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


def _pitches(angle):
    """An ordered ladder of milder versions of a given target."""
    return [round(angle + .5 * i, 2) for i in range(int(-2 * angle))]


def _separated(shell, arch, margin=.18):
    """Require a separating axis with room to spare on every nearby pair.

    Triangle coordinates and margin are in mm. The SDK clearance pass
    still has to certify the motion between samples and the smoothed mesh.
    """
    from cycles.clearance import near, unresolved

    def bounds(t):
        return t.min(axis=1), t.max(axis=1)

    pairs = near(bounds(shell), bounds(arch), margin)
    for i in range(0, len(pairs), 384):
        a, b = pairs[i:i + 384].T
        block = np.concatenate((shell[a], arch[b]), axis=1)
        if unresolved(block[:, :, None], np.ones((1, 1)), np.zeros((len(a), 6)), margin).any():
            return False
    return True


def calibrate(track, kits, weights, *, curves=None):
    """Fit one pitch per contiguous phonetic hold, keeping its timing.

    The same alignment can yield different incisor clearance on different
    identities. Evaluate their cached geometry with the actual authored
    shape weights. A rapid jaw change can bring the lip much closer to
    the incisors between frame starts. Probe every intervening shape key
    during the hold too. The continuous SDK sweep is still required.
    """
    if track is None:
        return None

    origin = track["origin"]
    regions = {p["name"]: p for k in ("face", "oral") for p in kits[k]}
    upper = regions["OralUpper"]
    lip = []
    for name in ("Face", "Mouth"):
        region = regions[name]
        tri = region["triangles"]
        move = shares(region["positions"] / 10, origin) > 0
        selected = tri[move[tri].any(axis=1)]
        if len(selected):
            ids, corners = np.unique(selected, return_inverse=True)
            lip.append((region, ids, corners.reshape(-1, 3)))
    if not lip:
        raise ValueError("Missing lower lip influence")

    def pose(part, values, ids=slice(None)):
        rest = part["positions"][ids]
        points = rest.copy()
        for key, target in part.get("poses", {}).items():
            points += values[key] * (target[ids] - rest)
        return points / 10

    def geometry(values):
        arch = pose(upper, values)[upper["triangles"]] * 1000
        skin = [(part["positions"][ids] / 10, pose(part, values, ids), tri) for part, ids, tri in lip]
        return arch, skin

    def normals(points):
        a, b, c = points.transpose(1, 0, 2)
        return np.cross(b - a, c - a)

    def clears(angle, arch, skin):
        shell = []
        for base, points, tri in skin:
            after = apply(base, points, origin, angle)[tri]
            # Keep a reserve against nearly folded triangles, even if
            # the nearest incisor is still comfortably clear.
            a, b = normals(points[tri]), normals(after)
            if np.any((a * b).sum(1) <= .35 * (a * a).sum(1)):
                return False
            shell.append(after)
        return _separated(np.vstack(shell) * 1000, arch)

    parts = [upper] + [part for part, _, _ in lip]
    channels = {key for part in parts for key in part.get("poses", {})}
    extra = {}
    if curves is not None:
        extra = {key: curves[key] for key in channels}
    times = sorted({t for keys in extra.values() for t, _ in keys})

    frames = []
    for target, group in groupby(track["pitchFrames"], key=lambda item: item[1]):
        rows = list(group)
        if not target:
            frames.extend(rows)
            continue
        samples = [geometry({key: weights[key][i] for key in channels}) for i, _ in rows]
        for t in times:
            if rows[0][0] < t * FPS < rows[-1][0]:
                samples.append(geometry({key: sample(keys, t) for key, keys in extra.items()}))
        for candidate in _pitches(target):
            if all(clears(candidate, *row) for row in samples):
                frames.extend([i, candidate] for i, _ in rows)
                break
        else:
            raise ValueError(f"Lower lip cannot clear the upper teeth near frame {rows[0][0]}")
    return dict(origin=origin, pitchFrames=frames)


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
    # Keep the two lower vermilion rings coupled even when the
    # reconstructed corners shift sideways in the fitted muzzle.
    arc = y - 1.15 * _smooth(x, 2.5, 4.9)
    front = _smooth(z, -.04, .29)
    rim = _smooth(z, -2.4, -1.7) * (1 - _smooth(z, -1.31, -.95))
    outer = np.maximum(front, rim) * rise * .60 * (1 - _smooth(arc, .15, .52))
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
const lipArc = fieldInput("y").subtract(fieldInput("x").abs().smoothstep(0.0025, 0.0049).scale(0.00115))
const lipFront = fieldInput("z").smoothstep({f(z - .00004)}, {f(z + .00029)})
const lipRim = fieldInput("z").smoothstep({f(z - .0024)}, {f(z - .0017)})
    .multiply(fieldInput("z").smoothstep({f(z - .00131)}, {f(z - .00095)}).oneMinus())
const lipOuter = lipFront.max(lipRim).multiply(lipRise).scale(0.60)
    .multiply(lipArc.smoothstep({f(y + .00015)}, {f(y + .00052)}).oneMinus())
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
        and all(v == 0 or any(v in _pitches(angle) for angle in PITCH.values()) for _, v in frames)
    ):
        raise ValueError("Invalid lip track")
    track = dict(origin=[0, round(y + .0145, 9), round(z + .0108, 9)], pitchFrames=frames)
    if not all(section in text for section in declarations(track, "[" + turns + "]")):
        raise ValueError("Unexpected lip binding")
    return track
