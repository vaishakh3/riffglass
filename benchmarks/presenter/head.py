"""Editable head controls in decimetres, Y up, nose towards positive Z."""
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np


def donor():
    path = Path(__file__).resolve().parent / "source" / "portrait.json.gz"
    raw = gzip.decompress(path.read_bytes())
    if hashlib.sha256(raw).hexdigest() != "501f0d90389cac3e677e41ac37f066f3e281c04eaafec7c6b92fd304722723c3":
        raise ValueError("Unexpected portrait archive. Run source/rebuild.py to verify the pinned data.")
    data = json.loads(raw)
    return data["head"], data["shapes"]


SOURCE, POSES = donor()


def neutral():
    # Mix only the two adult endpoints. The age here is an artistic setting.
    def shape(end):
        return {i: np.array(xyz) for i, *xyz in POSES["caucasian-female-" + end]}
    young, old = shape("young"), shape("old")
    points = {}
    for i, *xyz in SOURCE["v"]:
        delta = (12 * young.get(i, 0) + old.get(i, 0)) / 13
        x, y, z = np.array(xyz) + np.round(delta, 10)
        # A little natural asymmetry in the smile and cheek planes.
        y += .5
        cheek = np.exp(-((abs(x) - .40) / .25) ** 2 - ((y - 7.01) / .18) ** 2 - ((z - 1.22) / .28) ** 2)
        lip = np.exp(-((abs(x) - .20) / .12) ** 2 - ((y - 6.68) / .13) ** 2 - ((z - 1.41) / .20) ** 2)
        points[i] = np.array([x * (1.015 + .018 * cheek), y + x * (.006 * cheek - .023 * lip),
                              z + (.023 + .012 * x) * cheek])
    # The donor's inner lips leave a few small gaps beside the incisors.
    # Bring the inner rim into contact, tapering across adjacent quad rings.
    lips = SOURCE["rings"]["mouth"]
    for j, factor in enumerate([.46, 1., .77, .26]):
        for k, i in enumerate(lips[j]):
            x = abs(points[i][0])
            edge = min(1., max(0., (x - .145) / .038))
            weight = min(1., x / .062)
            dy = (.0057 + .0025 * edge) * weight * factor
            if k in (0, 14):
                dy *= .25
            points[i][1] += dy if k <= 14 else -dy
    return deform(points, ("eye-left-slit", .18), ("eye-right-slit", .20))


def deform(head, *changes):
    pose = {i: p.copy() for i, p in head.items()}
    for key, weight in changes:
        for i, *delta in POSES[key]:
            pose[i] += np.array(delta) * weight
    return pose


def close(head):
    return deform(head, ("eye-left-closure", .86), ("eye-right-closure", .86))


def expressions(head):
    # Separate corners and aperture so speaking and smiling can overlap.
    def mouth(*actions):
        pose = deform(head, *(("mouth-" + name, a) for name, a in actions))
        for i, xyz in head.items():
            x, y, z = xyz
            if z < .90 and y < 6.65:
                t = np.clip((y - 6.26) / .35, 0, 1)
                pose[i] = xyz + (pose[i] - xyz) * (t * t * (3 - 2 * t))
        return pose
    smile = mouth(("corner-puller", .55), ("upward-retraction", .135), ("elevation", .36))
    smile = deform(smile, ("eye-left-slit", .20), ("eye-right-slit", .18))
    for i, xyz in head.items():
        x, y, z = xyz
        cheek = np.exp(-((abs(x) - .34) / .235) ** 2 - ((y - 6.96) / .19) ** 2 - ((z - 1.16) / .30) ** 2)
        smile[i] += np.array([.019*x, .050, .029]) * cheek
        corner = np.exp(-((abs(x)-.225)/.092)**2 - ((y-6.67)/.13)**2 - ((z-1.32)/.19)**2)
        smile[i][1] += (.017 - .051*x) * corner
    return dict(
        open=mouth(("open", .51), ("elevation", .14)),
        wide=mouth(("retraction", .67), ("elevation", .22), ("corner-puller", .15)),
        round=mouth(("pursing", .54), ("protusion", .08)),
        seal=mouth(("compression", .38), ("eversion", .08)),
        smile=smile,
        blink=close(head),
        brow=deform(head, ("eyebrows-left-up", .86), ("eyebrows-right-up", .75),
                    ("eyebrows-left-inner-up", .28), ("eyebrows-right-inner-up", .18))
    )
