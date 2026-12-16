"""Reuse the portrait groom's curves as opaque native hair ribbons.

Keep the original hair kit for write_guides. Only the exported glTF needs
the two-sided bob and sparse ribbons. Cycles hides HairWisps when rendering
actual fibres, so the offline groom need not inherit this sampling budget.
"""

import numpy as np

from cycles import cycles_wave as wave
from hair import _Mesh, _comb, _ease, _unit


def _basis(points):
    """Native decimetres to the groom's Z-up metres."""
    return points[..., [0, 2, 1]] * [0.1, -0.1, 0.1]


def _ribbons(mesh, curves, knots, strands, *, roots=False):
    """Represent tiny families of adjacent shafts as one tapering ribbon."""
    paths, radii, pigment = curves
    paths = paths[:, knots][:, :, [0, 2, 1]] * [10, 10, -10]
    # Convert radius in metres to diameter in decimetres, scaled by
    # the number of shafts grouped in each sub-millimetre bundle.
    widths = radii[:, knots] * (20 * strands)
    radial = _unit((paths - [0.0, 7.46, 0.50]) / [0.70**2, 0.90**2, 0.92**2])
    # Preserve the apparent width even as a strand turns behind an ear.
    facing = _unit(radial + [0.0, 0.0, 1.36])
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


def _retain(mesh, wisps, bob):
    """Retain the bob's scattered tips or the updo's coil, curls and flyaways."""
    start = face = 0
    while start < len(wisps["positions"]):
        count = int(wisps["triangles"][face].max()) - start
        if count < 2:
            raise ValueError("Expected paired presenter hair ribbons")
        end = start + 2 * count
        # Use the original, unmerged triangles, including their per-vertex
        # shading. Both grooms have 272 seven-knot baby hairs to replace.
        keep = count in (11, 14) if bob else count != 7
        if keep:
            mesh.p.append(wisps["positions"][start:end])
            mesh.data.append(wisps["colors"][start:end])
            f = wisps["triangles"][face : face + 2 * (count - 1)]
            mesh.tri.append(f - start + mesh.count)
            mesh.count += end - start
        start = end
        face += 2 * (count - 1)


def native_hair(parts, face, *, bob):
    """Return a fresh export kit. Leave source grids, maps and guides untouched."""
    body, wisps = parts
    if body["name"] != "HairSections" or wisps["name"] != "HairWisps" or face["name"] != "Face":
        raise ValueError("Expected presenter hair and facial skin")
    skin = _basis(face["positions"][face["triangles"]])
    skin = skin[skin[:, :, 2].max(1) > 0.658]
    # Each half of the fitted cap starts with a brow, temple and rear panel.
    caps = _basis(body["positions"][:4200]).reshape((2, 70, 30, 3))
    mesh = _Mesh()
    _retain(mesh, wisps, bob)
    for side, contours in enumerate((wave._LEFT, wave._RIGHT)):
        rng = np.random.default_rng(413968 + side)
        front = caps[side, :28]
        if bob:
            # At this density the groom yields nine fibres on each of
            # twelve contours per side. Use alternate knots for the bob.
            locks = wave._float_locks(front, contours, 0.03, rng, skin, side == 0)
            seam = wave._part_line(front, skin, side == 0, 50, rng)
            _ribbons(mesh, locks, slice(None, None, 2), 11)
            _ribbons(mesh, seam, slice(None, None, 2), 8)
        # The longer side of the asymmetrical part needs its temple panel
        # too. The other brow panel already reaches the ear.
        panels = [(front, 86), (caps[0, 28:53], 83)] if side == 0 else [(front, 103)]
        for cap, n in panels:
            roots = wave._hairline(cap, skin, n, rng)
            _ribbons(mesh, roots, [0, 1, 2, 4, 6, 7, 8], 8, roots=True)
    result = mesh.finish("HairWisps", wisps["roughness"])
    if any(len(result[k]) > len(wisps[k]) for k in ("positions", "triangles")):
        raise ValueError("Exceeded the original hair ribbon budget")
    # The bob's inside surface shows through the space between the lifted
    # curl and the jaw. Back-face culling exposes the background here.
    return [dict(body, doubleSided=True) if bob else body, result]
