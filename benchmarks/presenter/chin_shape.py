"""Optional adult chin sculpt. All offsets are in local millimetres."""

import numpy as np


def _fade(t):
    u = np.clip(t, 0.0, 1.0)
    return u * u * (3 - 2 * u)


def _bell(t, width):
    return np.exp(-((t / width) ** 2))


def fit(head, poses, source, performer):
    """Fit the lower face and recruit the chin during lip rounding and closure."""
    if performer not in ("mira", "ines"):
        raise ValueError("Expected a named adult presenter")
    ines = performer == "ines"
    fixed = set(source["neck"])
    fixed.update(i for row in source["rings"]["mouth"] for i in row)
    for region in ("mouth", "neck"):
        fixed.update(i for f in source["regions"][region] for i, _ in source["f"][f])
    ids = [
        i
        for i, (x, y, z) in head.items()
        if i not in fixed and abs(x) < 0.48 and y < head[725][1] and z > 0.95
    ]
    if not ids:
        return dict(head), dict(poses)
    p = np.array([head[i] for i in ids])

    # The landmarks follow the midline when combined with the other sculpts.
    apex = 100 * head[5163]
    floor, crease = 100 * head[733][1], 100 * head[725][1]
    x, y, z = 100 * p.T
    x = x - apex[0]
    a, side = abs(x), np.tanh(x / 10)
    gain = _fade((crease - y) / 8) * _fade((z - 95) / 22) * _fade((46 - a) / 11)

    # Ease the broad, level underside into the oblique border of the jaw.
    # The two sides rise at different rates. Carry Mira's sharper taper
    # farther back, letting Inés keep the wider mandibular angle.
    border = gain * _fade((crease - y) / 16)
    turn = _bell(y - floor - 0.008 * x**2, 13)
    support = (_bell(x - 23, 15) + _bell(x + 23, 15)) * turn
    centre = _bell(x + (1.3 if ines else -0.8), 17) * _bell(y - floor, 17)
    dx = side * (-0.98 if ines else -1.49) * support
    dy = ((1.43 - 0.31 * side) if ines else (1.96 + 0.38 * side)) * support
    dy -= (0.94 if ines else 1.32) * centre

    # Bring the fullest part of the mental pad down from the lip crease.
    # A shallow central hollow separates the two uneven lobes.
    height = y - apex[1] + 1.5 + 0.57 * side
    front = _fade((z - 111) / 20)
    cushion = _bell(height, 11) * _bell(x, 20)
    pair = _bell(height, 7.4) * _bell(a - (9 if ines else 7), 6.6)
    pit = _bell(height, 5.4) * _bell(x + (0.6 if ines else -0.9), 5.3)
    dz = (0.84 if ines else 1.65) * cushion + (0.68 - 0.29 * side) * pair
    dz -= (0.81 if ines else 0.15) * pit
    dz -= (0.54 if ines else 0.09) * _bell(height - 6, 3.9) * _bell(x, 14)

    offset = np.column_stack((border * dx, border * dy, gain * front * dz))

    # When the lower lip moves out, carry some of its movement down
    # to the chin. A seal raises the pad and compresses it centrally.
    # Neither action shifts the crease itself, the lip rings or the jaw
    # pivots. Reuse the authored channels, including partial contacts.
    pad = gain * front * _bell(y - apex[1], 9) * _bell(x, 16)
    lobes = pad * _bell(a - 7, 6.5)
    round_lip = np.column_stack((-0.19 * side * pad, -0.39 * pad, 0.81 * pad + 0.27 * lobes))
    seal = np.column_stack((-0.11 * side * pad, 0.51 * pad, 0.19 * pad + 0.34 * lobes))

    def move(shape, extra=0):
        points = np.asarray([shape[i] for i in ids]) + (offset + extra) / 100
        return {**shape, **dict(zip(ids, points))}

    action = {"round": round_lip, "seal": seal}
    return move(head), {k: move(v, action.get(k, 0)) for k, v in poses.items()}
