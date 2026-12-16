"""Side-parted, air-dried bob for the portrait rig, in bind space.

The grids use the same packing as write_guides.py. The updo is still available
as hair.hair(head). Only the silhouettes, comb and lengths change here.
"""

import numpy as np
from scipy.interpolate import RectBivariateSpline
from hair import _Mesh, _Parting, _strand_maps, _unit, _ease, _gauss


# Millimetres, Y up, +Z towards viewer. Each side shares a curved part, fans
# radially over the crown, and falls away from the head in offset S bends.
# Mirror symmetry breaks both at the over-directed front and at the nape.
# Each row follows one lock from the part to a point at the cut.
_WIDE = [
    [
        (26, 793, 124),
        (12, 806, 136),
        (-15, 807, 139),
        (-43, 800, 136),
        (-65, 777, 132),
        (-71, 748, 122),
        (-68, 723, 114),
        (-78, 697, 112),
        (-89, 675, 111),
        (-82, 654, 117),
        (-66, 638, 121),
        (-70, 622, 117),
    ],
    [
        (18, 810, 116),
        (1, 826, 130),
        (-24, 824, 131),
        (-53, 814, 131),
        (-75, 786, 117),
        (-80, 752, 109),
        (-73, 725, 98),
        (-81, 704, 100),
        (-96, 679, 100),
        (-91, 657, 96),
        (-84, 636, 88),
        (-84, 616, 86),
    ],
    [
        (12, 825, 99),
        (-10, 840, 110),
        (-41, 839, 110),
        (-68, 821, 105),
        (-85, 795, 98),
        (-93, 766, 90),
        (-83, 737, 84),
        (-87, 708, 80),
        (-104, 679, 75),
        (-99, 650, 72),
        (-84, 627, 63),
        (-81, 618, 60),
    ],
    [
        (10, 832, 72),
        (-19, 850, 78),
        (-49, 846, 76),
        (-75, 828, 70),
        (-90, 798, 64),
        (-94, 769, 61),
        (-91, 735, 56),
        (-102, 707, 59),
        (-108, 680, 58),
        (-91, 654, 53),
        (-78, 635, 51),
        (-72, 624, 48),
    ],
    [
        (5, 834, 40),
        (-22, 852, 42),
        (-50, 849, 37),
        (-75, 826, 33),
        (-87, 796, 32),
        (-89, 767, 36),
        (-94, 738, 32),
        (-98, 708, 27),
        (-92, 677, 27),
        (-83, 651, 29),
        (-70, 633, 28),
        (-68, 625, 26),
    ],
    [
        (1, 830, 16),
        (-22, 847, 13),
        (-49, 837, 4),
        (-67, 816, -6),
        (-76, 792, -9),
        (-81, 763, -6),
        (-81, 733, -4),
        (-82, 702, -3),
        (-84, 678, -3),
        (-78, 655, -5),
        (-67, 639, -6),
        (-63, 632, -8),
    ],
    [
        (-1, 824, 0),
        (-20, 833, -10),
        (-37, 821, -26),
        (-45, 800, -37),
        (-49, 773, -40),
        (-53, 748, -38),
        (-57, 723, -35),
        (-53, 701, -32),
        (-53, 679, -30),
        (-53, 660, -28),
        (-48, 648, -28),
        (-41, 639, -29),
    ],
    [
        (0, 818, -12),
        (0, 827, -26),
        (2, 810, -46),
        (1, 789, -56),
        (0, 764, -62),
        (-1, 737, -61),
        (-1, 714, -57),
        (1, 695, -51),
        (1, 675, -48),
        (1, 659, -44),
        (1, 649, -41),
        (1, 645, -40),
    ],
]
_TUCK = [
    [
        (28, 793, 124),
        (40, 800, 123),
        (55, 792, 117),
        (65, 777, 106),
        (72, 762, 91),
        (73, 751, 69),
        (73, 741, 42),
        (72, 723, 25),
        (70, 698, 23),
        (61, 674, 29),
        (60, 654, 40),
        (68, 645, 40),
    ],
    [
        (20, 809, 116),
        (39, 815, 120),
        (57, 807, 114),
        (71, 793, 97),
        (79, 770, 81),
        (82, 752, 59),
        (80, 737, 39),
        (78, 719, 18),
        (78, 696, 16),
        (70, 670, 20),
        (65, 647, 35),
        (74, 634, 41),
    ],
    [
        (13, 825, 99),
        (39, 831, 105),
        (62, 821, 97),
        (78, 800, 82),
        (87, 776, 64),
        (90, 757, 45),
        (87, 730, 27),
        (90, 710, 9),
        (93, 688, 9),
        (86, 663, 23),
        (76, 642, 28),
        (77, 631, 31),
    ],
    [
        (11, 832, 72),
        (37, 841, 80),
        (64, 826, 73),
        (80, 805, 60),
        (89, 778, 46),
        (93, 753, 32),
        (92, 726, 10),
        (95, 699, -3),
        (96, 678, -1),
        (90, 656, 14),
        (81, 635, 16),
        (73, 624, 16),
    ],
    [
        (6, 834, 40),
        (33, 844, 44),
        (59, 834, 37),
        (75, 815, 27),
        (84, 786, 18),
        (87, 756, 6),
        (87, 726, -10),
        (85, 699, -14),
        (87, 675, -10),
        (84, 652, -3),
        (76, 635, -5),
        (65, 630, 0),
    ],
    [
        (2, 830, 16),
        (28, 842, 10),
        (50, 832, -3),
        (67, 810, -15),
        (75, 784, -23),
        (78, 755, -27),
        (74, 727, -25),
        (70, 702, -20),
        (71, 680, -21),
        (69, 659, -22),
        (65, 641, -19),
        (58, 637, -16),
    ],
    [
        (1, 824, 0),
        (18, 832, -14),
        (35, 818, -29),
        (46, 798, -40),
        (49, 773, -45),
        (48, 747, -48),
        (44, 722, -44),
        (45, 699, -41),
        (48, 678, -40),
        (47, 658, -37),
        (42, 645, -35),
        (34, 641, -34),
    ],
    _WIDE[-1],
]


