"""Layered presenter eyes for Cycles. Install once and update after each rig pose.

Retain the animated globe as the air interface. Its painted iris is sampled
on a separate recessed surface. All distances in this file are metres.
"""

import numpy as np


def aperture(portrait):
    """Inner and outer clear-chamber transition radii, relative to 6.1 mm."""
    return (0.840, 0.990) if portrait else (0.885, 0.962)


def _specular(tree, broad, *, portrait=False):
    """Resolve the small area light per shading point.

    Its image is narrower than a cornea triangle. Interpolate the signed
    light-plane hit instead of a sampled binary reflection. A smooth edge
    in each axis approximates the angular spread in the tear film.
    """
    node, link = tree.nodes.new, tree.links.new
    footprint = node("ShaderNodeAttribute")
    footprint.attribute_name = "corneal_window"
    hit = node("ShaderNodeSeparateXYZ")
    link(footprint.outputs["Vector"], hit.inputs[0])

    def profile(axis, blur, *, center=1.0, limits=(1.0, 0.0)):
        absolute = node("ShaderNodeMath")
        absolute.operation = "ABSOLUTE"
        link(hit.outputs[axis], absolute.inputs[0])
        n = node("ShaderNodeMapRange")
        n.interpolation_type = "SMOOTHSTEP"
        n.inputs["From Min"].default_value = center - blur
        n.inputs["From Max"].default_value = center + blur
        n.inputs["To Min"].default_value, n.inputs["To Max"].default_value = limits
        link(absolute.outputs[0], n.inputs["Value"])
        return n.outputs["Result"]

    def product(a, b):
        n = node("ShaderNodeMath")
        n.operation = "MULTIPLY"
        link(a, n.inputs[0])
        link(b, n.inputs[1])
        return n.outputs[0]

    if portrait:
        # Approximate the braces of a divided diffuser in the reflected ray's
        # light-plane coordinates. Keep the integrated weight of each axis.
        # The brace lies inside the flat part of the finite emitter's profile.
        def pane(axis, blur, width):
            edge = profile(axis, blur)
            # A cubic fade from 8% to 100% of the half width has its
            # mean at 54%. Absorb 54% at the centre of the support.
            covered = 0.54 * width
            clear = (1.0 - 0.14 * covered) / (1.0 - covered)
            grid = profile(axis, width * 0.46, center=covered, limits=(0.14, clear))
            return product(edge, grid)

        area = product(pane("X", 0.399, 0.485), pane("Y", 0.49, 0.315))
    else:
        area = product(profile("X", 0.46), profile("Y", 0.68))
    light = node("ShaderNodeAttribute")
    light.attribute_name = "corneal_radiance"
    energy = node("ShaderNodeVectorMath")
    energy.operation = "SCALE"
    link(light.outputs["Color"], energy.inputs[0])
    link(area, energy.inputs["Scale"])
    combined = node("ShaderNodeVectorMath")
    combined.operation = "ADD"
    link(energy.outputs[0], combined.inputs[0])
    link(broad, combined.inputs[1])
    return combined.outputs[0]


def _link_glass(tree, base, mask, analytic, *, portrait=False):
    # Trace camera rays through the front of the chamber. Approximate
    # illumination through it by direct transmission on shadow rays.
    link, node = tree.links.new, tree.nodes.new
    glass = node("ShaderNodeBsdfRefraction" if analytic else "ShaderNodeBsdfGlass")
    glass.inputs["IOR"].default_value = 1.336
    glass.inputs["Roughness"].default_value = 0.019 if analytic else 0.044
    cap = glass.outputs[0]
    if analytic:
        glass.inputs["Color"].default_value = (0.979, 0.979, 0.979, 1.0)
        reflection = node("ShaderNodeAttribute")
        reflection.attribute_name = "studio_reflection"
        visible = node("ShaderNodeEmission")
        link(_specular(tree, reflection.outputs["Color"], portrait=portrait), visible.inputs["Color"])
        link(node("ShaderNodeLightPath").outputs["Is Camera Ray"], visible.inputs["Strength"])
        sum_shader = node("ShaderNodeAddShader")
        link(cap, sum_shader.inputs[0])
        link(visible.outputs[0], sum_shader.inputs[1])
        cap = sum_shader.outputs[0]
    clear = node("ShaderNodeBsdfTransparent")
    clear.inputs["Color"].default_value = (0.964, 0.964, 0.964, 1.0)
    shell = node("ShaderNodeMixShader")
    link(node("ShaderNodeLightPath").outputs["Is Shadow Ray"], shell.inputs[0])
    link(cap, shell.inputs[1])
    link(clear.outputs[0], shell.inputs[2])
    combined = node("ShaderNodeMixShader")
    link(mask, combined.inputs[0])
    link(base.outputs[0], combined.inputs[1])
    link(shell.outputs[0], combined.inputs[2])
    link(combined.outputs[0], tree.nodes.get("Material Output").inputs["Surface"])


