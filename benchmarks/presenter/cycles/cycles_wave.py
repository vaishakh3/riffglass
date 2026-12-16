"""Optional Cycles fibres for wave_hair.py. Keep the fitted HairSections
interior and hide HairWisps. All controls stay in bind-space Blender metres.
"""

import numpy as np

if __package__:
    from . import cycles_hair as base
else:
    import cycles_hair as base

_unit, _ramp = base._unit, base._ramp
_TARGET = (3450, 8830, 68, 3370, 3010, 574, 1260)
_POINTS = (16, 25, 25, 22, 26, 27, 27)


def _lock(grid, kind, widths, n, rng):
    """Stratified fibres with shared curl families, loose tips and subtle flyaways."""
    steps = _POINTS[kind]
    t = np.linspace(0.0, 1.0, steps)[None, :]
    fraction = (np.arange(n) + rng.random(n)) / n
    arc = np.r_[0.0, np.cumsum(widths)]
    column = np.interp(fraction * arc[-1], arc, np.arange(len(grid)))
    # The shafts maintain a little separation at the root before converging
    # into distinct clumps. Neighbouring clumps loosen at different lengths.
    count = max(3, int(round(n / (11 if kind == 0 else 20))))
    family = np.minimum((fraction * count).astype(int), count - 1)

    def clump(lo, hi):
        return rng.uniform(lo, hi, (count, 1))[family]

    def strand(lo, hi):
        return rng.uniform(lo, hi, (n, 1))

    ends = clump(0.91, 1.02) + strand(-0.021, 0.029)
    if kind == 0:
        ends = strand(0.72, 0.97)
    if kind == 2:
        ends = strand(0.57, 1.0) ** 0.7
    # Very slight differences in phase at shared clump boundaries soften
    # coherent bands of specularity without making the shafts woolly.
    tau = (np.minimum(0.999, ends) * t + clump(-0.017, 0.017) * np.sin(12 * t) * np.sin(np.pi * t)) * (
        grid.shape[1] - 1
    )
    q = base._sample_grid(grid, column, tau)
    p = q[:, :, :3]
    tangent = _unit(np.gradient(p, axis=1))
    across = _unit(np.cross(tangent, q[:, :, 3:]))
    normal = _unit(np.cross(across, tangent))

    phase = clump(0.0, 2 * np.pi)
    comb = phase + clump(5.7, 12.4) * t
    kink = strand(10.0, 22.0) * t + strand(-np.pi, np.pi)
    fly = strand(0.0, 1.0) < (0.034 if kind == 0 else 0.048)
    untie = _ramp((t - 0.57) / 0.43)
    emerge = _ramp(t / 0.154)
    # Only tips are allowed to spread past the outer surface on the exposed
    # curls. The dipped ends of scalp hairs finish inside the long layers.
    amount = 0.33 if kind in (0, 2) else 1.0
    bend = clump(0.00064, 0.00354) * np.sin(comb) + clump(0.00026, 0.00083) * np.sin(2.16 * comb + phase)
    frizz = strand(0.00008, 0.00034) * np.sin(kink)
    loose = fly * (
        strand(0.00056, 0.0016) * np.cos(kink * 0.73) + strand(0.00022, 0.0015) * np.sin(4.0 * t)
    )
    wave = amount * emerge * (bend + frizz + loose)
    wave += untie * amount * (clump(-0.0029, 0.0029) + strand(-0.0013, 0.0013))
    # Bunch into fine irregular locks. Keep a gap between adjacent
    # groups so that some edges stay visible through antialiasing.
    halfspan = (fraction - (family + 0.5) / count)[:, None] * arc[-1]
    flow = np.median(
        across[:, steps // 2] @ (grid[-1, grid.shape[1] // 2, :3] - grid[0, grid.shape[1] // 2, :3])
    )
    wave -= np.sign(flow) * halfspan * emerge * clump(0.2, 0.65) * (1.0 - 0.38 * untie)
    thickness = clump(0.00049, 0.00228) + strand(-0.00048, 0.00046)
    height = amount * (thickness + clump(0.00057, 0.00142) * np.sin(1.56 * comb))
    height += fly * strand(0.0014, 0.0051) * np.sin(t * np.pi) ** 0.84
    height += strand(0.000063, 0.00028) * np.cos(kink)
    height = height * emerge + (1 - emerge) * (-0.00026)
    if kind == 0:
        height -= untie * 0.00172
    else:
        height += amount * (clump(-0.00166, 0.00265) + strand(-0.001, 0.001)) * untie
        extend = amount * (clump(0.00025, 0.0078) + strand(0.00011, 0.0069))
        p = p + untie[..., None] * tangent[:, -1:] * extend[..., None]
    xyz = p + across * wave[..., None] + normal * height[..., None]
    if kind in (1, 4, 5, 6):
        # Tip direction and exposed length are shared only inside a small
        # family. No common horizontal end plane remains.
        rise = _ramp((t - 0.73) / 0.27)
        advance = np.sign(p[:, 0:1, 0] * 0.06 + p[:, -1:, 0]) * clump(-0.006, 0.006)
        xyz[:, :, 0] += rise * advance
        xyz[:, :, 2] += rise * (clump(-0.0019, 0.004) - 0.001 * fly)
        xyz[:, :, 1] += rise * clump(-0.002, 0.002)
    if kind == 2:
        # A few free tips escape the curl. Orient the others into the
        # surrounding bulk to avoid the appearance of a single wire.
        envelope = _ramp(t / 0.22)
        direction = np.sign(grid[len(grid) // 2, len(grid[0]) // 2, 0])
        xyz[:, :, 0] += direction * envelope * clump(0.0004, 0.0038)
        xyz[:, :, 1] += envelope * clump(-0.00039, 0.00019)
    # Subdivision draws the skin a few tenths of a millimetre inward.
    # Recess the emergence, then preserve the entire free length.
    radial = _unit((p[:, :1] - [0.0, -0.050, 0.746]) / [0.070**2, 0.092**2, 0.090**2])
    xyz -= radial * (0.00084 * (1.0 - _ramp(t / 0.102)))[..., None]
    root = 28.0e-6 if kind == 2 else 32.0e-6 if kind == 0 else 41.0e-6
    taper = (0.52 + 0.48 * _ramp(t / 0.11)) * (1 - 0.934 * _ramp((t - 0.844) / 0.156))
    width = root * clump(0.91, 1.09) * strand(0.71, 1.17) * taper
    # Deep natural brown with warmer ribbons where small families share tone.
    sun = clump(0.0, 1.0) < 0.19
    tone = 0.772 + clump(-0.045, 0.074) + strand(-0.021, 0.031) - sun * clump(0.083, 0.161)
    return xyz, width, tone[:, 0]


def _separated(grid, kind, seed, density, left):
    """Long raised fibres that alternate between crossing and rejoining a clump.

    A small number of isolated fine hairs remain outside larger tapered
    groups. Pigment and length vary together within each tiny lock.
    """
    rng = np.random.default_rng(seed)
    families = {1: 14, 2: 4, 4: 26, 5: 31, 6: 24}[kind]
    families = max(2, round(families * np.sqrt(density)))
    strands = max(2, round(7 * np.sqrt(density)))
    count = families * strands
    group = np.repeat(np.arange(families), strands)

    def shared(lo, hi):
        return rng.uniform(lo, hi, (families, 1))[group]

    def solo(lo, hi):
        return rng.uniform(lo, hi, (count, 1))

    t = np.linspace(0.0, 1.0, 26)[None, :]
    spacing = (0.15 + 0.7 * rng.random(families) + np.arange(families)) / families
    u = spacing[group] + solo(-0.13, 0.13)[:, 0] / families
    end = np.clip(shared(0.62, 1.05) + solo(-0.043, 0.047), 0.58, 1.0)
    frac = t * end
    lane = base._sample_grid(grid, u * (len(grid) - 1), frac * (grid.shape[1] - 1))
    p = lane[:, :, :3]
    tangent = _unit(np.gradient(p, axis=1))
    # Use a smooth frame outside the card surface so the fibres cross
    # individual boundaries rather than inheriting every card crease.
    radial = _unit((p - [0.0, -0.052, 0.747]) / [0.074**2, 0.09**2, 0.096**2])
    side = np.array([-1.0, 0.0, 0.0] if left else [1.0, 0.0, 0.0])
    radial = _unit(radial + (side - radial) * 0.66 * _ramp((frac - 0.31) / 0.24)[..., None])
    toward = _unit(0.62 * radial + 0.38 * lane[:, :, 3:])
    across = _unit(np.cross(tangent, toward))
    normal = _unit(np.cross(across, tangent))
    envelope = _ramp(frac / 0.168) * (1 - 0.73 * _ramp((frac - 0.76) / 0.24))
    phase = shared(0.0, 2 * np.pi)
    shape = phase + shared(5.4, 13.1) * frac
    lift = shared(0.00121, 0.0053) + shared(0.00028, 0.0018) * np.cos(shape)
    lift += solo(-0.00037, 0.00086) + solo(0.000075, 0.00027) * np.sin(solo(13.0, 30.0) * t)
    high = (np.arange(count) % strands == 0)[:, None]
    lift += high * solo(0.0004, 0.0028)
    wave = shared(0.0011, 0.0051) * np.sin(shape) + solo(-0.00051, 0.00051)
    wave += shared(0.00027, 0.00092) * np.sin(2.18 * shape) + solo(0.00009, 0.0005) * np.sin(16 * t + phase)
    if kind == 2:
        lift *= 0.18
        wave *= 0.12
    p = p + (normal * lift[..., None] + across * wave[..., None]) * envelope[..., None]
    p -= radial * (0.00068 * (1 - _ramp(frac / 0.12)))[..., None]
    # Keep the hair slender at the ends while preserving a visible cluster
    # through the small grazing highlights that the brush direction creates.
    width = solo(31.0e-6, 50.0e-6) * (0.65 + 0.35 * _ramp(t / 0.15)) * (1 - 0.96 * _ramp((t - 0.78) / 0.22))
    tone = shared(0.594, 0.795)[:, 0] + solo(-0.036, 0.017)[:, 0]
    return p, width, tone


def _blend(start, end, rng, groups, *, temple=False, short=False):
    """Interleave neighbouring locks. The free ends still curl separately.

    New hairs grow from one actual guide row. They drift gradually into the
    adjacent section, crossing and breaking up its hard highlight. The two
    temple margins have fewer hairs and more variable lengths than the crown.
    """
    per = 6 if temple else 9
    n = groups * per
    group = np.repeat(np.arange(groups), per)

    def cluster(lo, hi):
        return rng.uniform(lo, hi, (groups, 1))[group]

    def hair(lo, hi):
        return rng.uniform(lo, hi, (n, 1))

    u, v = cluster(0.12, 0.88), cluster(0.16, 0.84)
    t = np.linspace(0.0, 1.0, 25)[None, :]
    phase = cluster(-np.pi, np.pi)
    length = np.clip(cluster(0.66, 0.987) + hair(-0.046, 0.048), 0.59, 1.0)
    if temple:
        length = np.clip(cluster(0.35, 0.92) + hair(-0.053, 0.069), 0.32, 0.96)
    frac = t * length

    def sample(g, x, w):
        lane = np.clip(x + hair(-0.095, 0.095), 0, 1)[:, 0] * (len(g) - 1)
        return base._sample_grid(g, lane, np.clip(w, 0, 1) * (g.shape[1] - 1))[:, :, :3]

    a = sample(start, u, frac)
    b = sample(end, v, frac + cluster(-0.031, 0.031) * np.sin(3.14159 * frac))
    turn = phase + cluster(5.2, 12.5) * frac
    weight = cluster(0.15, 0.859) + hair(-0.041, 0.041)
    weight = weight + cluster(0.052, 0.163) * np.sin(turn)
    if temple:
        # Scattered shorter hairs sit close to the cheek without defining
        # a second hard boundary. Keep sparse strands near the brow tails.
        weight = cluster(0.21, 0.83) + hair(-0.033, 0.044) + 0.079 * np.sin(turn)
    drift = _ramp(frac / 0.178)
    p = a + (b - a) * (drift * weight)[..., None]
    if short:
        # Follow the convex temple before turning in behind the ear.
        p[:, :, 0] += drift * (0.0023 + 0.0015 * np.exp(-(((p[:, :, 2] - 0.73) / 0.02) ** 2)))
        p[:, :, 0] += drift * 0.0052 * _ramp((0.72 - p[:, :, 2]) / 0.027)
    outward = _unit((p - [0.0, -0.052, 0.747]) / [0.074**2, 0.09**2, 0.096**2])
    tangent = _unit(np.gradient(p, axis=1))
    cross = _unit(np.cross(tangent, outward))
    nrm = _unit(np.cross(cross, tangent))
    life = drift * (1 - 0.62 * _ramp((frac - 0.71) / 0.29))
    ripple = cluster(0.00069, 0.0023) * np.sin(1.51 * turn) + hair(-0.00028, 0.00029)
    ripple += hair(0.00012, 0.00041) * np.sin(hair(17.0, 33.0) * t + phase)
    height = cluster(0.0018, 0.0064) + cluster(0.00042, 0.00175) * np.sin(turn + 0.95)
    height += hair(-0.00023, 0.00039) * np.sin(17.0 * frac + phase)
    if temple:
        height = height * (0.81 if short else 0.59)
        ripple *= 0.49
    p += life[..., None] * (nrm * height[..., None] + cross * ripple[..., None])
    p -= outward * (0.00061 * (1.0 - _ramp(frac / 0.121)))[..., None]
    root = 34.0e-6 if temple else 44.0e-6
    radius = (
        root * hair(0.74, 1.23) * (0.63 + 0.37 * _ramp(t / 0.14)) * (1 - 0.956 * _ramp((t - 0.75) / 0.25))
    )
    pigment = cluster(0.56, 0.821)[:, 0] + hair(-0.020, 0.024)[:, 0]
    return p, radius, pigment


def _transitions(batches, density, seed):
    # The first two pairs disperse the two temple curls into the surrounding
    # wave. Other pairs introduce subtle crossing clusters over the top front.
    pairs = [
        (44, 59),
        (45, 25),
        (59, 50),
        (60, 7),
        (6, 7),
        (7, 8),
        (8, 9),
        (9, 10),
        (10, 11),
        (12, 13),
        (50, 51),
        (51, 52),
        (52, 53),
        (25, 26),
        (26, 27),
        (27, 28),
        (28, 29),
        (29, 30),
        (30, 31),
        (55, 56),
        (56, 57),
        (61, 55),
    ]
    states = np.random.SeedSequence(seed, spawn_key=(605,)).spawn(len(pairs))
    for (i, j), state in zip(pairs, states):
        groups = max(3, round((57 if i in (44, 45) else 23) * density))
        yield _blend(
            batches[i][0],
            batches[j][0],
            np.random.default_rng(state),
            groups,
            temple=i in (44, 45),
            short=i == 45,
        )


def _clear_ear(p):
    """Follow the outer helix on the tucked side without clamping to a plane."""
    x, y, z = np.moveaxis(p, -1, 0)
    around = np.exp(-(((z - 0.723) / 0.025) ** 2) - ((y + 0.041) / 0.021) ** 2)
    # Pull just the innermost layers out, with a broad shoulder transition.
    gain = 1.0 - _ramp((x - 0.078) / 0.017)
    p[:, :, 0] += 0.0107 * around * gain
    return p


def _body(grid, left, front, n, rng):
    """Fill a volume around a broad scalp guide, independent of its mesh normals.

    Each group has a common cuticle direction and curl, individual diameter
    and pigment variation, and a narrower inner cluster. A damped wave pinches
    and opens these curls several times from the crown to the cut.
    """
    family_size = 11 if front else 15
    families = max(2, round(n / family_size))
    fractions = (np.arange(n) + rng.random(n)) / n
    group = np.minimum((fractions * families).astype(int), families - 1)
    center = (np.arange(families) + rng.uniform(0.22, 0.78, families)) / families

    def tuft(low, high):
        return rng.uniform(low, high, (families, 1))[group]

    def fibre(low, high):
        return rng.uniform(low, high, (n, 1))

    steps = 23 if front else 18
    t = np.linspace(0.0, 1.0, steps)[None, :]
    # Unequal guide lengths determine the starting direction and endpoint.
    s = center[group] * 0.64 + fractions * 0.36
    column = s * (len(grid) - 1)
    reach = np.clip(tuft(0.914, 1.045) + fibre(-0.014, 0.016), 0.82, 1.0)
    frac = t * reach
    q = base._sample_grid(grid, column, frac * (grid.shape[1] - 1))
    p = q[:, :, :3]
    tangent = _unit(np.gradient(p, axis=1))
    radial = _unit((p - [0.0, -0.051, 0.747]) / [0.073**2, 0.094**2, 0.094**2])
    radial[:, :, 2] *= 1.0 - 0.92 * _ramp((0.762 - p[:, :, 2]) / 0.067)
    across = _unit(np.cross(tangent, radial))
    normal = _unit(np.cross(across, tangent))

    # Move in and out of the dense layer. The strongest bends are shared by
    # only a few neighbouring fibres. None use the original sheet normals.
    phase = tuft(-np.pi, np.pi)
    drift = phase + tuft(6.5, 14.1) * frac
    phase2 = tuft(-np.pi, np.pi)
    bend = phase2 + tuft(19.1, 34.0) * frac
    mid = _ramp(frac / 0.153)
    tip = _ramp((frac - 0.69) / 0.31)
    wave = tuft(-0.0012, 0.0012) + tuft(0.0006, 0.00365) * np.sin(drift)
    wave += tuft(0.00036, 0.00161) * np.sin(bend)
    layer = tuft(-0.00142, 0.00683) + tuft(0.00064, 0.00278) * np.cos(drift + 0.62)
    layer += tuft(0.00047, 0.00129) * np.cos(1.15 * bend + 0.31)
    # Maintain a little independent space inside each lock, narrower near
    # the forehead. Keep the ear clear under the shorter half of the cut.
    width = (fractions - center[group])[:, None] * families
    twist = fibre(-np.pi, np.pi) + fibre(9.1, 20.3) * frac
    wave += width * 0.00068 + fibre(0.00005, 0.00029) * np.cos(twist)
    layer += fibre(-0.00028, 0.00027) + fibre(0.00006, 0.00032) * np.sin(twist)
    if not left and front:
        ear = np.exp(-(((p[:, :, 2] - 0.721) / 0.031) ** 2)) * _ramp((0.056 + p[:, :, 1]) / 0.02)
        layer += 0.0042 * ear
    # Endpoints taper beyond the old backing. Continue the last tangent so
    # individual strokes do not dissolve together at a horizontal edge.
    extension = tuft(0.0005, 0.013) + fibre(-0.00065, 0.002)
    p = p + tip[..., None] * tangent[:, -1:] * extension[..., None]
    p[:, :, 0] += tip * tuft(-0.0052, 0.0052)
    p[:, :, 2] += tip * tuft(-0.0016, 0.0025)
    p += mid[..., None] * (across * wave[..., None] + normal * layer[..., None])
    p -= radial * (0.00052 * (1.0 - _ramp(frac / 0.12)))[..., None]
    # Dark undergrowth and occasional warm chestnut highlights. Radius in
    # metres, with a smooth undamaged shaft before the final taper.
    lift = tuft(0.0, 1.0) < 0.104
    pigment = tuft(0.691, 0.848) + fibre(-0.031, 0.031) - lift * tuft(0.083, 0.17)
    taper = (0.71 + 0.29 * _ramp(t / 0.098)) * (1.0 - 0.947 * _ramp((t - 0.854) / 0.146))
    radius = tuft(0.000034, 0.000042) * fibre(0.86, 1.125) * taper
    if not left and front:
        p = _clear_ear(p)
    return p, radius, pigment[:, 0]


def _crown(grid, n, rng, left):
    """Separately raised outer lengths. Grouped fibres cross the top sweep."""
    steps = 21
    t = np.linspace(0.0, 1.0, steps)[None, :]
    family = np.arange(n) // 8

    def tuft(lo, hi):
        return rng.uniform(lo, hi, (family[-1] + 1, 1))[family]

    def solo(lo, hi):
        return rng.uniform(lo, hi, (n, 1))

    columns = np.clip(tuft(0.009, 0.922) + solo(-0.0032, 0.0032), 0.0, 0.999)[:, 0] * (len(grid) - 1)
    frac = t * (tuft(0.49, 0.82) + solo(-0.026, 0.028))
    q = base._sample_grid(grid, columns, frac * (grid.shape[1] - 1))
    p = q[:, :, :3]
    tangent = _unit(np.gradient(p, axis=1))
    outward = _unit((p - [0.0, -0.050, 0.746]) / [0.073**2, 0.093**2, 0.095**2])
    across = _unit(np.cross(tangent, outward))
    normal = _unit(np.cross(across, tangent))
    phase = tuft(0.0, 2.0 * np.pi) + tuft(5.0, 13.0) * t
    cross = tuft(-0.008, 0.008) * np.sin(phase)
    cross += tuft(0.00026, 0.00097) * np.sin(2.31 * phase) + solo(-0.00031, 0.00031)
    lift = tuft(0.005, 0.0115) + tuft(0.00063, 0.00239) * np.cos(phase)
    lift += solo(-0.00036, 0.00037) + solo(0.00011, 0.00033) * np.sin(solo(17.0, 26.0) * frac)
    if not left:
        cross *= 0.86
    gain = _ramp(frac / 0.151) * (1.0 - 0.71 * _ramp((t - 0.62) / 0.38))
    p += (across * cross[..., None] + normal * lift[..., None]) * gain[..., None]
    p -= outward * (0.00045 * (1.0 - _ramp(frac / 0.098)))[..., None]
    width = (
        solo(0.000031, 0.000043)
        * (0.73 + 0.27 * _ramp(t / 0.113))
        * (1.0 - 0.963 * _ramp((t - 0.731) / 0.269))
    )
    pigment = tuft(0.581, 0.798) + solo(-0.024, 0.024)
    if not left:
        p = _clear_ear(p)
    return p, width, pigment[:, 0]


def _volume(batches, density, seed):
    """Cap additional fibres at preview density, concentrating on the front."""
    panels = batches[46:50]
    states = np.random.SeedSequence(seed, spawn_key=(814,)).spawn(6)
    # Preserve the same sampling policy at lower densities and bound work for
    # a single still. The four panels cover the crown to the jaw on both sides.
    d = min(1.0, density / 0.45)
    for j, (grid, kind, _) in enumerate(panels):
        if kind != 3 or grid.shape[:2] != (17, 21):
            raise ValueError("Expected four jaw-length support panels")
        n = max(2, round(d * (2420, 672, 2210, 691)[j]))
        yield _body(grid, j < 2, j % 2 == 0, n, np.random.default_rng(states[j]))
        if j % 2 == 0:
            n = max(2, round(d * (401 if j == 0 else 381)))
            yield _crown(grid, n, np.random.default_rng(states[4 + j // 2]), j == 0)


def _hairline(grid, skin, n, rng, part=False):
    """Plant fine tapered hairs on the skin beneath the lifted front hair mass."""
    m, k = grid.shape[:2]
    along = grid[0, :16, :3] if part else grid[:, 0, :3]
    arc = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(along, axis=0), axis=1))]
    s = (np.arange(n) + rng.random(n)) * arc[-1] / n
    site = np.interp(s, arc, np.arange(len(arc)))

    def hair(lo, hi):
        return rng.uniform(lo, hi, (n, 1))

    if part:
        # Follow the parting on the actual skin, with a narrow opening at
        # its middle. The slanted row catches light on one side of each root.
        columns = hair(1.75, 4.5)[:, 0]
        rows = site[:, None]
        later = rows + hair(0.34, 1.63)
        endcol = np.minimum(m - 1, columns + hair(1.1, 3.6)[:, 0])
    else:
        columns = site
        rows = np.zeros((n, 1))
        later = hair(1.75, 4.8)
        endcol = columns
    q = base._sample_grid(grid, columns, rows)[:, 0, :3]
    end = base._sample_grid(grid, endcol, later)[:, 0, :3]
    normal = _unit((q - [0.0, -0.050, 0.746]) / [0.070**2, 0.092**2, 0.090**2])
    axis = end - q
    heading = _unit(axis - normal * (normal * axis).sum(1, keepdims=True))
    side = _unit(np.cross(normal, heading))
    # The tips gather into the first few millimetres of longer roots.
    offset = -0.00036 + 0.00081 * np.sin(295 * s[:, None]) + 0.00063 * np.sin(557 * s[:, None] + 0.98)
    length = hair(0.0043, 0.0136)
    if part:
        offset *= 0.51
        length *= 0.89
    else:
        offset += hair(-0.00232, 0.00021)
    birth = q + normal * 0.00135 + heading * offset + side * hair(-0.00048, 0.00057)
    shift = base._in_skin(birth, normal, skin)
    valid = np.isfinite(shift) & (np.abs(shift) < 0.0045)
    root = birth + normal * (np.where(valid, shift, 0.0)[:, None] - hair(0.00016, 0.00036))
    curl = np.sin(143 * s[:, None] + 0.3) + hair(-0.73, 0.73)
    outward = hair(0.00091, 0.00171)
    spread = side * length
    tip = root + heading * length + spread * (0.11 * curl) + normal * hair(0.00096, 0.00264)
    a = root + heading * length * 0.18 + spread * (0.22 * curl) + normal * outward
    b = root + heading * length * 0.61 + spread * (0.31 * curl) + normal * (outward + 0.00022)
    t = np.linspace(0.0, 1.0, 9)[None, :, None]
    p = (
        root[:, None] * (1 - t) ** 3
        + 3 * a[:, None] * t * (1 - t) ** 2
        + 3 * b[:, None] * t * t * (1 - t)
        + tip[:, None] * t**3
    )
    v = t[:, :, 0]
    radius = (
        hair(0.000013, 0.000027)
        * (0.24 + 0.76 * _ramp(v / 0.19))
        * (1.0 - 0.959 * _ramp((v - 0.52) / 0.48))
    )
    tone = hair(0.594, 0.818)[:, 0]
    return p[valid], radius[valid], tone[valid]


def _open_sweep(x, r, shade, kind):
    """Split the upper volume into softer highlights with naturally wandering crests.

    This pointwise bend field is evaluated in bind metres. Nearby fibres
    separate gradually with depth instead of following the card tangents.
    """
    if kind in (0, 2):
        return x, r, shade
    p = x.copy()
    a, b, c = x.transpose(2, 0, 1)
    rise = _ramp((c - 0.735) / 0.044)
    edge = _ramp((-b - 0.007) / 0.087)
    left = _ramp((0.02 - a) / 0.069)
    radial = _unit((x - [0.0, -0.051, 0.747]) / [0.074**2, 0.094**2, 0.096**2])
    # At the front, pull the centre part back a little so the scalp is visible.
    center = 0.026 - 0.013 * _ramp((c - 0.795) / 0.035)
    seam = 1.0 - _ramp((abs(a - center) - 0.0011) / 0.016)
    brow = np.exp(-(((c - 0.795) / 0.024) ** 2)) * _ramp((-b - 0.082) / 0.051)
    readiness = _ramp(np.linspace(0.0, 1.0, p.shape[1])[None, :] / 0.192)
    # Several gently crossing ridges react differently to the window.
    arc = 81.0 * a + 114.0 * c + 55.0 * b
    f = np.sin(152.0 * b + 118.0 * c + 1.15 * np.sin(arc))
    g = np.cos(292.0 * b - 110.0 * c + 1.19 * np.sin(arc * 0.73))
    h = np.sin(475.0 * b - 141.0 * a + 130.0 * c)
    crest = (0.00117 * f + 0.00093 * g + 0.00033 * h) * rise
    # Soften the mirrored double dome at the parting and bring highlights
    # forward on the fuller side. Preserve loose ends and outer temples.
    p += radial * (crest * readiness)[..., None]
    p[:, :, 0] += readiness * rise * (0.0033 * np.sin(96.0 * c + 41.0 * b) + 0.0021 * np.cos(115.0 * b))
    p[:, :, 1] += readiness * rise * (0.0023 * g + 0.0041 * seam * edge)
    p[:, :, 2] += readiness * (0.0026 * rise * f + 0.0025 * brow * seam)
    # A few broader dents prevent both sides cresting in a single lobed arc.
    slope = _ramp((x[:, :, 2] - 0.791) / 0.043)
    p[:, :, 2] -= (
        slope
        * readiness
        * (
            0.0071 * np.exp(-(((x[:, :, 0] + 0.028) / 0.031) ** 2))
            + 0.0033 * np.exp(-(((x[:, :, 0] - 0.051) / 0.017) ** 2))
        )
    )
    p[:, :, 1] += slope * readiness * (0.004 * left - 0.003) * edge
    # Let fine short hairs and overlapping curved sections show through
    # the first portion of the rise without making a translucent shell.
    radius = r * (1.0 - 0.44 * rise * edge - 0.224 * slope)
    return p, radius, shade


# Individual lifted locks crossing the broader undercut, authored in millimetres
# [X, forward, height] in the same rest space as the fitted head. A root station
# follows the actual part. The remaining knots guide the exposed shaft before it
# rejoins the body. Families do not share a common tangent field.
# fmt: off
_LEFT = [
    (  .6, [(14,139,800), (-9,141,797), (-32,142,793), (-53,138,782), (-60,132,752), (-69,126,722),
            (-84,124,705), (-93,114,686), (-92,112,667), (-83,105,648)]),
    ( 1.7, [(9,143,803), (-13,145,801), (-39,151,804), (-59,145,792), (-69,142,764), (-65,141,738),
            (-66,140,717), (-78,133,692), (-88,132,669), (-78,125,647)]),
    ( 2.2, [(10,145,808), (-11,148,810), (-31,150,806), (-60,145,785), (-76,140,764), (-77,132,735),
            (-68,132,714), (-71,138,695), (-86,127,676), (-79,119,653)]),
    ( 3.8, [(5,138,816), (-16,145,822), (-47,145,813), (-67,143,794), (-82,139,765), (-75,137,743),
            (-71,134,725), (-77,131,699), (-95,130,680), (-94,113,657)]),
    ( 4.2, [(2,138,821), (-19,145,818), (-43,149,810), (-66,144,808), (-86,135,791), (-88,134,766),
            (-81,124,741), (-73,126,723), (-84,125,695), (-88,124,670)]),
    ( 5.6, [(0,135,826), (-20,142,828), (-40,140,824), (-65,137,805), (-84,128,777), (-80,132,755),
            (-83,122,733), (-93,115,708), (-94,125,685), (-81,130,662)]),
    ( 6.6, [(-4,131,831), (-24,136,833), (-42,132,831), (-66,132,820), (-84,124,803), (-97,118,773),
            (-89,129,750), (-77,125,732), (-85,116,710), (-94,124,685)]),
    (  7., [(-2,127,837), (-29,134,835), (-59,133,822), (-79,123,797), (-89,117,769), (-92,119,744),
            (-88,101,721), (-93,107,698), (-101,119,675), (-92,111,651)]),
    ( 8.8, [(-6,122,839), (-31,129,847), (-54,124,835), (-70,116,811), (-84,107,795), (-96,98,772),
            (-93,96,747), (-99,98,721), (-102,104,695), (-104,112,678)]),
    (10.2, [(-8,117,845), (-38,120,849), (-59,115,840), (-84,110,815), (-91,106,786), (-88,100,756),
            (-94,91,730), (-105,88,708), (-102,105,688), (-96,115,664)]),
    (11.9, [(-3,110,844), (-30,108,855), (-61,112,837), (-78,103,820), (-92,98,793), (-91,94,768),
            (-96,86,744), (-94,84,715), (-102,101,693), (-97,110,668)]),
    (13.7, [(-7,106,849), (-32,98,858), (-61,90,845), (-76,86,821), (-96,84,807), (-93,78,776),
            (-95,71,754), (-102,68,730), (-98,69,710), (-104,85,684)]),
]
_RIGHT = [
    (  .6, [(36,128,796), (51,125,793), (64,118,781), (70,111,766), (71,103,748), (77,90,734),
            (82,70,724), (86,46,713), (89,32,697), (89,23,680)]),
    ( 1.1, [(41,130,801), (59,128,795), (71,123,782), (78,110,763), (78,95,745), (81,84,726),
            (87,64,709), (91,39,689), (94,29,669), (86,34,648)]),
    ( 2.4, [(40,133,807), (60,131,800), (77,117,788), (84,109,771), (85,99,754), (88,75,730),
            (93,63,714), (101,46,696), (100,35,677), (96,42,655)]),
    ( 3.5, [(41,129,813), (57,130,811), (73,125,808), (84,110,792), (87,97,769), (83,88,746),
            (86,67,728), (90,40,717), (93,33,695), (91,26,672)]),
    ( 4.1, [(38,128,817), (58,127,821), (74,119,807), (86,105,787), (90,90,765), (88,72,737),
            (87,49,718), (91,31,702), (97,34,681), (93,38,654)]),
    ( 5.2, [(37,126,822), (55,126,824), (74,115,811), (86,101,792), (91,88,766), (92,70,753),
            (93,53,729), (97,38,709), (102,30,689), (97,32,671)]),
    ( 6.4, [(35,125,828), (55,121,827), (70,114,822), (85,105,812), (89,94,791), (91,74,753),
            (96,54,738), (94,35,721), (95,29,702), (105,21,686)]),
    ( 7.7, [(33,118,836), (52,119,836), (69,114,824), (80,103,812), (88,91,790), (94,71,754),
            (93,48,739), (95,35,721), (98,31,702), (94,33,676)]),
    ( 8.5, [(34,114,832), (53,114,835), (68,111,830), (77,101,822), (87,94,802), (92,72,787),
            (99,55,765), (100,39,747), (98,29,722), (103,18,690)]),
    ( 10., [(32,109,836), (52,110,840), (70,105,826), (79,97,807), (90,81,783), (89,63,758),
            (95,47,737), (97,26,716), (101,19,696), (100,23,675)]),
    ( 12., [(31,98,842), (55,104,834), (68,98,830), (82,89,820), (88,84,798), (91,65,775),
            (99,51,753), (99,36,732), (97,21,707), (104,11,689)]),
    ( 14., [(33,96,840), (54,88,836), (72,86,825), (86,78,806), (95,61,777), (90,53,752),
            (96,34,728), (93,18,711), (98,18,686), (94,33,661)]),
]
# fmt: on


def _centers(curves, frac):
    """Cardinal interpolation of one guide per fibre."""
    idx, wt = base._cubic(frac * (curves.shape[1] - 1), curves.shape[1])
    return (curves[np.arange(len(curves))[:, None, None], idx] * wt[..., None]).sum(axis=2)


def _float_locks(grid, contours, density, rng, skin, left):
    """Interleaved, irregular families grown along the part and swept over the crown."""
    d = min(1.45, density / 0.45)
    count = max(9, round(135 * d))
    groups = min(count // 2, max(3, round(17 * np.sqrt(d))))
    # Subdivide a fixed strand budget into small tufts of differing thickness.
    # The long tail of the distribution leaves occasional broader highlights.
    weight = rng.lognormal(-0.11, 0.53, (len(contours), groups))
    ends = np.cumsum(weight, axis=1) / weight.sum(1, keepdims=True)
    bounds = np.rint(ends * (count - 2 * groups)).astype(int)
    sizes = (2 + np.diff(bounds, axis=1, prepend=0)).ravel()
    family = np.repeat(np.arange(len(sizes)), sizes)
    n = len(family)
    local = np.arange(n) - np.repeat(np.cumsum(sizes) - sizes, sizes)
    lane = (local + rng.uniform(0.08, 0.92, n)) / sizes[family] - 0.5

    def shared(lo, hi):
        return rng.uniform(lo, hi, (len(sizes), 1))[family]

    def solo(lo, hi):
        return rng.uniform(lo, hi, (n, 1))

    # Use the authored contours as a continuous comb. Adjacent tufts can
    # cross between them without stamping out twelve identical wave bands.
    station = family[:, None] // groups + shared(-0.58, 0.58) + solo(-0.045, 0.045)
    station = np.clip(station[:, 0], 0.0, len(contours) - 1.00001)
    j = station.astype(int)
    f = (station - j)[:, None]
    origins = np.array([i for i, _ in contours])
    root = origins[j, None] + f * (origins[j + 1] - origins[j])[:, None]
    root += shared(-0.26, 0.26) + solo(-0.13, 0.13)
    tracks = np.array([k for _, k in contours]) * [0.001, -0.001, 0.001]
    knots = tracks[j] + f[:, :, None] * (tracks[j + 1] - tracks[j])
    across = shared(1.65, 5.35) + solo(-0.31, 0.31)
    roots = base._sample_grid(grid, across[:, 0], root)
    foot = roots[:, 0, :3]
    normal = _unit((foot - [0.0, -0.050, 0.746]) / [0.070**2, 0.092**2, 0.090**2])
    ok = np.ones(n, dtype=bool)
    if skin is not None:
        # The guide includes volume above the scalp. Seed the ray slightly
        # under that layer to stay inside the bounded skin query.
        foot = foot - 0.00275 * normal
        depth = base._in_skin(foot, normal, skin)
        ok = np.isfinite(depth)
        foot = foot + normal * (np.where(ok, depth, 0.0)[:, None] - solo(0.00026, 0.00061))
    else:
        foot = foot - 0.00096 * normal
    # Independent clumps leave the same small region of the scalp at
    # different angles. They do not follow a ribbon edge underneath them.
    da = shared(-0.0044, 0.0044)
    db = shared(-0.0057, 0.0057)
    dc = shared(-0.0045, 0.0045)
    airy = solo(0.0, 1.0) < 0.057
    phi = shared(-np.pi, np.pi)
    where = np.linspace(0.0, 1.0, knots.shape[1])
    turn = phi + shared(3.5, 9.5) * where * (10.0 / 6.0)
    knots[:, :, 0] += da + 0.00171 * np.sin(turn)
    knots[:, :, 1] += db + 0.00220 * np.cos(turn + 0.72) - airy * solo(0.0016, 0.0048)
    knots[:, :, 2] += dc + 0.00273 * np.sin(turn + 0.14) + airy * solo(0.0004, 0.0032)
    # A few strands with conspicuously distinct tops. Reduce ends first,
    # then let hairs emerge out of the larger layer again over the cheek.
    knots[:, 0, 2] += shared(0.00075, 0.0035)[:, 0]
    if not left:
        knots[:, :, 0] += 0.0021 * _ramp((0.777 - knots[:, :, 2]) / 0.047)
        # Keep the narrower side close to the crown and tuck behind the ear.
        knots[:, :, 2] -= 0.0037 * _ramp((knots[:, :, 2] - 0.814) / 0.036)
    # Near the crown some roots first grow across the part. Let the
    # heavier side roll back over its own roots before the temple bend.
    bridge = _ramp((root - 3.4) / 6.7) * _ramp(shared(-0.55, 1.25))
    arch = bridge * (0.0180 if left else -0.0114)
    knots[:, :3, 0] += arch * [1.0, 0.61, 0.17]
    knots[:, :3, 1] -= bridge * [0.0058, 0.0048, 0.0017]
    knots[:, :3, 2] += bridge * [0.0012, 0.0018, 0.0004]
    if left:
        # Comb the tallest return diagonally into the lower side. A high
        # vertical rim just behind the part would read as a second hairline.
        bank = _ramp((knots[:, :1, 2] - 0.829) / 0.016)
        knots[:, :3, 2] -= bridge * bank * [0.0080, 0.0062, 0.0012]
    whole = np.concatenate([foot[:, None], knots], axis=1)
    t = np.linspace(0.0, 1.0, 37)[None, :]
    # Mixed lengths carry some strands around the cheek and let others
    # dissolve at the temples. Preserve the bend into the long S wave.
    length = np.minimum(1.0, shared(0.635, 1.063) + solo(-0.051, 0.058))
    p = _centers(whole, t * length)
    # Ease tight reversals into arcs without moving the planted ends.
    for _ in range(2):
        p[:, 1:10] = 0.52 * p[:, 1:10] + 0.24 * (p[:, :9] + p[:, 2:11])
    tangent = _unit(np.gradient(p, axis=1))
    outward = _unit((p - [0.0, -0.050, 0.746]) / [0.071**2, 0.095**2, 0.095**2])
    cross = _unit(np.cross(tangent, outward))
    normal = _unit(np.cross(cross, tangent))
    # Mid-shaft spacing is in the same order as the diameters. Let groups
    # rotate through the key light with separate phase and cuticle tilt.
    wave = phi + shared(9.8, 26.0) * t
    bend = shared(0.00025, 0.00145) * np.sin(wave) + shared(0.00012, 0.00049) * np.cos(2.17 * wave)
    drift = shared(0.00042, 0.00171) * np.cos(wave)
    kink = solo(0.0, 6.28) + solo(19.0, 47.0) * t
    # Round bundles with a broken frontier instead of evenly spaced fans.
    width = lane[:, None] * shared(0.00062, 0.00218)
    cycle = wave * 0.52 + solo(-0.95, 0.95)
    height = width * np.sin(cycle) + solo(-0.00026, 0.00026) + solo(0.00008, 0.00028) * np.cos(kink)
    lateral = width * np.cos(cycle) + solo(-0.00024, 0.00024) + solo(0.00006, 0.00031) * np.sin(kink)
    ease = _ramp(t / 0.103)
    p += ((bend + lateral)[..., None] * cross + (drift + height)[..., None] * normal) * ease[..., None]
    diameter = solo(0.000056, 0.000094) * shared(0.91, 1.10) * (1.0 - 0.29 * airy)
    taper = (0.44 + 0.56 * _ramp(t / 0.068)) * (1.0 - 0.95 * _ramp((t - 0.69) / 0.31))
    radius = 0.5 * diameter * taper
    pigment = shared(0.62, 0.816)
    honey = shared(0.0, 1.0) < 0.14
    light = shared(0.438, 0.595) + 0.063 * _ramp((root - 7.0) / 6.0)
    pigment = np.where(honey, light, pigment) + solo(-0.067, 0.05)
    # A few small, lighter families travel in and out of the surface. Keep
    # them cohesive at the crest while the finer strays peel off separately.
    raised = honey | (shared(0.0, 1.0) < 0.085)
    split = _ramp((t - 0.04) / 0.16) * (1.0 - _ramp((t - 0.67) / 0.29))
    edge = split * _ramp((p[:, :, 2] - 0.676) / 0.061)
    wavelet = 0.67 * wave + 0.54 * np.cos(kink)
    lift = raised * (0.00425 + 0.00185 * np.cos(wavelet))
    lift += airy * (0.00282 + 0.00087 * np.sin(1.57 * kink))
    active = _ramp((p[:, :, 2] - 0.742) / 0.037)
    p[:, :, 1] -= edge * lift * (1.0 if left else active)
    flank = _ramp((abs(p[:, :, 0]) - 0.063) / 0.025)
    p[:, :, 0] += edge * flank * lift * (-0.64 if left else 0.89)
    p[:, :, 2] += edge * active * (0.00147 * raised * np.sin(wavelet) + airy * 0.00117 * np.sin(kink))
    pigment -= 0.039 * raised
    if not left:
        p = _clear_ear(p)
    return p[ok], radius[ok], pigment[ok, 0]


def _part_line(grid, skin, left, n, rng):
    """Small crossing and reversing hairs along a softly irregular scalp seam."""

    def sample(lo, hi):
        return rng.uniform(lo, hi, (n, 1))

    s = (np.arange(n)[:, None] + rng.random((n, 1))) / n
    side = -1.0 if left else 1.0
    opening = 0.00115 * np.sin(14 * s + 0.63) + 0.00052 * np.sin(41 * s) - 0.00176 * (1 - s)
    width = 0.00057 + 0.00036 * np.sin(29 * s + 0.3)
    q = base._sample_grid(grid, sample(0.53, 1.96)[:, 0], s * 17.4)[:, 0, :3]
    q[:, 0] += (opening + side * (width + sample(0.00029, 0.0035)))[:, 0]
    normal = _unit((q - [0.0, -0.050, 0.746]) / [0.070**2, 0.092**2, 0.090**2])
    depth = base._in_skin(q, normal, skin)
    covered = np.isfinite(depth)
    foot = q + normal * (np.where(covered, depth, 0.0)[:, None] - sample(0.00016, 0.00043))
    tangent = _unit([side, 0.0, 0.0] - normal * normal[:, 0:1] * side)
    across = _unit(np.cross(tangent, normal))
    wander = sample(-0.47, 0.47) + 0.39 * np.cos(38 * s)
    drift = _unit(tangent + across * wander)
    kick = _unit(normal + across * sample(-0.51, 0.51) - tangent * sample(0.04, 0.68))
    fly = sample(0.0, 1.0) < 0.13
    length = sample(0.009, 0.028) + fly * sample(0.0021, 0.013)
    # The root first grows up, bends briefly across the part and rolls back
    # into the surrounding lock. Some strands keep the reverse direction.
    reverse = sample(0.0, 1.0) < 0.052
    towards = np.where(reverse, -0.74 * drift + 0.57 * across, drift)
    a = foot + kick * length * sample(0.21, 0.51)
    b = foot + length * (towards * 0.39 + kick * sample(0.34, 0.83) + across * sample(-0.22, 0.22))
    tip = foot + length * (towards + normal * sample(0.21, 0.59) + across * sample(-0.32, 0.31))
    t = np.linspace(0.0, 1.0, 13)[None, :, None]
    p = (
        foot[:, None] * (1 - t) ** 3
        + 3 * a[:, None] * t * (1 - t) ** 2
        + 3 * b[:, None] * t**2 * (1 - t)
        + tip[:, None] * t**3
    )
    t = t[:, :, 0]
    radius = (
        sample(0.000019, 0.000036)
        * (0.38 + 0.62 * _ramp(t / 0.21))
        * (1.0 - 0.96 * _ramp((t - 0.57) / 0.43))
    )
    shade = sample(0.556, 0.815)
    return p[covered], radius[covered], shade[covered, 0]


def _scattering(bpy, pigment):
    """Per-fibre pigment, cuticle tilt, roughness and melanin balance."""
    mat = bpy.data.materials.new("Ines • Chestnut waves")
    mat.diffuse_color = (0.033, 0.015, 0.008, 1.0)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    hair = tree.nodes.new("ShaderNodeBsdfHairPrincipled")
    hair.parametrization = "MELANIN"
    if hasattr(hair, "model"):
        hair.model = "CHIANG"
    source = tree.nodes.new("ShaderNodeAttribute")
    source.attribute_name = pigment
    # Variations are centred on a dark base, including the fallback for
    # implementations without curve-domain attribute support.
    fac = source.outputs["Fac"]

    def scalar(name, value):
        if hair.inputs.get(name) is not None:
            hair.inputs[name].default_value = value

    def drive(name, intercept, slope):
        slot = hair.inputs.get(name)
        if slot is None:
            return
        calc = tree.nodes.new("ShaderNodeMath")
        calc.operation = "MULTIPLY_ADD"
        tree.links.new(fac, calc.inputs[0])
        calc.inputs[1].default_value = slope
        calc.inputs[2].default_value = intercept
        tree.links.new(calc.outputs[0], slot)

    # New growth is darker than the weathered end of the same shaft.
    growth = tree.nodes.new("ShaderNodeHairInfo")
    colour = tree.nodes.new("ShaderNodeMapRange")
    colour.interpolation_type = "SMOOTHSTEP"
    for key, value in (("From Min", 0.035), ("From Max", 0.43), ("To Min", 0.767), ("To Max", 0.697)):
        colour.inputs[key].default_value = value
    tree.links.new(growth.outputs["Intercept"], colour.inputs["Value"])
    tone = tree.nodes.new("ShaderNodeMath")
    tone.operation = "ADD"
    tree.links.new(colour.outputs["Result"], tone.inputs[0])
    tree.links.new(fac, tone.inputs[1])
    tree.links.new(tone.outputs[0], hair.inputs["Melanin"])
    drive("Melanin Redness", 0.394, -0.48)
    drive("Roughness", 0.297, 0.198)
    drive("Radial Roughness", 0.325, 0.148)
    drive("Offset", np.deg2rad(2.74), 0.072)
    for name, value in [
        ("Coat", 0.018),
        ("IOR", 1.51),
        ("Random Color", 0.075),
        ("Random Roughness", 0.206),
    ]:
        scalar(name, value)
    tree.links.new(hair.outputs[0], out.inputs["Surface"])
    return mat


def _coverage(actor):
    """Interior beneath the strands, with feathering at the part and free ends."""
    faces = next(p.faces for p in actor.parts if p.name == "HairSections")
    if len(faces) != 19816 or np.min(actor.vertices[np.unique(faces), 1]) > 0.646:
        raise ValueError("Expected the wave_hair jaw-length HairSections mesh")
    x, y, z = actor.vertices.T
    u, v = actor.uvs.T
    coverage = np.ones(len(x), dtype="f")
    offset = 0

    def span(steps, lanes, count=1):
        nonlocal offset
        end = offset + 2 * (steps - 1) * (lanes - 1) * count
        result = np.unique(faces[offset:end])
        offset = end
        if len(result) != steps * lanes * count:
            raise ValueError("Unexpected HairSections group layout")
        return result

    noise = 0.013 * np.sin(920 * x + 630 * z) + 0.015 * np.sin(336 * x + 177 * y)
    for _ in (-1, 1):
        lip = span(30, 28)
        front = span(30, 25)
        back = span(30, 17)
        roots = np.r_[lip, front, back]
        coverage[roots] = 0.031 + 0.969 * _ramp((v[roots] - 0.036 + noise[roots] * 0.83) / 0.098)
        opening = 0.047 + 0.012 * np.sin(35 * v[lip]) + 0.007 * np.cos(81 * v[lip])
        seam = (1 - _ramp((u[lip] - opening) / 0.092)) * (1 - _ramp((v[lip] - 0.165) / 0.31))
        coverage[lip] *= 1.0 - 0.963 * seam
    # Hide raised cards. The interior panels retain a little depth in the
    # middle only. Their ends and leading edges taper under the true fibres.
    span_locks = span(18, 5, 38)
    temples = span(27, 5, 2)
    core = span(21, 17, 4)
    folds = span(27, 7, 9)
    fringe = span(31, 8)
    front = span(29, 7, 2)
    coverage[np.r_[span_locks, temples, folds, fringe, front]] = 0.0
    w = v[core] + noise[core]
    support = _ramp((w - 0.048) / 0.167) * (1.0 - _ramp((w - 0.692) / 0.174))
    edge = _ramp((u[core] - 0.012) / 0.238)
    coverage[core] = (0.061 + 0.281 * edge) * support
    return coverage


def _feather(rig):
    actor = rig.source.actors["hair"]
    mesh = rig.objects["hair"].data
    if len(mesh.vertices) != len(actor.vertices):
        raise ValueError("Hair geometry must retain the original vertex order")
    slot = next(i for i, p in enumerate(actor.parts) if p.name == "HairSections")
    tree = mesh.materials[slot].node_tree
    bs = tree.nodes.get("Principled BSDF")
    if bs is None or bs.inputs["Alpha"].is_linked:
        raise ValueError("Need the stock HairSections shader")
    bs.inputs["Roughness"].default_value = 0.773
    bs.inputs["Specular IOR Level"].default_value = 0.017
    opacity = mesh.attributes.new(name="WaveCoverage", type="FLOAT", domain="POINT")
    opacity.data.foreach_set("value", _coverage(actor))
    source = tree.nodes.new("ShaderNodeAttribute")
    source.attribute_name = opacity.name
    tree.links.new(source.outputs["Fac"], bs.inputs["Alpha"])


def strand_data(path, *, density=1.0, seed=461017, skin=None, pigment=None):
    """Generate a reproducible hair bundle with no Blender dependency."""
    if not np.isfinite(density) or not 0 < density <= 2.0:
        raise ValueError("Hair density should be in (0,2]")
    with np.load(path, allow_pickle=False) as data:
        layout = data["grids"]
        xyz = data["xyz"]
        if xyz.shape != (11673, 3) or xyz[:, 2].min() > 0.646:
            raise ValueError("Use the wave_hair jaw-length guides, not an updo")
        g = np.concatenate([xyz, data["normals"]], axis=1)
        wisps, counts = data["fibres"], data["counts"]
    batches = []
    cursor = 0
    totals = np.zeros(len(_TARGET))
    for kind, m, k in layout:
        grid = g[cursor : cursor + m * k].reshape((m, k, 6))
        width = base._widths(grid, kind)
        batches.append((grid, kind, width))
        totals[kind] += width.sum()
        cursor += m * k
    if cursor != len(g) or len(batches) != 62 or len(wisps) != counts.sum():
        raise ValueError("Unexpected wave guide layout")
    positions, radii, sizes = [], [], []

    def pack(x, r, tone=None):
        delta = _unit(np.diff(x, axis=1))
        keep = (delta[:, 1:] * delta[:, :-1]).sum(-1).min(1) > 0.04
        positions.append(x[keep].astype("f").reshape(-1, 3))
        radii.append(r[keep].astype("f").ravel())
        sizes.append(np.full(keep.sum(), r.shape[1], dtype="i"))
        if pigment is not None:
            pigment.append(
                np.full(keep.sum(), 0.758, dtype="f") if tone is None else tone[keep].astype("f")
            )

    streams = np.random.SeedSequence(seed).spawn(len(batches) + 2)
    for i, (grid, kind, width) in enumerate(batches):
        n = max(2, round(_TARGET[kind] * density * width.sum() / totals[kind]))
        pack(*_open_sweep(*_lock(grid, kind, width, n, np.random.default_rng(streams[i])), kind))
    child = np.random.SeedSequence(seed, spawn_key=(319,)).spawn(len(batches))
    for i, (grid, kind, width) in enumerate(batches):
        if kind in (1, 4, 5, 6):
            # Concentrate detail on the face, above the ears and on the
            # front edge of the crown. The rear interior remains dark.
            mid = grid[len(grid) // 2, grid.shape[1] // 2, :3]
            if mid[1] < -0.032:
                pack(*_open_sweep(*_separated(grid, kind, child[i], density, mid[0] < 0), kind))
    for i, (p, r, shade) in enumerate(_transitions(batches, density, seed)):
        pack(*_open_sweep(p, r, shade, 2 if i < 2 else 4))
    for x, r, tone in _volume(batches, density, seed):
        pack(*_open_sweep(x, r, tone, 3))
    streams2 = np.random.SeedSequence(seed, spawn_key=(4127,)).spawn(4)
    for j, (index, knots) in enumerate([(0, _LEFT), (3, _RIGHT)]):
        grip = batches[index][0]
        pack(*_float_locks(grip, knots, density, np.random.default_rng(streams2[j]), skin, j == 0))
        if skin is not None:
            amount = max(3, round(381 * min(1.0, density / 0.45)))
            pack(*_part_line(grip, skin, j == 0, amount, np.random.default_rng(streams2[2 + j])))
    for x, r in base._wisps(wisps, counts, np.random.default_rng(streams[-2]), density, skin is not None):
        pack(x, r)
    if skin is not None:
        rng = np.random.default_rng(np.random.SeedSequence(seed, spawn_key=(1888,)))
        for index, amount, part in [(0, 790, False), (3, 560, False), (0, 350, True), (3, 350, True)]:
            n = max(2, round(amount * min(1.0, density / 0.45)))
            pack(*_hairline(batches[index][0], skin, n, rng, part))
        for x, r in base._rootlets(batches, skin, np.random.default_rng(streams[-1]), density):
            pack(x, r)
    return np.concatenate(positions), np.concatenate(radii), np.concatenate(sizes)


def build_hair(
    path,
    *,
    density=1.0,
    seed=461017,
    material=None,
    name="Bob • Wavy chestnut fibres",
    collection=None,
    rig=None
):
    """Call once at the bind pose. Apply rig.attachment(blender_local=True) each frame."""
    import bpy

    skin = base._skin_triangles(rig) if rig is not None else None
    tones = []
    xyz, radius, sizes = strand_data(path, density=density, seed=seed, skin=skin, pigment=tones)
    if rig is not None:
        _feather(rig)
    data = bpy.data.hair_curves.new(name)
    data.add_curves(sizes.tolist())
    if hasattr(data, "set_types"):
        data.set_types(type="CATMULL_ROM")

    def write(key, dtype, domain, field, values):
        attr = data.attributes.get(key)
        if attr is None:
            attr = data.attributes.new(name=key, type=dtype, domain=domain)
        attr.data.foreach_set(field, np.ascontiguousarray(values).ravel())
        return attr

    write("position", "FLOAT_VECTOR", "POINT", "vector", xyz)
    write("radius", "FLOAT", "POINT", "value", radius)
    write("resolution", "INT", "CURVE", "value", np.full(len(sizes), 2, dtype="i"))
    pigment = write("WavePigment", "FLOAT", "CURVE", "value", np.concatenate(tones) - np.float32(0.731))
    if material is None:
        material = _scattering(bpy, pigment.name)
    data.materials.append(material)
    if hasattr(data, "tag_positions_changed"):
        data.tag_positions_changed()
    obj = bpy.data.objects.new(name, data)
    target = collection if collection is not None else bpy.context.scene.collection
    target.objects.link(obj)
    data.update_tag()
    return obj
