"""Editable head controls in decimetres, Y up, nose towards positive Z."""

import gzip
import hashlib
import json
from pathlib import Path

import numpy as np


def donor():
    path = Path(__file__).resolve().parent / "source" / "portrait.json.gz"
    raw = gzip.decompress(path.read_bytes())
    if (
        hashlib.sha256(raw).hexdigest()
        != "501f0d90389cac3e677e41ac37f066f3e281c04eaafec7c6b92fd304722723c3"
    ):
        raise ValueError("Unexpected portrait archive. Run source/rebuild.py to verify the pinned data.")
    data = json.loads(raw)
    return data["head"], data["shapes"]


SOURCE, POSES = donor()


from lid_weights import lid_closure
from features import features, soften_nose
from affect import compensate
from identity import ines
from cast import MIRA, INES
from throat import sculpt_neck
from midface import midface


def neutral(*, actor=MIRA, refine=False):
    # Mix only the two adult endpoints. The age here is an artistic setting.
    def shape(end):
        return {i: np.array(xyz) for i, *xyz in POSES["caucasian-female-" + end]}

    young, old = shape("young"), shape("old")
    points = {}
    for i, *xyz in SOURCE["v"]:
        delta = (12 * young.get(i, 0) + old.get(i, 0)) / 13
        x, y, z = np.array(xyz) + np.round(delta, 10)
        # A little natural asymmetry in the smile and cheek planes.
        y += 0.5
        cheek = np.exp(
            -(((abs(x) - 0.40) / 0.25) ** 2) - ((y - 7.01) / 0.18) ** 2 - ((z - 1.22) / 0.28) ** 2
        )
        lip = np.exp(-(((abs(x) - 0.20) / 0.12) ** 2) - ((y - 6.68) / 0.13) ** 2 - ((z - 1.41) / 0.20) ** 2)
        points[i] = np.array(
            [
                x * (1.015 + 0.018 * cheek),
                y + x * (0.006 * cheek - 0.023 * lip),
                z + (0.017 + 0.012 * x) * cheek,
            ]
        )
    # The donor's inner lips leave a few small gaps beside the incisors.
    # Bring the inner rim into contact, tapering across adjacent quad rings.
    lips = SOURCE["rings"]["mouth"]
    for j, factor in enumerate([0.46, 1.0, 0.77, 0.26]):
        for k, i in enumerate(lips[j]):
            x = abs(points[i][0])
            edge = min(1.0, max(0.0, (x - 0.145) / 0.038))
            weight = min(1.0, x / 0.062)
            dy = (0.0057 + 0.0025 * edge) * weight * factor
            if k in (0, 14):
                dy *= 0.25
            points[i][1] += dy if k <= 14 else -dy
    # The age blend broadens the cut just below the jaw. Carry the same
    # taper into the costume mesh, then soften the outer ear silhouette.
    adjacent = {i: set() for i in points}
    for q in SOURCE["f"]:
        for (i, _), (j, _) in zip(q, q[1:] + q[:1]):
            adjacent[i].add(j)
            adjacent[j].add(i)

    def ramp(t):
        t = min(1.0, max(0.0, t))
        return t * t * (3 - 2 * t)

    sculpt = {}
    for i, p in points.items():
        x, y, z = p
        a = abs(x)
        ear = ramp((a - 0.596) / 0.155) * ramp((z + 0.10) / 0.21) * ramp((0.84 - z) / 0.155)
        ear *= ramp((y - 6.365) / 0.30) * ramp((7.77 - y) / 0.47)
        edge = ramp((a - 0.687) / 0.103)
        offset = np.mean([points[j] for j in sorted(adjacent[i])], axis=0) - p if ear else 0
        dx = -0.082 * x * np.exp(-(((y - 6.09) / 0.245) ** 2)) * ramp((0.83 - z) / 0.18)
        # Ease the rear third of the jaw and model the underside of the cheek.
        # Hold the lips, lids and neck opening in place for the shared rig.
        jaw = np.exp(-(((y - 6.55) / 0.204) ** 2)) * ramp((a - 0.319) / 0.212) * ramp((y - 6.255) / 0.205)
        jaw *= ramp((z - 0.295) / 0.47) * ramp((1.36 - z) / 0.165)
        ridge = np.exp(-(((y - 7.002) / 0.155) ** 2) - ((a - 0.39) / 0.21) ** 2) * ramp((z - 0.84) / 0.22)
        chin = np.exp(-(((y - 6.404) / 0.108) ** 2) - ((x - 0.016) / 0.218) ** 2) * ramp((z - 1.0) / 0.25)
        dx += -0.051 * x * jaw + 0.018 * x * ridge
        lift = 0.006 * jaw + 0.022 * ridge - 0.012 * chin
        sculpt[i] = (
            p
            + np.array(
                [
                    dx - 0.025 * np.sign(x) * ear,
                    0.059 * ear + lift,
                    0.007 * ear + 0.027 * ridge + 0.02 * chin,
                ]
            )
            + offset * (0.45 * ear * edge)
        )
    points = features(sculpt)
    if actor == INES:
        points = ines(points)
    points = soften_nose(points, SOURCE["f"], broader=actor == INES)
    if refine:
        points = midface(points, SOURCE)
    return deform(sculpt_neck(points), *lid_closure())