def shade(tree, bs, tone, *, analytic=True, portrait=False, iris_scale=1.0):
    """Leave the vessel texture on the sclera. Clear the iris aperture."""
    link = tree.links.new
    node = tree.nodes.new
    uv = node("ShaderNodeTexCoord").outputs["UV"]
    center = node("ShaderNodeVectorMath")
    center.operation = "SUBTRACT"
    center.inputs[1].default_value = (0.5, 0.5, 0.0)
    link(uv, center.inputs[0])
    # The existing UV patch is 32.4 by 19 mm, with a 6.1 mm iris radius.
    scale = node("ShaderNodeVectorMath")
    scale.operation = "MULTIPLY"
    scale.inputs[1].default_value = (32.4 / (6.1 * iris_scale), 19 / (6.1 * iris_scale), 0.0)
    link(center.outputs[0], scale.inputs[0])
    length = node("ShaderNodeVectorMath")
    length.operation = "LENGTH"
    link(scale.outputs[0], length.inputs[0])

    def ramp(lo, hi, a=0.0, b=1.0):
        n = node("ShaderNodeMapRange")
        n.interpolation_type = "SMOOTHSTEP"
        for key, value in zip(("From Min", "From Max", "To Min", "To Max"), (lo, hi, a, b)):
            n.inputs[key].default_value = value
        link(length.outputs["Value"], n.inputs["Value"])
        return n.outputs["Result"]

    # Preserve the dark limbal border on the front surface. The central
    # cap has no diffuse lobe or painted light source.
    _link_glass(tree, bs, ramp(*aperture(portrait), 1.0, 0.0), analytic, portrait=portrait)
    shade = node("ShaderNodeAttribute")
    shade.attribute_name = "lid_shadow"
    occlusion = node("ShaderNodeMath")
    occlusion.operation = "SUBTRACT"
    occlusion.inputs[0].default_value = 1.0
    link(shade.outputs["Fac"], occlusion.inputs[1])
    pigment = node("ShaderNodeVectorMath")
    pigment.operation = "SCALE"
    # The exposed sclera is a light grey. Near the moving waterlines the
    # transmitted colour picks up a little warmth from surrounding tissue.
    tissue = node("ShaderNodeMixRGB")
    link(shade.outputs["Fac"], tissue.inputs[0])
    # A warmer, less chalky sclera in the reference setup. Keep the local
    # variation, hydrated cornea and reflection independent of the tint.
    gain = np.array([0.674, 0.62, 0.618]) if portrait else np.ones(3)
    tissue.inputs[1].default_value = (*(gain * [0.641, 0.612, 0.599]), 1.0)
    tissue.inputs[2].default_value = (*(gain * [0.682, 0.506, 0.465]), 1.0)
    tint = node("ShaderNodeVectorMath")
    tint.operation = "MULTIPLY"
    link(tone, tint.inputs[0])
    link(tissue.outputs[0], tint.inputs[1])
    # A small contribution from the translucent scleral tissue at the
    # limbus feathers the dark ciliary border without changing its diameter.
    band = node("ShaderNodeMath")
    band.operation = "MULTIPLY"
    inside, outside = (
        ((0.774, 0.891), (0.94, 1.107, 0.241)) if portrait else ((0.862, 0.947), (0.972, 1.116, 0.085))
    )
    link(ramp(*inside), band.inputs[0])
    link(ramp(*outside, 0.0), band.inputs[1])
    veil = node("ShaderNodeMixRGB")
    link(band.outputs[0], veil.inputs[0])
    link(tint.outputs[0], veil.inputs[1])
    veil.inputs[2].default_value = (0.148, 0.148, 0.153, 1.0)
    link(veil.outputs[0], pigment.inputs[0])
    link(occlusion.outputs[0], pigment.inputs["Scale"])
    link(ramp(0.97, 1.45, 0.49, 0.28), bs.inputs["Coat Weight"])
    link(ramp(0.97, 1.45, 0.108, 0.174), bs.inputs["Coat Roughness"])
    bs.subsurface_method = "BURLEY"
    for key, value in (
        ("Subsurface Weight", 0.205),
        ("Subsurface Scale", 0.00060),
        ("Subsurface Radius", (1.0, 0.58, 0.47)),
        ("Roughness", 0.43),
        ("IOR", 1.376),
        ("Specular IOR Level", 0.09),
        ("Coat IOR", 1.336),
    ):
        bs.inputs[key].default_value = value
    return pigment.outputs[0]


def _seams(detail):
    """The exact authored source rings survive face edits, glTF seams and vertex reordering."""
    from lid_rings import SEAMS

    landmarks = np.array([rows[:2] for rows in SEAMS])
    index = np.searchsorted(detail.ids, landmarks)
    if index.max() >= len(detail.ids) or not np.array_equal(detail.ids[index], landmarks):
        raise ValueError("Expected the Mira lid topology")
    return detail.to_glb[index]


_LIGHT = (-0.244, -0.904, 0.931)
_SIZE = (0.118, 0.068)


