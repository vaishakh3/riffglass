"""Reuse the portrait groom's curves as opaque native hair ribbons.

Keep the original hair kit for write_guides. Only the exported glTF needs
the two-sided bob and sparse ribbons. When rendering actual fibres, Cycles
hides HairWisps and the raised cards. Only the optional fitted root
treatment changes the shared backing texture.
"""

import numpy as np

from cycles import cycles_wave as wave
from hair import _Mesh, _comb, _ease, _unit


def _basis(points):
    """Native decimetres to the groom's Z-up metres."""
    return points[..., [0, 2, 1]] * [0.1, -0.1, 0.1]


def _facing(paths):
    # Preserve the apparent width even as a strand turns behind an ear.
    radial = _unit((paths - [0.0, 7.46, 0.50]) / [0.70**2, 0.90**2, 0.92**2])
    return _unit(radial + [0.0, 0.0, 1.36])


def _ribbons(mesh, curves, knots, strands, *, roots=False):
    """Represent tiny families of adjacent shafts as one tapering ribbon."""
    paths, radii, pigment = curves
    paths = paths[:, knots][:, :, [0, 2, 1]] * [10, 10, -10]
    # Convert radius in metres to diameter in decimetres, scaled by
    # the number of shafts grouped in each sub-millimetre bundle.
    widths = radii[:, knots] * (20 * strands)
    facing = _facing(paths)
    t = np.linspace(0, 1, paths.shape[1])
    # Clumps in the raised sweep share pigment. The upper lengths bleach
    # a little with exposure. The follicle darkens before the first bend.
    shade = np.clip(51 + 157 * (0.697 - pigment[:, None]), 27, 99)
    tone = shade * (0.59 + 0.41 * _ease(t / 0.29))
    rgb = tone[:, :, None] * [1, 0.674, 0.492]
    if roots:
        rgb += (np.array([103, 62, 43]) - rgb) * (1 - _ease(t[:, None] / 0.56))
    # A curve coming straight out of the scalp can roll its ribbon over.
    # Reject these edge-on twists before averaging the vertex normals.
    tangent = np.gradient(_comb(paths, 0.71), axis=1)
    across = _unit(np.cross(tangent, facing))
    turn = (across[:, :-1] * across[:, 1:]).sum(axis=-1)
    for i in np.flatnonzero(turn.min(axis=1) > 0.33):
        mesh.filament(paths[i], facing[i], widths[i], rgb[i])


def _roots(texture, skin):
    """Mix the fitted skin under thin bundles at the foot of the strand atlas."""
    from portrait.texture import _LINEAR, _encode

    swatch = np.frombuffer(bytes.fromhex(skin.removeprefix("#")), dtype=np.uint8)
    if swatch.shape != (3,) or texture.shape != (512, 512, 3) or texture.dtype != np.uint8:
        raise ValueError("Expected an RGB skin swatch and the fitted strand atlas")
    # Keep the same dark fibres at every scale. Derive the irregular edge
    # from the authored strand map, never the camera or a playback clock.
    result = texture.copy()
    band = texture[:32]
    tone = band.mean(axis=2)
    contrast = (tone - tone.mean(axis=1, keepdims=True)) / 32
    spread = np.clip(1 + 0.44 * contrast, 0.57, 1.28)
    v = np.arange(len(band))[:, None] + 0.5
    amount = 0.54 * np.maximum(0, 1 - v / (25 * spread)) ** 2
    base = _LINEAR[band]
    result[:len(band)] = _encode(base + amount[..., None] * (_LINEAR[swatch] - base))
    return result


def _retain(mesh, wisps, bob, *, thin_loops=False):
    """Retain the bob's scattered tips or the updo's coil, curls and flyaways."""
    start = face = loop = 0
    while start < len(wisps["positions"]):
        count = int(wisps["triangles"][face].max()) - start
        if count < 2:
            raise ValueError("Expected paired presenter hair ribbons")
        end = start + 2 * count
        # Use the original, unmerged triangles, including their per-vertex
        # shading. Both grooms have 272 seven-knot baby hairs to replace.
        keep = count in (11, 14) if bob else count != 7
        if thin_loops and count == 22:
            # _LooseKnot.wisps emits groups of 3–6 escaped arcs per temple.
            # Retain complete paths at fixed intervals in authored order.
            keep = loop % 3 == 0
            loop += 1
        if keep:
            mesh.p.append(wisps["positions"][start:end])
            mesh.data.append(wisps["colors"][start:end])
            f = wisps["triangles"][face : face + 2 * (count - 1)]
            mesh.tri.append(f - start + mesh.count)
            mesh.count += end - start
        start = end
        face += 2 * (count - 1)