class _Fall:
    def __init__(self, side, origin):
        self.side = side
        guides = np.array(_WIDE if side < 0 else _TUCK, float)
        guides += origin - np.array([0.0, 835.46, 46.83])
        self.surface = [
            RectBivariateSpline(
                [0, 0.113, 0.239, 0.372, 0.518, 0.663, 0.811, 1],
                np.linspace(0, 1, guides.shape[1]),
                xyz,
                s=0,
            )
            for xyz in guides.transpose(2, 0, 1)
        ]

    def sample(self, s, t):
        s, t = np.broadcast_arrays(s, t)

        def coord(ds, dt):
            return np.stack([c.ev(s, t, dx=ds, dy=dt) for c in self.surface], axis=-1)

        p = coord(0, 0)
        n = self.side * _unit(np.cross(coord(0, 1), coord(1, 0)))
        # Follow the broad side silhouette below the skull. The rail at the
        # tucked ear turns more sharply than the neighbouring crown guides.
        lateral = _unit((p - np.array([0.0, 0.0, 54.0])) * np.array([1.0, 0.0, 1.0]))
        n = _unit(n + (lateral - n) * _ease((t - 0.25) / 0.20)[..., None])
        # All outer sections share an interior first row. Depth is tapered
        # along the first centimetre of their rise, never over the cheeks.
        radial = _unit(p - np.array([0.0, 746.0, 50.0]))
        p -= (
            radial * ((2.0 + 1.2 * s + 0.67 * _ease((s - 0.91) / 0.08)) * (1 - _ease(t / 0.067)))[..., None]
        )
        return p, n


def _grid(mesh, xyz, n, u, t):
    mesh.sheet(xyz * 0.01, n, u, t)
    return xyz, n