def _ease(x):
    t = np.clip(x, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _unit(x):
    return x / np.maximum(np.linalg.norm(x, axis=-1, keepdims=True), 1.0e-14)


def _window(matrix, extent, energy, tint):
    """Effective linear radiance of a finite diffuse studio rectangle."""
    radiance = energy * np.array(tint) / (np.pi * np.prod(extent))
    return np.asarray(matrix, float), 0.5 * np.array(extent), radiance


def _studio(scene, bounce_fraction, spot=None, *, room_only=False):
    # The broad bounce card represents diffuse room fill. Its contribution
    # to the camera reflection can be restored with bounce_fraction=1.
    def energy(obj):
        return obj.data.energy * (bounce_fraction if obj.name == "Bounce" else 1.0)

    return [
        _window(obj.matrix_world, (obj.data.size, obj.data.size_y), energy(obj), obj.data.color)
        for obj in scene.objects
        if obj != spot
        and obj.type == "LIGHT"
        and obj.data.type == "AREA"
        and obj.data.shape == "RECTANGLE"
        and not obj.hide_render
        and obj.visible_glossy
        and (not room_only or obj.name == "Bounce")
    ]


def _reflect(points, normal, camera, rows, rotation, shift, windows, *, spot=None, apex=None):
    """Convolve finite studio emitters with the moving corneal reflection.

    At portrait sampling rates a stochastic 2% Fresnel lobe yields isolated
    sparkles. Integrate only the actual rectangular studio lights on the
    camera path. Keep refraction through the cap as a traced secondary ray.
    All arguments are in local head axes except the Blender light transforms.
    """
    view = _unit(camera - points)
    cosine = np.clip((view * normal).sum(1), 0.0, 1.0)
    direction = 2.0 * cosine[:, None] * normal - view
    # Test the ray toward the reflected light against both moving rims.
    # The lower rim masks upward-facing reflections during a partial blink.
    visible = _ease((direction[:, 2] - 0.08) / 0.19)
    for sign, seam in zip((1.0, -1.0), rows):
        edge = seam[np.argsort(seam[:, 0])]
        depth = np.interp(points[:, 0], edge[:, 0], edge[:, 2]) - points[:, 2]
        t = np.maximum(0.0, depth) / np.maximum(0.2, direction[:, 2])
        hit = points + t[:, None] * direction
        gap = sign * (np.interp(hit[:, 0], edge[:, 0], edge[:, 1]) - hit[:, 1])
        visible *= _ease((gap + 0.00016) / 0.00068)
    fresnel = 0.02067 + 0.97933 * (1.0 - cosine) ** 5
    p = (points @ rotation.T + shift)[:, [0, 2, 1]] * [1.0, -1.0, 1.0]
    d = (direction @ rotation.T)[:, [0, 2, 1]] * [1.0, -1.0, 1.0]
    total = np.zeros_like(p)

    def plane(matrix):
        base = (p - matrix[:3, 3]) @ matrix[:3, :3]
        ray = d @ matrix[:3, :3]
        valid = (ray[:, 2] > 0.03) & (base[:, 2] < 0.0)
        distance = -base[:, 2] / np.maximum(0.03, ray[:, 2])
        hit = base[:, :2] + distance[:, None] * ray[:, :2]
        return hit, valid, distance

    for matrix, half, radiance in windows:
        hit, valid, distance = plane(matrix)
        # Integrate over a projected surface footprint with a small angular
        # spread for the tear film. Avoid aliasing as a glint crosses cells.
        # Resolve the smaller, brighter eye light over a narrower footprint.
        diffusion = 0.5 + 0.5 * _ease((max(half) - 0.064) / 0.080)
        sigma = np.maximum(0.0001, distance[:, None] * [0.075, 0.092] * diffusion)
        spread = 0.5 * (np.tanh((hit + half) / sigma) - np.tanh((hit - half) / sigma))
        total += (np.prod(spread, axis=1) * valid)[:, None] * radiance
    incoming = (fresnel * visible)[:, None]
    if spot is None:
        return total * incoming
    matrix, half, radiance = spot
    hit, valid, _ = plane(matrix)
    local = np.zeros_like(p)
    local[:, :2] = np.clip(hit / half, -12.0, 12.0)
    # Suppress a second solution on the transition from the cornea to the
    # sclera. The outer surface is fitted for contact with the lateral lids.
    rho = np.linalg.norm(points[:, :2] - apex[:2], axis=1)
    through = _ease((0.00456 - rho) / 0.00136) * valid
    return total * incoming, local, radiance * incoming * through[:, None]


def _shadow(rows, points, *, chamber=False):
    """Soft lid contact and aperture occlusion in head axes, in metres."""
    x, y, z = points.T
    if chamber:
        # Measure at the front of the clear chamber to avoid counting the
        # 2.81 mm recess twice. The iris also receives traced cast shadows.
        z = z + 0.00281

    def shade(edge, side, overhang, reach, strength):
        ordered = edge[np.argsort(edge[:, 0])]
        gap = side * (np.interp(x, ordered[:, 0], ordered[:, 1]) - y)
        depth = np.interp(x, ordered[:, 0], ordered[:, 2]) - z
        # A straight overhanging rim blocks a segment of the projected
        # hemisphere. Add a softer short-range contact term at the seam.
        lip = overhang + np.maximum(0.0, depth)
        blocked = 0.5 * (1.0 - gap / np.hypot(gap, lip))
        return 0.32 * blocked + strength * _ease(1.0 - gap / reach)

    upper = shade(rows[0], 1.0, 0.00106, 0.00330, 0.53)
    lower = shade(rows[1], -1.0, 0.00060, 0.00148, 0.19)
    corner = np.minimum(abs(x - rows[0, 0, 0]), abs(x - rows[0, -1, 0]))
    recess = 0.14 * _ease(1.0 - corner / 0.0052)
    return 1.0 - (1.0 - upper) * (1.0 - lower) * (1.0 - recess)


def _depth(triangles, xy):
    """Intersect the evaluated eye triangles along local +Z in metres."""
    a, b, c = triangles.transpose(1, 0, 2)
    e, f = b - a, c - a
    d = e[:, 0] * f[:, 1] - f[:, 0] * e[:, 1]
    ok = (
        (d > 1e-14)
        & (triangles[:, :, 1].min(1) <= xy[:, 1].max())
        & (triangles[:, :, 1].max(1) >= xy[:, 1].min())
    )
    a, e, f, d = (v[ok] for v in (a, e, f, d))
    x, y = (xy[:, None, :] - a[None, :, :2]).transpose(2, 0, 1)
    u = (x * f[:, 1] - y * f[:, 0]) / d
    v = (y * e[:, 0] - x * e[:, 1]) / d
    z = np.where(
        (u >= -1e-9) & (v >= -1e-9) & (u + v <= 1.0 + 1e-9), a[:, 2] + u * e[:, 2] + v * f[:, 2], -np.inf
    ).max(axis=1)
    if not np.isfinite(z).all():
        raise ValueError("Mira waterline left the fitted eye surface")
    return z


def _strip(rows, globe, grid=None, *, portrait=False):
    """Roll the lower palpebral margin into a concave tear meniscus."""
    upper, lower = rows
    samples = np.linspace(1.0, 12.0, 67)
    j = samples.astype(int)
    edge = lower[j] + (lower[j + 1] - lower[j]) * (samples - j)[:, None]
    order = np.argsort(upper[:, 0])
    gap = np.interp(edge[:, 0], upper[order, 0], upper[order, 1]) - edge[:, 1]
    opening = _ease((gap - 0.00012) / 0.0016)
    taper = _ease((samples - 1) / 1.65) * _ease((12 - samples) / 1.80)
    # The free meniscus thins along the margin and collects near the
    # punctum. Vary its profile smoothly in the own coordinates of each eye.
    side = np.sign(lower[6, 0])
    width = (0.00106 if portrait else 0.00079) * (0.035 + 0.965 * taper) * (0.055 + 0.945 * opening)
    width *= 1.08 - 0.020 * samples + 0.115 * np.sin(2.13 * samples + side)
    width *= 1.0 + 0.082 * np.sin(4.03 * samples - 0.69 * side)
    edge[:, 2] -= (0.00030 if portrait else 0.00034) * (1 - opening * taper)
    y = edge[:, 1, None] + width[:, None] * np.array([-0.17, -0.115, -0.024, 0.091, 0.209, 0.316, 0.413])
    # A flatter exposed crest on the wider margin leaves room for the
    # concave return from the rim to the moving globe.
    section = (
        [-0.104, 0.029, 0.097, 0.078, 0.068, 0.012, -0.019]
        if portrait
        else [-0.115, 0.036, 0.106, 0.083, 0.054, 0.012, -0.014]
    )
    z = edge[:, 2, None] + width[:, None] * section
    x = np.broadcast_to(edge[:, 0, None], y.shape)
    # Anchor the last three samples to the actual moving globe. Sink the
    # last edge gently into the tear surface to eliminate visible gaps.
    if grid is None:
        water = _depth(globe, np.stack((x[:, -3:], y[:, -3:]), -1).reshape(-1, 2)).reshape(-1, 3)
    else:
        water = _front(grid, x[:, -3:], y[:, -3:])
    anterior, posterior = (0.82, 0.18) if portrait else (0.53, 0.47)
    z[:, -3] = np.maximum(water[:, 0] + width * 0.065, anterior * z[:, -3] + posterior * water[:, 0])
    z[:, -2] = water[:, 1] + width * 0.052
    z[:, -1] = water[:, 2] - 0.000031
    return np.stack((x, y, z), axis=-1), bool(gap[len(gap) // 2] > 0.00015)


def _faces(shape, side):
    grid = np.arange(np.prod(shape)).reshape(shape)
    a, b = grid[:-1, :-1].ravel(), grid[1:, :-1].ravel()
    faces = np.stack((a, b, b + 1, a + 1), axis=1)
    return faces if side else faces[:, ::-1]


def _grid(model, triangles):
    """Recover the fitted patch in increasing x and y from the original UVs."""
    ids = np.unique(triangles)
    uv = model.uvs[ids]
    grid = np.full((21, 49), -1, dtype=np.intp)
    grid[np.rint((1 - uv[:, 1]) * 20).astype(int), np.rint(uv[:, 0] * 48).astype(int)] = ids
    if len(ids) != grid.size or grid.min() < 0:
        raise ValueError("Expected the fitted 49 by 21 eye patch")
    return grid


def _front(grid, x, y):
    # In head axes the globe's horizontal and vertical shape keys are
    # separable. Intersect the two triangles of each original UV cell.
    u = np.interp(x, grid[10, :, 0], np.arange(49))
    v = np.interp(y, grid[:, 24, 1], np.arange(21))
    i, j = np.minimum(u.astype(int), 47), np.minimum(v.astype(int), 19)
    a, b = u - i, v - j
    z = grid[:, :, 2]
    p, q, r, s = z[j, i], z[j, i + 1], z[j + 1, i], z[j + 1, i + 1]
    return p + a * (q - p) + b * (r - p) + np.maximum(0.0, a + b - 1) * (s + p - q - r)


def _pivot(rows, pivot_mm=0.0):
    x = 0.95 * rows[0, 7, 0] + 0.05 * rows[0, 8, 0]
    ys, zs = [], []
    for line in rows:
        edge = line[line[:, 0].argsort()]
        ys.append(np.interp(x, edge[:, 0], edge[:, 1]))
        zs.append(np.interp(x, edge[:, 0], edge[:, 2]))
    return np.array([x, ys[1] + 0.52 * (ys[0] - ys[1]) + pivot_mm / 1000, 0.5 * sum(zs) - 0.0123])


def _disc(n=96, *, portrait=False, iris_scale=1.0):
    # The stroma starts at a narrow annulus over a recessed, dark pupil.
    # Continue past the limbus so oblique transmitted rays still find pigment.
    radial = np.array(
        [
            1.34,
            1.59,
            1.78,
            1.85,
            1.94,
            2.21,
            2.57,
            2.86,
            3.02,
            3.32,
            3.55,
            3.8,
            4.17,
            4.55,
            4.9,
            5.26,
            5.65,
            5.96,
            6.29,
            6.70,
        ]
    )
    phase = np.arange(n) * 2 * np.pi / n
    theta = np.r_[0.0, np.tile(phase, len(radial))]
    r = np.r_[0.0, np.repeat(radial, n)]
    # Slightly raised collarette and radial folds in the iris stroma.
    ridge = 0.086 * np.exp(-(((r - 2.97 - 0.145 * np.sin(11 * theta)) / 0.274) ** 2))
    folds = (0.021 * np.sin(23 * theta + 0.22 * r) + 0.014 * np.cos(31 * theta - 0.46 * r)) * _ease(
        (r - 2.1) / 0.42
    )
    depth = 2.81 + 1.04 * _ease((1.88 - r) / 0.35) - ridge - folds
    xy = r[:, None] * np.column_stack((np.cos(theta), np.sin(theta)))
    # The source image includes a little sclera beyond its 6.1 mm limbus.
    paint = np.minimum(1.0, 5.66 * iris_scale / np.maximum(r, 1.0))
    uv = 0.5 + xy * paint[:, None] / [32.4, 19.0]
    if portrait:
        # A brighter key in the portrait setup. Constrict the pupil in
        # physical space, spreading the same pigment out to the fixed limbus.
        # Keep the UVs and depth attached to each moving ring.
        xy *= (1.0 - 0.165 * _ease((4.76 - r) / 2.52))[:, None]
    v = 1 + np.arange(n)
    start = np.stack((np.zeros(n, int), v, np.roll(v, -1)), axis=1)
    a = np.arange(1, 1 + (len(radial) - 1) * n).reshape(-1, n)
    b = np.roll(a, -1, axis=1)
    faces = np.stack((a, a + n, b + n, b), axis=-1).reshape(-1, 4)
    return 0.001 * np.column_stack((xy, -depth)), uv, start.tolist() + faces.tolist()


_PLATE, _UV, _TRIANGLES = _disc()
_CONSTRICTED = _disc(portrait=True)[0]


def _stroma(side, *, portrait=False):
    """Bias broad fibre bundles and broken pigment lacunae in local iris space."""
    x, y = 1000.0 * _PLATE[:, :2].T
    r = np.hypot(x, y)
    phase = np.arctan2(y, x) / (2.0 * np.pi)
    rng = np.random.default_rng(13279 + 17 * side)

    def field(n, u):
        values = rng.normal(size=n)
        return np.interp((u % 1.0) * n, np.arange(n + 1), np.r_[values, values[0]])

    beam = field(16, phase)
    stream = field(38, phase + 0.0035 * (r - 3.0) * beam)
    arc = 3.16 + 0.21 * field(13, phase)
    pigment = 0.17 * beam + 0.121 * stream + 0.091 * field(43, phase)
    pigment += 0.22 * np.exp(-(((r - arc) / 0.31) ** 2)) * np.tanh(1.75 * stream)
    gate = _ease((r - 2.01) / 0.47) * _ease((5.26 - r) / 0.67)
    # Ambient scatter near the rear side of the dark ciliary border.
    edge = _ease((r - 4.62) / 0.80)
    if portrait:
        pigment = np.clip(1.26 * pigment, -0.45, 0.56)
    else:
        pigment = np.clip(pigment, -0.37, 0.52)
    return 1.0 + pigment * gate + 0.18 * edge


def _iris(grid, pivot, plate=_PLATE):
    center = grid[10, 24]
    front = center - pivot
    front /= np.linalg.norm(front)
    right = np.cross([0.0, 1.0, 0.0], front)
    right /= np.linalg.norm(right)
    basis = np.stack((right, np.cross(front, right), front))
    p = center + plate @ basis
    p[:, 2] = np.minimum(p[:, 2], _front(grid, p[:, 0], p[:, 1]) - 0.00020)
    return p


def _duct(rows, grid, side, *, portrait=False):
    """A low, wet caruncle at the nasal corner, between the moving lid rims."""
    u = np.linspace(0.0, 1.0, 23)[:, None]
    v = np.linspace(-1.0, 1.0, 13)[None, :]
    start, length = (0.000065, 0.00460) if portrait else (0.00022, 0.00394)
    x = rows[0, 0, 0] + (1 if side else -1) * (start + length * u)

    def edge(line):
        ordered = line[line[:, 0].argsort()]
        return [np.interp(x, ordered[:, 0], ordered[:, k]) for k in (1, 2)]

    (hi, zu), (lo, zl) = map(edge, rows)
    gap = np.maximum(hi - lo, 0.00003)
    gate = _ease((gap - 0.00007) / 0.0011)
    if portrait:
        # Tuck the lower edge under the lid and narrow towards the sclera.
        extent = _ease((1.0 - u) / 0.91)
        height = 0.87 * extent + 0.29 * np.exp(-(((u - 0.59) / 0.26) ** 2)) + 0.068
        edge_weight = (0.35 + 0.65 * v) * height + 0.10 * extent
    else:
        extent = np.sin(np.pi * u) ** 0.60
        edge_weight = 0.43 - 0.07 * u + v * (0.08 + 0.27 * extent)
    y = lo + gap * edge_weight
    x = np.broadcast_to(x, y.shape)
    floor = _front(grid, x, y)
    ceiling = zl + (zu - zl) * edge_weight
    if portrait:
        # Vary the lobe thickness with the local lid/globe separation.
        envelope = (1.0 - v**4) * _ease(u / 0.13) * _ease((1.0 - u) / 0.31) * gate
        crease = np.exp(-np.square((u - 0.60 - 0.112 * v) / 0.132))
        thickness = np.clip(ceiling - floor + 0.00011, 0.00021, 0.00091)
        z = floor - 0.000052 + thickness * envelope * (1.0 - 0.45 * crease)
    else:
        lobe = (1.0 - v * v) * extent * gate
        lobe *= 0.93 - 0.36 * np.exp(-(((u - 0.67 - 0.095 * v) / 0.080) ** 2))
        z = floor - 0.000065 + np.clip(ceiling - floor - 0.00008, 0.00026, 0.00095) * lobe
    return np.stack((x, y, z), axis=-1)


def _material(duct=False, *, portrait=False):
    import bpy

    mat = bpy.data.materials.new("Mira.Caruncle" if duct else "Mira.LowerLid")
    mat.use_nodes = True
    tree = mat.node_tree
    node, link = tree.nodes.new, tree.links.new
    bs = tree.nodes.get("Principled BSDF")
    wet = node("ShaderNodeAttribute")
    wet.attribute_name = "tear_fluid"
    pigment = node("ShaderNodeMixRGB")
    link(wet.outputs["Fac"], pigment.inputs[0])
    pigment.inputs[1].default_value = (0.184, 0.046, 0.039, 1.0) if duct else (0.206, 0.065, 0.052, 1.0)
    pigment.inputs[2].default_value = (0.320, 0.102, 0.088, 1.0) if duct else (0.321, 0.135, 0.115, 1.0)
    if portrait:
        pigment.inputs[1].default_value = (0.105, 0.036, 0.024, 1.0) if duct else (0.145, 0.059, 0.043, 1.0)
        pigment.inputs[2].default_value = (0.169, 0.051, 0.039, 1.0) if duct else (0.212, 0.081, 0.078, 1.0)
    link(pigment.outputs[0], bs.inputs["Base Color"])
    bs.subsurface_method = "BURLEY"
    for key, value in (
        ("IOR", 1.38),
        ("Specular IOR Level", 0.18),
        ("Roughness", 0.39),
        ("Subsurface Weight", 0.19),
        ("Subsurface Scale", 0.00041),
        ("Coat IOR", 1.336),
        ("Coat Weight", 0.72 if duct else 0.46),
        ("Coat Roughness", 0.131 if duct else 0.17),
    ):
        bs.inputs[key].default_value = value
    if portrait and duct:
        bs.inputs["Coat Roughness"].default_value = 0.072
    if not duct:
        # Keep the dry root matte and let the thin fluid edge catch light.
        link(wet.outputs["Fac"], bs.inputs["Coat Weight"])
        gloss = node("ShaderNodeMapRange")
        gloss.inputs["To Min"].default_value = 0.23
        gloss.inputs["To Max"].default_value = 0.09
        link(wet.outputs["Fac"], gloss.inputs["Value"])
        link(gloss.outputs["Result"], bs.inputs["Coat Roughness"])
        dry = node("ShaderNodeMath")
        dry.operation = "MULTIPLY"
        dry.inputs[1].default_value = 0.73 if portrait else 0.65
        link(wet.outputs["Fac"], dry.inputs[0])
        blend = node("ShaderNodeMixShader")
        link(dry.outputs[0], blend.inputs[0])
        link(bs.outputs[0], blend.inputs[1])
        link(node("ShaderNodeBsdfTransparent").outputs[0], blend.inputs[2])
        link(blend.outputs[0], tree.nodes.get("Material Output").inputs["Surface"])
    return mat


def _pigment(image, tag, portrait=False):
    import bpy

    mat = bpy.data.materials.new("Mira.Iris." + tag)
    mat.use_nodes = True
    tree = mat.node_tree
    node, link = tree.nodes.new, tree.links.new
    tex = node("ShaderNodeTexImage")
    tex.image = image
    tex.interpolation = "Linear"
    shadow = node("ShaderNodeAttribute")
    shadow.attribute_name = "iris_shade"
    scale = node("ShaderNodeVectorMath")
    scale.operation = "SCALE"
    pigment = tex.outputs["Color"]
    if portrait:
        saturation = node("ShaderNodeHueSaturation")
        saturation.inputs["Saturation"].default_value = 0.857
        value = node("ShaderNodeRGBToBW")
        link(pigment, value.inputs[0])
        shoulder = node("ShaderNodeMapRange")
        shoulder.interpolation_type = "SMOOTHSTEP"
        shoulder.inputs["From Min"].default_value = 0.022
        shoulder.inputs["From Max"].default_value = 0.096
        shoulder.inputs["To Min"].default_value = 1.038
        shoulder.inputs["To Max"].default_value = 0.73
        link(value.outputs[0], shoulder.inputs["Value"])
        link(shoulder.outputs[0], saturation.inputs["Value"])
        link(pigment, saturation.inputs["Color"])
        pigment = saturation.outputs["Color"]
    link(pigment, scale.inputs[0])
    link(shadow.outputs["Fac"], scale.inputs["Scale"])
    diffuse = node("ShaderNodeBsdfDiffuse")
    diffuse.inputs["Roughness"].default_value = 0.23
    link(scale.outputs[0], diffuse.inputs["Color"])
    link(diffuse.outputs[0], tree.nodes.get("Material Output").inputs["Surface"])
    return mat


def _part(rig, name, count, faces, material, uv=None, *, portrait=False):
    import bpy

    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(0.0, 0.0, 0.0)] * count, [], faces)
    mesh.materials.append(material)
    if uv is not None:
        ids = np.array([i for face in faces for i in face])
        layer = mesh.uv_layers.new(name="UVMap", do_init=False)
        layer.uv.foreach_set("vector", np.ascontiguousarray(uv[ids], dtype=np.float32).ravel())
        mesh.attributes.new("iris_shade", "FLOAT", "POINT")
    else:
        if "Caruncle" in name:
            u, v = np.meshgrid(np.linspace(0.0, 1.0, 23), np.linspace(-1.0, 1.0, 13), indexing="ij")
            wet = 0.08 + 0.81 * np.sin(np.pi * u) * (1.0 - v * v) * (
                1.0 - 0.6 * np.exp(-(((u - 0.67 - 0.095 * v) / 0.080) ** 2))
            )
        else:
            wave = np.arange(67)[:, None]
            phase = 0.53 if name.endswith("R") else 2.31
            wet = np.array(
                [0.03, 0.092, 0.285, 0.55, 0.9, 0.95, 0.99]
                if portrait
                else [0.03, 0.078, 0.17, 0.39, 0.74, 0.95, 0.99]
            )
            wet = wet * (0.85 + 0.105 * np.sin(0.41 * wave + phase) + 0.042 * np.cos(1.17 * wave))
        flow = mesh.attributes.new("tear_fluid", "FLOAT", "POINT")
        flow.data.foreach_set("value", wet.astype(np.float32).ravel())
    mesh.update()
    mesh.shade_smooth()
    obj = bpy.data.objects.new(name, mesh)
    rig.scene.collection.objects.link(obj)
    return obj


def _place(obj, points, rotation, shift, visible=True):
    world = points.reshape(-1, 3) @ rotation.T + shift
    blender = world[:, [0, 2, 1]] * [1, -1, 1]
    obj.hide_render = not visible
    obj.data.vertices.foreach_set("co", np.ascontiguousarray(blender, dtype=np.float32).ravel())
    obj.data.update()


class Eyes:
    """Install once, then update from the current Bridge snapshot after rig.apply."""

    def __init__(
        self,
        rig,
        lamp,
        power=1.72,
        *,
        bounce_fraction=0.38,
        focus=False,
        iris_light=False,
        opening=None,
        pivots=(0, 0),
        portrait=False,
        iris_scale=1.0,
    ):
        self.portrait = portrait
        self.iris_light = iris_light
        self.iris_scale = iris_scale
        self.opening = opening
        self.focus = None
        if focus:
            import eye_focus

            self.focus = eye_focus
        self.bounce_fraction = bounce_fraction
        self.rig = rig
        model = rig.source.actors["eyes"]
        self.bind = model.inverse[list(model.joints).index("head")]
        self.seams = _seams(rig.face_subdivision)
        self.pivot = [
            _pivot(rig.source.actors["face"].vertices[row].astype(float), mm)
            for row, mm in zip(self.seams, pivots, strict=True)
        ]
        self.globe, self.grids = [], []
        self.plate = _CONSTRICTED if portrait else _PLATE
        # The baked texture carries the measured limbus. Sample only its
        # pigment even on rays reaching the disc behind the opaque globe.
        uv = _UV if iris_scale == 1.0 else _disc(iris_scale=iris_scale)[1]
        self.stroma = [_stroma(side, portrait=portrait) for side in (-1, 1)]
        self.broad_gain = 0.372 if portrait else 1.0
        self.iris, self.duct, self.parts = [], [], []
        rim_mat, duct_mat = _material(portrait=portrait), _material(True, portrait=portrait)
        for i, tag in enumerate(("R", "L")):
            slot = next(j for j, part in enumerate(model.parts) if part.name == "Eye" + tag)
            faces = model.parts[slot].faces
            self.globe.append(faces)
            self.grids.append(_grid(model, faces))
            mat = rig.objects["eyes"].data.materials[slot]
            image = next(n.image for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
            self.iris.append(
                _part(rig, "Mira.Iris." + tag, len(_UV), _TRIANGLES, _pigment(image, tag, portrait), uv)
            )
            self.duct.append(
                _part(rig, "Mira.Caruncle." + tag, 23 * 13, _faces((23, 13), i).tolist(), duct_mat)
            )
            self.parts.append(
                _part(
                    rig,
                    "Mira.Waterline." + tag,
                    67 * 7,
                    _faces((67, 7), i).tolist(),
                    rim_mat,
                    portrait=portrait,
                )
            )
        self.lamp = lamp("Eye light", _LIGHT, (0.0, -0.13, 0.73), _SIZE, power, (1.0, 0.976, 0.946))
        import bpy

        bpy.context.view_layer.update()
        self.apply()

    def surfaces(self):
        frame = self.rig.current
        eyes, face = frame.poses["eyes"], frame.poses["face"]
        rotation = (eyes.joints["head"] @ self.bind)[:3, :3]
        for row, globe in zip(self.seams, self.globe):
            strip, visible = _strip(
                face.vertices[row] @ rotation, eyes.vertices[globe] @ rotation, portrait=self.portrait
            )
            # Rotate back from head axes and convert native metres to Blender.
            world = strip.reshape(-1, 3) @ rotation.T
            yield world[:, [0, 2, 1]] * [1, -1, 1], visible, strip.shape[:2]

    def _update_lids(self):
        frame = self.rig.current
        eyes, face = frame.poses["eyes"], frame.poses["face"]
        transform = eyes.joints["head"] @ self.bind
        rotation, shift = transform[:3, :3], transform[:3, 3]
        camera = (frame.camera[:3, 3] - shift) @ rotation
        windows = _studio(self.rig.scene, self.bounce_fraction, self.lamp)
        lamp = self.lamp.data
        power = 0.0 if self.lamp.hide_render or not self.lamp.visible_glossy else lamp.energy
        spot = _window(self.lamp.matrix_world, (lamp.size, lamp.size_y), power, lamp.color)
        self.window = None
        if self.focus:
            midpoint = rotation @ np.mean(self.pivot, axis=0) + shift
            origin = midpoint[[0, 2, 1]] * [1.0, -1.0, 1.0]
            windows, spot, key = self.focus.diffuser(
                windows, spot, origin, opening=self.opening, portrait=self.portrait
            )
            if key is not None:
                center = key[0][:3, 3][[0, 2, 1]] * [1.0, 1.0, -1.0]
                self.window = (center - shift) @ rotation
        reflected = np.ones((len(eyes.vertices), 4), np.float32)
        reflected[:, :3] = 0.0
        radiance = reflected.copy()
        footprint = np.zeros((len(eyes.vertices), 3), dtype=np.float32)
        shade = np.zeros(len(eyes.vertices), dtype=np.float32)
        for row, globe, grid in zip(self.seams, self.globe, self.grids):
            indices = np.unique(globe)
            lids = (face.vertices[row] - shift) @ rotation
            points = (eyes.vertices[indices] - shift) @ rotation
            normals = _unit(eyes.normals[indices] @ rotation)
            shade[indices] = _shadow(lids, points)
            apex = (eyes.vertices[grid[10, 24]] - shift) @ rotation
            broad, hit, small = _reflect(
                points, normals, camera, lids, rotation, shift, windows, spot=spot, apex=apex
            )
            # Reduce the broad camera return under the split diffuser. This
            # is a display calibration, separate from the transmitted rays.
            reflected[indices, :3] = broad * self.broad_gain
            footprint[indices] = hit
            radiance[indices, :3] = small
        mesh = self.rig.objects["eyes"].data
        attr = mesh.attributes.get("lid_shadow")
        if attr is None:
            attr = mesh.attributes.new("lid_shadow", "FLOAT", "POINT")
        attr.data.foreach_set("value", shade)
        attr = mesh.attributes.get("corneal_window")
        if attr is None:
            attr = mesh.attributes.new("corneal_window", "FLOAT_VECTOR", "POINT")
        attr.data.foreach_set("vector", footprint.ravel())
        for name, value in (("studio_reflection", reflected), ("corneal_radiance", radiance)):
            colors = mesh.color_attributes.get(name)
            if colors is None:
                colors = mesh.color_attributes.new(name=name, type="FLOAT_COLOR", domain="POINT")
            colors.data.foreach_set("color", value.ravel())
        mesh.update()

    def apply(self):
        self._update_lids()
        frame = self.rig.current
        eyes, face = frame.poses["eyes"], frame.poses["face"]
        transform = eyes.joints["head"] @ self.bind
        rotation, shift = transform[:3, :3], transform[:3, 3]
        for i, row in enumerate(self.seams):
            rows = (face.vertices[row] - shift) @ rotation
            grid = (eyes.vertices[self.grids[i]] - shift) @ rotation
            iris = _iris(grid, self.pivot[i], self.plate)
            # Direct rays already see lid occlusion. Retain a weaker margin
            # falloff on the underlying pigment than on the sclera.
            shadow = _shadow(rows, iris, chamber=True)
            pigment = self.stroma[i] * (1.046 - 0.43 * shadow)
            if self.portrait:
                pigment *= (0.586 - 0.19 * shadow) * (
                    1.0 - 0.62 * _ease((self.plate[:, 1] + 0.00135) / 0.00268)
                )
            if self.iris_light:
                import iris_light

                normals = _unit(eyes.normals[self.grids[i]] @ rotation)
                lamps = iris_light.windows(self.rig.scene, grid[10, 24], rotation, shift)
                pigment *= iris_light.gain(
                    iris, grid, normals, self.pivot[i], rows, *lamps, portrait=self.portrait,
                    iris_scale=self.iris_scale,
                )
            elif self.window is not None:
                pigment *= self.focus.chamber(
                    iris, grid[10, 24], self.pivot[i], self.window, iris_scale=self.iris_scale
                )
            self.iris[i].data.attributes["iris_shade"].data.foreach_set("value", pigment.astype(np.float32))
            _place(self.iris[i], iris, rotation, shift)
            strip, visible = _strip(rows, None, grid, portrait=self.portrait)
            _place(self.parts[i], strip, rotation, shift, visible)
            _place(self.duct[i], _duct(rows, grid, i, portrait=self.portrait), rotation, shift, visible)