def _sweep(locks, edge):
    """Keep the lowest bundles close to the brow panel as they cross the forehead."""
    paths, radius, pigment = locks
    paths, radius = paths.copy(), radius.copy()
    rng = np.random.default_rng(7386)
    # First contour of the long side, followed by the adjacent lifted one.
    # The brow and temple meet at a shared point. X decreases up to the ear.
    leading = paths[:9]
    t = np.linspace(0, 1, paths.shape[1])
    free = _ease(t / 0.10) * (1 - _ease((t - 0.29) / 0.18))
    border = np.interp(leading[..., 0], edge[::-1, 0], edge[::-1, 2])
    clearance = rng.uniform(0.0012, 0.0042, (len(leading), 1))
    leading[..., 2] += free * np.clip(border + clearance - leading[..., 2], 0, 0.010)
    radius[:9] *= 1 - 0.40 * free

    # Bridge the exposed strip of cap with shorter interleaved lengths.
    # Share a planted root with a long lock, then peel away at the first bend.
    n = 32
    a = rng.integers(0, 9, n)
    b = rng.integers(9, 18, n)
    u = np.linspace(0, 1, 12)
    fan = _ease(u / 0.24)
    mix = rng.uniform(0.03, 0.94, (n, 1)) * fan
    p = paths[a, :24:2].copy()
    p += mix[..., None] * (paths[b, :24:2] - p)
    phase = rng.uniform(0, np.pi * 2, (n, 1)) + 7 * u
    p[..., 1] -= fan * (0.0020 + 0.0017 * np.cos(phase))
    p[..., 2] += fan * (0.0020 * np.sin(phase))
    r = locks[1][a, :24:2] * (1 - 0.94 * _ease((u - 0.57) / 0.43))
    return (paths, radius, pigment), (p, r, pigment[a])