def _roots(mesh, head):
    """Keep the fitted hairline, retire its updo volume under the free ends."""
    scalp = _Parting(head)
    v = np.r_[0, 0.013, 0.027, 0.045, 0.069, 0.098, 0.136, np.linspace(0.174, 1, 23)]
    spans = [
        np.r_[0, 0.006, 0.014, 0.027, 0.044, 0.065, 0.09, 0.119, np.linspace(0.15, 0.92, 20)],
        np.linspace(0.92, 1.89, 25),
        np.linspace(1.89, np.pi, 17),
    ]
    patches = []
    for side in [-1, 1]:
        for d in spans:
            p, n = scalp.sample(side * d[:, None], v, coverage=0.47)
            u = (d - d[0]) / (d[-1] - d[0])
            if d[0] == 0:
                u = u**0.77
            patches.append(_grid(mesh, p * 100, n, 0.004 + 0.992 * u[:, None], 0.003 + 0.994 * v))
    return patches


def _curtain(mesh, fall, rear):
    """Opaque core. The staggered tips finish inside the separated outer locks."""
    u = np.linspace(0, 1, 17)[:, None]
    t = np.linspace(0, 1, 21)
    s = (0.41 + 0.59 * u) if rear else (0.026 + 0.423 * u)
    if rear:
        s = s * (1 - 0.010 * np.sin(9 * t + fall.side) * np.sin(np.pi * u))
    end = 0.915 + 0.020 * np.sin(38 * s) + 0.019 * np.sin(77 * s + fall.side)
    p, n = fall.sample(s, t * end)
    # Sink the side panels under the individual locks. Rear edges share the
    # same control path so that the nape remains covered when the head turns.
    inset = (3.1 + 0.96 * np.sin(44 * s + 4 * t)) * _ease(t / 0.15) * (1 - _ease((s - 0.84) / 0.16))
    return _grid(mesh, p - n * inset[..., None], n, 0.01 + 0.98 * u, 0.006 + 0.988 * t)


