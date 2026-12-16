"""Optional camera reflection and anterior-chamber shading for the portrait eyes.

All positions in metres. This module never changes a surface, the light rig,
the eye animation or the texture coordinates. Pure NumPy, seek independent.
"""

import numpy as np


def _direction(v):
    return v / max(np.linalg.norm(v), 1e-12)


def _solid_angle(card, eye):
    """Small-angle projected area of a rectangular receiver from the eye."""
    matrix, half, _ = card
    ray = matrix[:3, 3] - eye
    cosine = np.dot(_direction(ray), matrix[:3, 2])
    return 4.0 * np.prod(half) * max(0.0, cosine) / max(np.dot(ray, ray), 1e-12)


def diffuser(windows, spot, eye, *, opening=None, portrait=False):
    """Resolve the eye card in the camera lobe without adding a new light.

    Broaden the tiny isolated emitter. The portrait setting concentrates the
    same target flux into a smaller highlight on dark irides. Transfer a
    limited share of the key's uniform reflection into it. Conserve the
    projected RGB radiance budget of both cards at the binocular midpoint.
    Positions and directions here use Blender axes.
    """
    matrix, half, radiance = spot
    area = _solid_angle(spot, eye)
    if not area or not np.any(radiance > 0):
        return windows, spot, None
    # Consider only front-facing emitters on the same side of the subject as
    # the eye light. The room also contains bright practicals behind the face.
    here = matrix[:3, 3] - eye
    candidates = [
        (float(np.mean(card[2])) * _solid_angle(card, eye), i)
        for i, card in enumerate(windows)
        if np.dot(card[0][:3, 3] - eye, here) > 0
    ]
    if not candidates:
        return windows, spot, None
    strength, index = max(candidates)
    if strength <= 0:
        return windows, spot, None
    key = windows[index]
    key_area = _solid_angle(key, eye)
    shape = np.array([1.21, 1.28] if portrait else [1.81, 2.03])
    if opening is not None:
        # The apartment's frosted pane is aligned to Blender Y and Z.
        # Restrict the diffuser symmetrically about the source centre.
        near, far, low, high = opening
        y, z = matrix[1:3, 3]
        limit = np.array([min(y - near, far - y), min(z - low, high - z)])
        shape = np.clip(limit / half, 1.0, shape)
    scale = np.prod(shape)
    factor = 0.83 * (1.81 * 2.03) / (1.21 * 1.28) if portrait else 0.83
    extra = radiance * area * max(0.0, factor * scale - 1.0)
    take = np.minimum(extra, 0.16 * key[2] * key_area)
    adjusted = list(windows)
    adjusted[index] = (key[0], key[1], key[2] - take / key_area)
    card = (matrix, half * shape, (radiance + take / area) / scale)
    return adjusted, card, key


def _smooth(t):
    x = np.clip(t, 0.0, 1.0)
    return x * x * (3.0 - 2.0 * x)


def chamber(iris, apex, pivot, key):
    """Estimate the concentration of transmitted light on the stroma.

    The analytic cornea traces camera refraction but lets shadow rays travel
    straight through it. A paraxial contraction approximates the missing flux
    from the near window. Use Snell's law for the centre ray and taper at the
    finite aperture. Leave the pupil and opaque limbal border untouched.

    iris, apex, pivot and key centre all use local head axes.
    """
    axis = _direction(apex - pivot)
    toward = _direction(key - apex)
    cosine = np.dot(axis, toward)
    if cosine <= 0:
        return np.ones(len(iris))
    eta = 1.0 / 1.336
    lateral = eta * (toward - axis * cosine)
    slope = lateral / np.sqrt(max(1e-8, 1.0 - np.dot(lateral, lateral)))
    delta = iris - apex
    depth = -delta @ axis
    tangent = delta + depth[:, None] * axis
    radius = np.linalg.norm(tangent, axis=1)
    # Central 8.4 mm corneal radius and the measured chamber depth. A 2.81 mm
    # central recess contracts a pencil of incoming rays to about 92% width.
    factor = np.clip(1.0 - depth * (1.0 - eta) / 0.0084, 0.86, 1.0)
    entry = np.linalg.norm(tangent + depth[:, None] * slope, axis=1) / factor
    pupil = _smooth((radius - 0.00193) / 0.00051)
    limbus = _smooth((0.00566 - radius) / 0.00094)
    # The extended window casts a broad penumbra across the aperture.
    gain = (factor**-2 - 1.0) * _smooth((0.00655 - entry) / 0.00235)
    return 1.0 + gain * pupil * limbus * _smooth(cosine / 0.42)
