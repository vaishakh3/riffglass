"""Lip pigment and moisture, baked in the neutral mesh's UV frame."""

import numpy as np


def vermilion(color, x, y, lip, edge, depth, head, rings):
    """Paint into the current skin layer and return the lip roughness reduction."""
    mask = lip > 0
    u, v = 100 * x[mask], 100 * y[mask]  # millimetres
    d = depth[mask]  # outermost ring 1, inner lining 8

    def fade(t):
        f = np.clip(t, 0, 1)
        return f * f * (3 - 2 * f)

    def bell(t, width):
        return np.exp(-((t / width) ** 2))

    # Follow each corner. Depth along the face axis cannot distinguish a
    # receding outer corner from the wet lining, so use the authored rings.
    left, right = 100 * np.array([head[rings[4][i]] for i in (0, 14)])
    side = np.where(u < 0, left[0], right[0])
    reach = np.clip(u / side, 0, 1)
    centre = 50 * (head[rings[1][7]][1] + head[rings[1][26]][1])
    seam = centre + reach**2 * (np.where(u < 0, left[1], right[1]) - centre)
    top = fade((v - seam + 0.75) / 1.65)
    corner = fade((reach - 0.64) / 0.38)
    lining = fade((d - 4.3) / 2.45)

    # Break up the edge near the philtral columns. Follow the same lip
    # furrows as the normal map, letting them fade into the wet margin.
    bow = bell(abs(u) - 5.1, 2.9) - 0.92 * bell(u, 2.6)
    phase = 5.37 * u + 1.22 * np.sin(1.87 * u) + 0.16 * v
    streak = np.maximum(0, np.sin(phase)) ** 3
    mottling = np.sin(0.81 * u - 0.66 * v) + 0.54 * np.sin(2.12 * u + 0.37 * v)
    dry = bell(d - 2.8, 1.8)
    outline = bell(d - 1.65, 1.1) * top * bow
    strength = edge[mask] * (1 - 0.34 * corner * (1 - lining) + 0.34 * outline)
    strength *= 1 + dry * 0.085 * mottling
    base = color[mask]

    def mix(rgb, weight):
        a = np.clip(weight, 0, 1)[:, None]
        return base + (np.array(rgb, dtype=np.float32) - base) * a

    base = mix((165, 82, 77), strength)
    base = mix((128, 66, 65), 0.4 * strength * top)
    base = mix((192, 104, 100), 0.53 * strength * (1 - top) * (1 - corner))
    base = mix((116, 50, 51), dry * strength * (0.25 * streak + 0.046 * mottling))
    base = mix((95, 38, 42), strength * lining * (0.37 + 0.38 * corner))
    color[mask] = base

    # Keep a thin moist edge inside both lips and a drier upper lip.
    film = fade((d - 2.4) / 2.9)
    wet = np.zeros_like(lip)
    wet[mask] = lip[mask] * (
        0.127 + 0.083 * film - 0.047 * top * (1 - film) - 0.045 * corner + 0.017 * dry * (mottling - streak)
    )
    return wet