def _tips(mesh, panel, rng):
    """Draw three finer, independently tapered ends from each broad lock."""
    end = panel[:, -6:]
    along = _unit(np.gradient(end[len(end) // 2], axis=0))
    across = _unit(end[-1] - end[0])
    t = np.linspace(0, 1, end.shape[1])
    for lane, sign in ((0, -1), (len(end) // 2, 0), (-1, 1)):
        spread = sign * rng.uniform(0.012, 0.030) + rng.uniform(-0.007, 0.007)
        length = rng.uniform(-0.009, 0.036)
        path = end[lane] + t[:, None] ** 2 * (spread * across + length * along)
        width = rng.uniform(0.0044, 0.0084) * (1 - 0.93 * _ease((t - 0.28) / 0.72))
        tint = np.array([1, 0.674, 0.492]) * rng.uniform(36, 73)
        mesh.filament(path, _facing(path), width, tint)


def _ends(body, mesh):
    """Taper only the opaque browser copy, after the last Cycles support faces."""
    rng = np.random.default_rng(820132)
    positions = body["positions"].copy()
    # Grid order from wave_hair.hair and write_guides. Skip cap and temple curls.
    start = 2 * 70 * 30
    groups = ((38, 5, 18), (2, 5, 27), (4, 17, 21), (9, 7, 27), (1, 8, 31), (2, 7, 29))
    for count, lanes, steps in groups:
        stop = start + count * lanes * steps
        panels = positions[start:stop].reshape(count, lanes, steps, 3)
        start = stop
        if (lanes, steps) == (5, 27):
            continue
        if lanes == 17:
            # Tuck the flat inner hem under the surrounding curls. The final
            # row and its neighbour are both transparent in cycles_wave.
            retreat = rng.uniform(0.42, 0.68, (count, lanes, 1))
            retreat[1::2, -1] = 0  # shared rear seam
            panels[:, :, -1] += retreat * (panels[:, :, -2] - panels[:, :, -1])
            continue
        for panel in panels:
            # Roll the width into the existing centreline, keeping the
            # authored bend, texture coordinates and terminal direction.
            centre = (panel[(lanes - 1) // 2] + panel[lanes // 2]) * 0.5
            width = np.linalg.norm(np.diff(panel[:, -1], axis=0), axis=1).sum()
            taper = _ease(np.linspace(-1, 0, steps) / rng.uniform(0.14, 0.22) + 1)
            fraction = 1 - rng.uniform(0.0022, 0.0046) / width
            panel += (centre - panel) * (fraction * taper[:, None])
            _tips(mesh, panel, rng)
    if start != len(positions):
        raise ValueError("Unexpected bob panel layout")
    # Match hair._Mesh.finish but keep all unrelated vertex frames bit-identical.
    f = body["triangles"]
    touched = np.any(positions != body["positions"], axis=1)
    neighbours = np.unique(f[touched[f].any(axis=1)])
    a, b, c = positions[f].transpose(1, 0, 2)
    face_normal = _unit(np.cross(b - a, c - a))
    sums = np.zeros_like(positions)
    for ids in f.T:
        np.add.at(sums, ids, face_normal)
    normals = body["normals"].copy()
    normals[neighbours] = _unit(sums[neighbours])
    # The inside surface is visible between the lifted curl and the jaw.
    return dict(body, positions=positions, normals=normals, doubleSided=True)


def native_hair(parts, face, *, bob, root_skin=None):
    """Return a fresh export kit. Leave source grids, maps and guides untouched."""
    body, wisps = parts
    if body["name"] != "HairSections" or wisps["name"] != "HairWisps" or face["name"] != "Face":
        raise ValueError("Expected presenter hair and facial skin")
    skin = _basis(face["positions"][face["triangles"]])
    skin = skin[skin[:, :, 2].max(1) > 0.658]
    # Each half of the fitted cap starts with a brow, temple and rear panel.
    caps = _basis(body["positions"][:4200]).reshape((2, 70, 30, 3))
    mesh = _Mesh()
    groom = body.get("groom")
    if root_skin is not None:
        if bob or groom not in ("loose-knot", "ponytail", "textured"):
            raise ValueError("Native roots need a fitted portrait hairline")
        body = dict(body, texture=_roots(body["texture"], root_skin))
    _retain(mesh, wisps, bob, thin_loops=root_skin is not None and groom == "loose-knot")
    for side, contours in enumerate((wave._LEFT, wave._RIGHT)):
        rng = np.random.default_rng(413968 + side)
        front = caps[side, :28]
        if bob:
            # At this density the groom yields nine fibres on each of
            # twelve contours per side. Use alternate knots for the bob.
            locks = wave._float_locks(front, contours, 0.03, rng, skin, side == 0)
            seam = wave._part_line(front, skin, side == 0, 50, rng)
            if side == 0:
                edge = caps[0, np.r_[:27, 28:53], 0]  # omit the duplicate seam point
                locks, temple = _sweep(locks, edge)
            _ribbons(mesh, locks, slice(None, None, 2), 11)
            _ribbons(mesh, seam, slice(None, None, 2), 8)
        # The longer side of the asymmetrical part needs its temple panel
        # too. The other brow panel already reaches the ear.
        panels = [(front, 86), (caps[0, 28:53], 83)] if side == 0 else [(front, 103)]
        if body.get("groom") in ("mara", "textured", "ponytail", "loose-knot"):
            # The brushed-back brow panels are nearly equal in length.
            panels = [(front, 86), (caps[side, 28:53], 50)]
        for cap, n in panels:
            roots = wave._hairline(cap, skin, n, rng)
            _ribbons(mesh, roots, [0, 1, 2, 4, 6, 7, 8], 8, roots=True)
    base = (mesh.count, sum(map(len, mesh.tri)))
    if base[0] > len(wisps["positions"]) or base[1] > len(wisps["triangles"]):
        raise ValueError("Exceeded the original hair ribbon budget")
    if bob:
        body = _ends(body, mesh)
        _ribbons(mesh, temple, slice(None), 8)
    result = mesh.finish("HairWisps", wisps["roughness"])
    for key, old in zip(("positions", "triangles"), base):
        if 10 * (len(result[key]) - old) > len(body[key]) + old:
            raise ValueError("Exceeded the native hair geometry budget")
    return [body, result]