def deform(head, *changes):
    pose = {i: p.copy() for i, p in head.items()}
    for key, weight in changes:
        for i, *delta in POSES[key]:
            pose[i] += np.array(delta) * weight
    return pose


def close(head):
    return deform(head, *lid_closure(blink=True))


def expressions(head):
    # Separate corners and aperture so speaking and smiling can overlap.
    def mouth(*actions):
        pose = deform(head, *(("mouth-" + name, a) for name, a in actions))
        for i, xyz in head.items():
            x, y, z = xyz
            # The throat stays pinned. A gradual falloff towards it lets
            # the two rows under the jaw compress together during speech.
            if z < 1.04 and y < 6.65:
                t = np.clip(max((y - 6.26) / 0.35, (z - 0.76) / 0.28), 0, 1)
                pose[i] = xyz + (pose[i] - xyz) * (t * t * (3 - 2 * t))
        return pose

    smile = mouth(("corner-puller", 0.51), ("upward-retraction", 0.135), ("elevation", 0.36))
    smile = deform(smile, ("eye-left-slit", 0.10), ("eye-right-slit", 0.09))
    for i, xyz in head.items():
        x, y, z = xyz
        cheek = np.exp(
            -(((abs(x) - 0.34) / 0.235) ** 2) - ((y - 6.96) / 0.19) ** 2 - ((z - 1.16) / 0.30) ** 2
        )
        smile[i] += np.array([0.024 * x, 0.053, 0.025]) * cheek
        corner = np.exp(
            -(((abs(x) - 0.225) / 0.092) ** 2) - ((y - 6.67) / 0.13) ** 2 - ((z - 1.32) / 0.19) ** 2
        )
        smile[i][1] += (0.028 - 0.056 * x) * corner
        smile[i][0] += np.sign(x) * 0.025 * corner
        # The cheek rises on the far side of the fold from the corner.
        mid = 0.135 + 0.159 * np.clip((6.94 - y) / 0.28, 0, 1)
        reach = np.exp(-(((y - 6.82) / 0.155) ** 2) - ((z - 1.30) / 0.245) ** 2)
        smile[i][2] -= 0.012 * reach * np.exp(-(((abs(x) - mid) / 0.038) ** 2))
    # Separate the inner margins instead of sliding the whole smile up.
    # During a full bilabial seal the weight of this channel is zero.
    for index, ring in enumerate(SOURCE["rings"]["mouth"][:10]):
        factor = (1.0, 1.0, 1.0, 1.0, 0.97, 0.87, 0.67, 0.49, 0.28, 0.11)[index]
        for k, i in enumerate(ring):
            x = head[i][0]
            weight = np.exp(-((x / 0.166) ** 4))
            # The first arc goes under the lower lip. Both curves meet
            # with negligible change at the commissures.
            lift = (
                -0.0081 - 0.0057 * np.exp(-(((abs(x) - 0.113) / 0.061) ** 2))
                if k <= 14
                else 0.0149 - 0.0086 * min(1.0, abs(x) / 0.118)
            )
            smile[i][1] += lift * weight * factor
    poses = dict(
        open=mouth(("open", 0.51), ("elevation", 0.14)),
        wide=mouth(("retraction", 0.67), ("elevation", 0.22), ("corner-puller", 0.15)),
        round=mouth(("pursing", 0.54), ("protusion", 0.08)),
        seal=mouth(("compression", 0.38), ("eversion", 0.08)),
        smile=smile,
        blink=close(head),
        brow=deform(
            head,
            ("eyebrows-left-up", 0.86),
            ("eyebrows-right-up", 0.75),
            ("eyebrows-left-inner-up", 0.28),
            ("eyebrows-right-inner-up", 0.18),
        ),
    )
    return compensate(head, poses, SOURCE)
