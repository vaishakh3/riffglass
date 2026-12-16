"""Shoulder stance and breath for the two presenter wardrobes."""

import numpy as np


def _smooth(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3 - 2 * t)


def _offset(points, *, crew=False):
    """One smooth displacement in decimetres, at breathAmplitude = 0.003 m.

    All panels, welts and collar folds use the same function of rest position.
    The return under the jaw and the top of the collar move only with bodyRoot.
    """
    x, y, z = points.T
    # The crew's higher clavicle line carries a little motion up the front
    # of the binding. The contact with the neck is still stationary.
    start, span = (5.695, 0.740) if crew else (5.475, 0.52)
    rise = _smooth((start - y) / span) * _smooth((y - 2.75) / 1.48)
    chest = np.exp(-(((y - 4.56) / 0.92) ** 2))
    clavicle = np.exp(-(((y - 5.04 + 0.034 * x) / 0.53) ** 2))
    center = np.exp(-(((x + 0.05) / 1.21) ** 2))
    side = np.tanh(x / 0.96)
    front = np.tanh((z - 0.17) / 0.46)
    # The shoulders rise with the clavicles. A seated upper arm takes less
    # of the expansion than the rib cage. Let the raised side lead slightly.
    out = 0.021 * side * chest * (0.46 + 0.54 * center)
    up = (0.020 * clavicle * (0.50 + 0.50 * side**2) + 0.006 * chest * center) * (1 - 0.065 * x)
    forward = 0.058 * chest * (0.23 + 0.77 * center) * front * (0.60 + 0.40 * front)
    return np.column_stack((out, up, forward)) * rise[:, None]


def _stance(points, jacket):
    """Carry every layer by the same map, with zero slope at the neck cut."""
    x, y, z = points.T
    # The original knit and denim already have a turned chest. Change which
    # shoulder supports the recording arm and let the sternum sit off axis.
    if jacket:
        roll, yaw, pitch, lean = 0.087, 0.064, 0.036, -0.061
    else:
        roll, yaw, pitch, lean = -0.032, -0.060, 0.043, -0.036
    # The first 46 neck anchors lie above this level on both characters.
    drop = 5.97 - y
    # Treat the tall rolled knit as an intact sleeve around the throat.
    # Deform from its outer edge onto the shoulders and into the rib cage.
    if jacket:
        base = 0.0
        wing = _smooth((np.abs(x) - 0.62) / 0.67)
    else:
        base = 0.80
        wing = _smooth((np.hypot(x - 0.06, z - 0.19) - 0.83) / 0.73)
    fall = wing + (1.0 - wing) * _smooth((drop - base) / 0.90)
    a, b, c = roll * fall, yaw * fall, pitch * fall
    # Relative to the base of the neck, turn, settle the shoulders and
    # draw the ribs slightly away from the lens. Below the clavicles the
    # transform approaches a rigid rotation and translation.
    deep = z - 0.19
    across = x * np.cos(b) + deep * np.sin(b)
    forward = deep * np.cos(b) - x * np.sin(b)
    side = across * np.cos(a) + drop * np.sin(a)
    down = drop * np.cos(a) - across * np.sin(a)
    height = 5.97 - down * np.cos(c) - forward * np.sin(c)
    depth = 0.19 + forward * np.cos(c) - down * np.sin(c)
    side += lean * _smooth((drop - base) / (1.74 - base))
    # A low broad ridge at the raised trapezius. Ease the other side out
    # over the acromion before it enters the sleeve.
    ridge = np.exp(-(((abs(x) - 0.97) / 0.49) ** 2) - ((y - 5.395) / 0.355) ** 2 - ((z - 0.12) / 0.72) ** 2)
    lead = np.tanh(x / 0.49) * (1.0 if jacket else -1.0)
    height += 0.019 * fall * ridge * lead
    depth += 0.016 * fall * ridge * (1.0 + lead)
    result = np.column_stack((side, height, depth))
    fixed = (drop <= base) & (wing == 0)
    result[fixed] = points[fixed]
    return result


def _frame(points, normals, jacket, *, inhale=False, crew=False):
    """Transport smooth normals, including duplicates along material seams."""

    def move(p):
        # Retain the original timing and expansion in rib-cage coordinates.
        return _stance(p + _offset(p, crew=crew) if inhale else p, jacket)

    p = np.asarray(points, dtype=float)
    n = np.asarray(normals, dtype=float)
    eps = 1.0e-4  # 0.01 mm
    jac = np.stack([(move(p + d) - move(p - d)) / (2 * eps) for d in eps * np.eye(3)], axis=-1)
    turned = np.linalg.solve(jac.transpose(0, 2, 1), n[..., None])[..., 0]
    turned /= np.linalg.norm(turned, axis=1, keepdims=True)
    fixed = (p[:, 1] >= 5.97 + eps) & (np.abs(p[:, 0]) <= 0.62 - eps)
    turned[fixed] = n[fixed]
    return move(p), turned


def add_inhale(parts):
    """Pose a complete wardrobe and its signed inhale target without mutation."""
    parts = list(parts)
    jacket = any(part["name"] == "OutfitDenimR" for part in parts)
    result = []
    for part in parts:
        if "inhale" in part.get("poses", {}):
            raise ValueError("Duplicate inhale target")
        p, n = part["positions"], part["normals"]
        rest, normals = _frame(p, n, jacket)
        raised, target = _frame(p, n, jacket, inhale=True, crew=part.get("crew", False))
        poses, directions = {"inhale": raised}, {"inhale": target}
        for key, points in part.get("poses", {}).items():
            original = part.get("poseNormals", {}).get(key)
            if original is None:
                poses[key] = _stance(np.asarray(points, dtype=float), jacket)
            else:
                poses[key], directions[key] = _frame(points, original, jacket)
        result.append(
            {**part, "positions": rest, "normals": normals, "poses": poses, "poseNormals": directions}
        )
    return result