def _lock(mesh, fall, s, half, rows, steps, rng, *, lift=4.0, end=1.0, front=0.0):
    """A tapered, rolled grouping of parallel locks with staggered ends."""
    u, t = np.linspace(-1, 1, rows)[:, None], np.linspace(0, 1, steps)
    phase, swirl = rng.uniform(0, 2 * np.pi, 2)
    free = _ease(t / 0.23)
    finish = _ease((t - 0.72) / 0.28)
    width = (0.54 + 0.46 * free) * (1 - 0.82 * finish)
    s0 = s + half * free * (0.29 * np.sin(9 * t + phase) + 0.18 * np.sin(19 * t + swirl))
    s0 = np.clip(s0, 0.001 + half * width, 0.999 - half * width)
    across = s0 + half * u * width
    along = t * end
    p, n = fall.sample(across, along)
    wave = np.sin(13 * t + swirl + 1.8 * u)
    shape = 1 - 0.85 * u * u
    bulge = (lift + 1.1 * np.sin(11 * t + phase)) * shape + 1.35 * wave
    # Keep roots planted. Break each end away from its neighbours with
    # a different turn under the jaw. The lifted front follows the cheek.
    reach = (1.2 + bulge) * _ease(t / 0.14) - 1.6
    reach += finish * (3 * np.cos(phase) + 1.5 * u)
    p += n * reach[..., None]
    p[..., 0] += fall.side * (1.6 * np.sin(10 * t + phase) * free + 7.5 * np.sin(swirl) * finish)
    p[..., 2] += 5 * np.cos(swirl) * finish
    if front:
        p += front * np.stack(
            [
                7 * _gauss((t - 0.52) / 0.135) - 4 * finish,
                -4 * _gauss((t - 0.24) / 0.12),
                3 * free + 7 * _gauss((t - 0.53) / 0.19),
            ],
            axis=-1,
        )
    texture_width = min(0.47, half * 3.25)
    a = rng.uniform(0.012, 0.987 - 2 * texture_width)
    # Narrow the curls along a rotation-minimizing centre frame. A projected
    # cross-section otherwise doubles back as the tips turn under the jaw.
    center = 0.5 * (p[(rows - 1) // 2] + p[rows // 2])
    direct = _unit(np.gradient(center, axis=0))
    towards = n[rows // 2]
    axis = fall.side * _unit(np.cross(towards, direct))
    # Keep the frame continuous through a tight inward bend at the tip.
    for i in range(1, len(axis)):
        prev = axis[i - 1]
        carry = _unit(prev - np.dot(prev, direct[i]) * direct[i])
        w = 0.85 if np.dot(axis[i], carry) < 0.24 else 0.39
        axis[i] = _unit((1 - w) * axis[i] + w * carry)
    up = fall.side * _unit(np.cross(direct, axis))
    spread = np.linalg.norm(p[-1] - p[0], axis=-1) * 0.5
    spread = np.maximum(0.37, spread)
    tip = center + axis * (u * spread)[..., None] - up * (0.46 * u * u * spread)[..., None]
    flatten = _ease((t - 0.58) / 0.16)
    if fall.side > 0 and s < 0.315:
        flatten = _ease((t - 0.235) / 0.113)
    p += (tip - p) * flatten[:, None]
    return _grid(mesh, p, n, a + texture_width * (u + 1), 0.009 + 0.981 * t)


def _curl(mesh, side):
    """A loose lock at each temple. The side with less volume exposes the ear."""
    from scipy.interpolate import CubicSpline

    path = np.array(
        [
            (23, 796, 122.9),
            (5, 805, 136),
            (-22, 800, 138),
            (-48, 783, 134),
            (-58, 758, 130),
            (-57.9, 727, 137),
            (-67, 701, 128),
            (-71, 675, 127),
            (-61, 650, 129),
            (-64, 638, 124),
        ]
        if side < 0
        else [
            (39, 786.8, 118.8),
            (49, 786, 118),
            (62, 777, 111),
            (70, 756, 100),
            (68, 736, 94),
            (66.7, 718, 94),
            (70, 699, 86),
            (68, 689, 84),
            (64, 680, 82),
            (65, 671, 78),
        ]
    )
    u, t = np.linspace(-1, 1, 5)[:, None], np.linspace(0, 1, 27)
    center = CubicSpline(np.linspace(0, 1, len(path)), path)(t)
    forward = _unit(np.gradient(center, axis=0))
    toward = np.array([side * 0.49, 0.17, 1.0])
    axis = _unit(np.cross(forward, toward))
    out = _unit(np.cross(axis, forward))
    twist = np.sin(10 * t - 0.7) * 0.84
    right = np.cos(twist[:, None]) * axis + np.sin(twist[:, None]) * out
    n = _unit(np.cross(right, forward))
    w = (
        (1.42 if side < 0 else 1.03)
        * (0.48 + 0.52 * _ease(t / 0.18))
        * (1 - 0.93 * _ease((t - 0.64) / 0.36))
    )
    p = center + right * (u * w)[..., None] + n * (0.53 * (1 - u * u) * w)[..., None]
    return _grid(mesh, p, np.broadcast_to(n, p.shape), 0.56 + 0.043 * u, 0.02 + 0.97 * t)


def _wisps(mesh, caps, locks, fringes, rng):
    """Root fuzz, escaping wisps, separated tips and fine strands on the comb."""
    ink = np.array([51, 32, 24])
    # Retain the exact authored ribbon sizes. Retry nearly edge-on paths.
    for count, steps in [
        (272, 7),
        (73, 8),
        (52, 11),
        (74, 14),
        (137, 16),
        (39, 17),
        (20, 27),
        (18, 29),
        (11, 31),
    ]:
        goal = len(mesh.p) + count
        for _ in range(count * 4):
            if len(mesh.p) >= goal:
                break
            short = steps <= 8
            fringe = steps > 17
            pool = caps if short else (fringes if fringe else locks)
            p, n = pool[rng.integers(len(pool))]
            t = np.linspace(0, 1, steps)
            if short:
                start, end = 0.0, rng.uniform(0.082, 0.259)
            elif fringe:
                start, end = 0.0, 1.0
            elif steps <= 14:
                start, end = rng.uniform(0.35, 0.71), 1.0
            else:
                start, end = rng.uniform(0.0, 0.3), rng.uniform(0.84, 1.0)
            phase = rng.uniform(0, 2 * np.pi)
            lane = rng.uniform(0.07, 0.93) + (0.071 * np.sin(9 * t + phase) + 0.032 * np.sin(17 * t)) * t
            f = np.clip(lane, 0, 0.999) * (len(p) - 1)
            i = f.astype(int)
            w = (f - i)[:, None]
            tau = (start + t * (end - start)) * (p.shape[1] - 1)
            j = np.minimum(tau.astype(int), p.shape[1] - 2)
            v = (tau - j)[:, None]

            def on(grid):
                a = grid[i, j] * (1 - w) + grid[i + 1, j] * w
                b = grid[i, j + 1] * (1 - w) + grid[i + 1, j + 1] * w
                return a * (1 - v) + b * v

            x, facing = on(p), _unit(on(n))
            height = rng.uniform(0.45, 2.3) if short else rng.uniform(1.4, 5.4)
            lift = (-0.67 + height * _ease(t / 0.33)) * (1 - 0.6 * t) + 0.35 * np.sin(t * 9 + phase) * t
            drift = _unit(np.cross(np.gradient(x, axis=0), facing))
            drift *= (height * 0.74 * t * np.sin(7 * t + phase))[:, None]
            x += lift[:, None] * facing + drift
            if not short:
                x += _ease((t - 0.68) / 0.32)[:, None] * _unit(x[-1] - x[-2]) * rng.uniform(-1.5, 9.0)
            tint = ink * rng.uniform(0.61, 1.46)
            facing = _unit(facing + [0.0, 0.0, 0.49])
            width = (0.16 if short else 0.28) * rng.uniform(0.65, 1.28) * (1 - 0.88 * t**1.91)
            mesh.filament(x * 0.01, facing, width * 0.01, tint)
        if len(mesh.p) != goal:
            raise ValueError("Hair curl needs a less acute bend")


def hair(head):
    """Produce the same two primitive slots as Mira, with a loose wavy silhouette."""
    rng = np.random.default_rng(682041)
    sections, fibres = _Mesh(), _Mesh()
    sides = [_Fall(sign, np.asarray(head[882]) * 100) for sign in (-1, 1)]
    caps = _roots(sections, head)
    locks = []
    for fall in sides:
        for j in range(19):
            s = (j + 0.56 + rng.uniform(-0.12, 0.12)) / 19
            h = rng.uniform(0.027, 0.042)
            locks.append(
                _lock(
                    sections, fall, s, h, 5, 18, rng, lift=rng.uniform(2, 5), end=rng.uniform(0.924, 0.998)
                )
            )
    fringe = [_curl(sections, sign) for sign in (-1, 1)]
    for fall in sides:
        for back in (False, True):
            _curtain(sections, fall, back)
    for i, s in enumerate([0.077, 0.196, 0.312, 0.45, 0.649, 0.111, 0.247, 0.348, 0.564]):
        locks.append(
            _lock(
                sections,
                sides[int(i >= 5)],
                s,
                0.042,
                7,
                27,
                rng,
                lift=rng.uniform(5, 9),
                end=rng.uniform(0.936, 1.0),
            )
        )
    fringe.append(_lock(sections, sides[0], 0.041, 0.036, 8, 31, rng, lift=4.0, end=0.973, front=1.0))
    for i, fall in enumerate(sides):
        fringe.append(
            _lock(
                sections,
                fall,
                0.082 + 0.05 * i,
                0.03,
                7,
                29,
                rng,
                lift=6.5,
                end=0.991,
                front=0.44 if i == 0 else 0.0,
            )
        )
    _wisps(fibres, caps, locks + fringe, fringe, rng)
    albedo, normal = _strand_maps(seed=3877)
    body = sections.finish("HairSections", 0.665, albedo)
    body.update(normalMap=normal, normalScale=0.315)
    return [body, fibres.finish("HairWisps", 0.71)]
