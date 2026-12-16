"""Optional mouth and eye shading for the native Riffglass portrait.

Return ordinary glTF texture coordinates, base color and sky occlusion maps.
Keep the original vertex colors for Cycles, where enamel.bind supplies its
own tooth materials and the enclosing surfaces naturally cast shadows.
"""

import numpy as np


def _srgb(rgb):
    encoded = np.where(rgb < 0.0031308, rgb * 12.92, 1.055 * rgb ** (1 / 2.4) - 0.055)
    return np.rint(255 * encoded).astype(np.uint8)


def _ramps():
    # Both ramps use the same coordinate. Eight texels of padding at either
    # end keep mip filtering away from the opposite end of the lookup.
    u = (np.arange(64) + 0.5) / 64
    light = np.clip((u - 0.125) / 0.75, 0, 1) ** 2
    # The deeper return from oral tissue is warmer than the exposed edge.
    rgb = light[:, None] ** [1.0, 1.11, 1.19]
    sky = np.repeat(light[:, None] ** 0.72, 3, axis=1)

    pigment = np.tile(_srgb(rgb), (2, 1, 1))
    occlusion = np.tile(np.rint(255 * sky).astype(np.uint8), (2, 1, 1))
    return pigment, occlusion


def _visibility(part, anchor, width):
    # Bind-space distances in mm. This field moves with the arch as the jaw
    # opens. Depth and distance to the inner commissure limit incident light.
    x, y, z = ((part["positions"] - anchor) * 100).T
    side = np.abs(x) / width
    depth = -z
    if part["name"] == "OralTongue":
        blade = np.exp(-0.048 * np.maximum(0, depth - 22))
        return 0.34 * blade * np.exp(-2.96 * side**2), 0.82

    upper = part["name"] == "OralUpper"
    setback = np.maximum(0, depth - (6.6 if upper else 10.5))
    root = np.clip(((y if upper else -y) - 0.95) / 7, 0, 1)
    light = (0.878 if upper else 0.659) * np.exp(-0.043 * setback)
    light *= np.exp(-(2.61 if upper else 3.54) * side**3)
    light *= 1 - (0.27 if upper else 0.41) * root
    # Suppress lingual faces and soften the interdental return. Retain the
    # hand-authored dentine tint and the cooler translucent incisal band.
    facing = np.clip(part["normals"][:, 2] + 0.63 * x / width * part["normals"][:, 0], 0, 1)
    light *= 0.58 + 0.42 * facing
    red, green, _ = part["colors"].astype(float).T
    gum = green < 0.66 * red
    light[gum] *= 0.17
    return light, 0.54 if upper else 0.62


def cavity(head, parts):
    """Shade a fresh oral() result using its own lip anchors, preserving geometry."""
    if tuple(p["name"] for p in parts) != ("OralUpper", "OralLower", "OralTongue"):
        raise ValueError("Expected the presenter arches and tongue")
    anchor = 0.5 * (head[521] + head[524])
    width = 50 * np.linalg.norm(head[436] - head[7196])
    if not 16 <= width <= 32:
        raise ValueError("Unexpected presenter mouth width")
    pigment, sky = _ramps()
    result = []
    for part in parts:
        light, roughness = _visibility(part, anchor, width)
        u = 0.125 + 0.75 * np.sqrt(np.clip(light, 0, 1))
        uv = np.column_stack((u, np.full_like(u, 0.5)))
        result.append(dict(part, uv=uv, texture=pigment, occlusion=sky, roughness=roughness))
    return result


def sockets(head, parts):
    """Attach a soft, fixed lid shadow to each globe's vertex paint."""
    from cycles.tearfilm_soft import _shadow
    from lid_rings import SEAMS

    # Reuse the pure NumPy aperture calculation. Cycles recomputes it on
    # moving lids and ignores this vertex paint. Average over modest eye
    # excursions so the native gradient stays soft as the iris moves.
    rims = dict(zip(("EyeR", "EyeL"), SEAMS, strict=True))
    out = []
    for part in parts:
        if part["name"] not in rims:
            out.append(part)
            continue
        rows = rims.pop(part["name"])
        lids = np.array([[head[i] for i in row] for row in rows[:2]]) * 0.1
        points = part["positions"] * 0.1
        shadow = 0.4 * _shadow(lids, points)
        for channel in ("look", "up"):
            delta = 0.55 * (part["poses"][channel] * 0.1 - points)
            shadow += 0.15 * (_shadow(lids, points - delta) + _shadow(lids, points + delta))
        # Warm tissue near the corners. Keep the paint source, corneal
        # highlights, lashes and all blink/gaze targets untouched.
        tint = 1 - shadow[:, None] * [0.684, 0.79, 0.848]
        out.append(dict(part, colors=_srgb(tint)))
    if rims:
        raise ValueError("Expected both presenter eye surfaces")
    return out


def native_shade(head, kits, *, mouth=False, eyes=False):
    """Opt into either treatment independently, without mutating the inputs."""
    result = dict(kits)
    if mouth:
        result["oral"] = cavity(head, kits["oral"])
    if eyes:
        result["eyes"] = sockets(head, kits["eyes"])
    return result
