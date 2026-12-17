"""A static, shaded apartment set for the phone and studio preview cameras.

All geometry is procedural. Work in the apartment's coordinates, X right,
Y away from the lens, Z up, in metres. Convert to SDK axes at the GLB edge.
"""

from hashlib import sha256
from math import pi
from random import Random

import numpy as np
from scipy.ndimage import gaussian_filter

from cycles.atelier import FLOOR, RAY, WALL, WINDOW
from meshfile import glb, unit


def _grid(rows, cols, loop=False):
    start = np.arange((rows - 1) * cols).reshape(-1, cols)
    a = start if loop else start[:, :-1]
    b = np.roll(start, -1, axis=1) if loop else start[:, 1:]
    quads = np.stack((a, b, a + cols, b + cols), axis=-1)
    return quads[:, :, [0, 1, 2, 2, 1, 3]].reshape(-1, 3)


def _points(xyz):
    return 10 * xyz.reshape(-1, 3)[:, [0, 2, 1]] * [1, 1, -1]


def _rgb(linear):
    a = np.clip(linear, 0, 1)
    return np.rint(np.where(a < 0.0031308, 12.92 * a, 1.055 * a ** (1 / 2.4) - 0.055) * 255).astype("u1")


def _lit(x, y, z):
    """The width of the west pier occludes both edges of the opening."""
    plane, lo, hi, sill, head = WINDOW
    dx, dy, dz = RAY
    front = (x - plane) / dx
    back = (x - plane + 0.09) / dx
    return (y > lo + dy * back) & (y < hi + dy * front) & (z > sill + dz * front) & (z < head + dz * back)


def _tube(path, radius, sides=6):
    axis = unit(np.gradient(path, axis=0))
    left = unit(np.cross(axis, [0.1, -1, 0.23]))
    up = np.cross(axis, left)
    angle = np.arange(sides)[:, None] * (2 * pi / sides)
    rim = left[:, None] * np.cos(angle) + up[:, None] * np.sin(angle)
    return path[:, None] + np.broadcast_to(radius, (len(path),))[:, None, None] * rim


class _Set:
    def __init__(self):
        self.parts = []
        self.shadow = []

    def patch(self, name, xyz, color, roughness, loop=False, shadow=False):
        v = xyz.reshape(-1, 3)
        triangles = _grid(*xyz.shape[:2], loop)
        rgb = np.broadcast_to(color, xyz.shape).reshape(-1, 3)
        self.parts.append(
            dict(
                name=name,
                positions=_points(xyz),
                triangles=triangles,
                color="#ffffff",
                colors=_rgb(rgb),
                roughness=roughness,
                doubleSided=True,
            )
        )
        if shadow:
            delta = ((WALL - v[:, 1]) / RAY[1])[:, None]
            self.shadow.append((v + delta * RAY)[:, [0, 2]][triangles])

    def tube(self, name, path, radius, color, roughness=0.6, sides=6, shadow=False):
        self.patch(name, _tube(path, radius, sides), color, roughness, True, shadow)


def _plant(scene):
    # Use the blade layout from cycles/atelier.py. Keep splits when decimating.
    rng = Random(832)
    blades = (
        ((-0.345, 1.21, 0.769), (0.080, -0.046, 0.283), 0.068),
        ((-0.396, 1.28, 0.614), (-0.197, 0.013, 0.291), 0.086),
        ((-0.313, 1.13, 0.640), (0.170, -0.110, 0.137), 0.073),
        ((-0.379, 1.19, 0.871), (-0.116, 0.018, 0.321), 0.078),
        ((-0.431, 1.18, 0.442), (-0.211, -0.089, 0.149), 0.086),
        ((-0.355, 1.06, 0.558), (-0.081, -0.168, 0.186), 0.061),
        ((-0.281, 1.25, 0.455), (0.139, 0.042, 0.138), 0.058),
        ((-0.344, 1.27, 0.808), (0.008, 0.075, 0.338), 0.025),
        ((-0.382, 1.33, 0.738), (-0.176, 0.102, 0.337), 0.097),
        ((-0.322, 1.09, 0.312), (0.151, -0.122, 0.082), 0.066),
    )
    # A clay lip and soil close off the near end of the stalks on a wide shot.
    r, z = np.array(
        [
            (0.123, 0),
            (0.172, 0.315),
            (0.183, 0.32),
            (0.182, 0.347),
            (0.165, 0.348),
            (0.164, 0.315),
            (0.001, 0.315),
        ]
    ).T[:, :, None]
    yaw = np.arange(16) * (2 * pi / 16)
    pot = np.stack(
        np.broadcast_arrays(-0.346 + r * np.cos(yaw), 1.19 + r * np.sin(yaw), z + FLOOR), axis=-1
    )
    clay = np.array([[0.51, 0.21, 0.10]] * 4 + [[0.25, 0.10, 0.05]] + [[0.07, 0.04, 0.02]] * 2)
    scene.patch("Terra", pot, clay[:, None], 0.84, True)
    palette = np.array(
        [[0.074, 0.235, 0.117], [0.045, 0.130, 0.046], [0.077, 0.180, 0.054], [0.204, 0.392, 0.132]]
    )
    for k, (junction, direction, width) in enumerate(blades):
        foot = np.array([-0.346 + rng.uniform(-0.05, 0.05), 1.19 + rng.uniform(-0.05, 0.05), FLOOR + 0.308])
        limb = np.asarray(direction)
        start = np.asarray(junction)
        u = np.linspace(0, 1, 8)[:, None]
        stem = foot + (start - foot) * u
        stem[:, :1] += (start[0] - foot[0]) * (u * u - u) * 0.48
        stem[:, 1:2] += 0.024 * np.sin(pi * u) * np.cos(k)
        scene.tube(f"Stem{k}", stem, 0.009 - 0.00455 * u[:, 0], [0.221, 0.330, 0.102], 0.64, 5, True)

        side = unit(np.cross(limb, [rng.uniform(-0.74, 0.35), -1, rng.uniform(-0.43, 0.45)]))
        out = np.cross(unit(limb), side)
        tears = {(rng.randrange(7, 34), rng.choice((-1, 1))) for _ in range(1 + k % 4)}
        rows = np.unique([*range(0, 39, 2), *(j + d for j, _ in tears for d in (-1, 0, 1))])
        t = rows[:, None] / 38
        arch = np.sin(pi * t)
        p = start + limb * t
        p[:, 2:] += 0.056 * arch - (0.061 + 0.009 * (k % 3)) * t**3
        angle = 0.36 * np.sin(4 * t + k) + 0.29 * t
        axis = side * np.cos(angle) + out * np.sin(angle)
        normal = out * np.cos(angle) - side * np.sin(angle)
        v = np.array([-1, -0.59, -0.055, 0, 0.055, 0.59, 1])
        edge = np.broadcast_to(v, (len(t), len(v))).copy()
        for i, h in tears:
            edge[rows == i] *= np.where(np.sign(v) == h, 0.32, 1)
        extent = width * (0.002 + arch**0.63) * (1 + 0.046 * np.sin(23 * t + k + v))
        fold = -0.26 * abs(edge) + 0.039 * np.sin(57 * t + k) * edge**2
        xyz = p[:, None] + (extent * edge)[..., None] * axis[:, None]
        xyz += (extent * fold)[..., None] * normal[:, None]
        xyz[:, 3] += 0.00145 * normal
        light = _lit(*xyz.transpose(2, 0, 1))
        tint = 0.83 + 0.096 * np.sin(57 * t + k) + 0.085 * np.cos(11 * t - k)
        rgb = (tint * (1 + 0.18 * v))[..., None] * palette[k % 4]
        # Tint the rib and catch the light on the sun-facing half of the blade.
        rgb[:, 3] = [0.138, 0.238, 0.082]
        sheen = (0.25 + arch) * np.maximum(v, 0) ** 1.3
        if k == 3:
            sheen = (0.25 + arch) * np.maximum(-v, 0) ** 1.3
        if k in (5, 7):
            rgb *= 0.55
        elif k in (0, 3):
            rgb += sheen[..., None] * [0.11, 0.103, 0.092]
        rgb *= 1 + light[..., None] * [2.55, 1.36, 0.74]
        scene.patch(f"Blade{k}", xyz, rgb, 0.4, shadow=True)


def _chair(scene):
    def point(x, y, z):
        a = -0.274
        return np.stack(
            np.broadcast_arrays(
                0.253 + x * np.cos(a) - y * np.sin(a), 1.329 + x * np.sin(a) + y * np.cos(a), z
            ),
            axis=-1,
        )

    def top(x):
        return 0.229 + 0.237 * np.maximum(0, 1 - (x / 0.206) ** 2) ** 0.5

    def rail(name, x, z, width):
        p = point(x, 0.174 + 0.115 * z, z)
        scene.tube(name, p, width, [0.939, 0.432, 0.190], 0.38, 9, True)
        scene.parts[-1]["bounce"] = (0.022, 0.010, 0.005)

    # Rounded seat and splayed legs. A wide view can see past the shoulders.
    angle = np.arange(24) * (2 * pi / 24)
    rx, ry = [np.sign(d) * abs(d) ** 0.36 for d in (np.cos(angle), np.sin(angle))]
    edge, height = np.array(
        [(0.01, -0.102), (0.896, -0.102), (1, -0.09), (1, -0.044), (0.939, -0.026), (0.02, -0.023)]
    ).T[:, :, None]
    seat = point(0.228 * rx * edge, 0.216 * ry * edge, height)
    scene.patch("Cushion", seat, [0.36, 0.19, 0.09], 0.7, True, True)
    for i in (-1, 1):
        for j in (-1, 1):
            leg = point(np.array([0.206 * i, 0.187 * i]), np.array([0.199 * j, 0.158 * j]), [FLOOR, -0.074])
            scene.tube(f"Leg{i + 1}{j + 1}", leg, 0.017, [0.82, 0.341, 0.16], 0.41, 7, True)

    phi = np.linspace(0, pi, 25)
    rail(
        "Bow",
        np.r_[-0.206, -0.206 * np.cos(phi), 0.206],
        np.r_[-0.055, 0.229 + 0.237 * np.sin(phi), -0.055],
        0.018,
    )
    for k in range(7):
        x = 0.046 * (k - 3)
        rail(f"Bar{k}", np.array([0.89 * x, x]), np.array([-0.041, top(x)]), 0.0073)
    roll = np.linspace(0, pi, 7)
    dy = np.r_[0.115, 0.033 * np.cos(roll), np.linspace(-0.036, -0.139, 8)][:, None]
    dz = np.r_[-0.123, 0.033 * np.sin(roll), np.linspace(-0.02, -0.422, 8)][:, None]
    h = np.maximum(0, -dz / 0.42)
    u = np.linspace(0, 1, 39)
    a = 31 * u + 0.94 * np.sin(8 * u + h * 0.79)
    x = -0.117 + 0.268 * u + 0.045 * h * h * (u - 0.75)
    y = 0.174 + 0.115 * top(x) + dy + (0.008 + 0.019 * h) * np.cos(a)
    z = top(x) + dz - h * (0.061 * u + 0.011 * np.sin(9 * u) + 0.004 * np.sin(a))
    y += np.minimum(0, z + 0.01)
    z = np.where(z >= -0.01, z, -0.01 + 0.003 * np.sin(a))
    fabric = 0.86 + 0.127 * np.cos(a - 1.7) + 0.025 * np.sin(7 * a)
    scene.patch("Throw", point(x, y, z), fabric[..., None] * [0.98, 0.467, 0.169], 0.94, shadow=True)
    # Broad courtyard bounce in the fabric. Keep the folds lit by the live panels.
    scene.parts[-1]["bounce"] = (0.20, 0.080, 0.034)


def _vine(scene):
    rng = Random(116)
    for k, (n, x, y, base) in enumerate(((10, 0.353, 1.883, 0.93), (7, 0.272, 1.914, 1.174))):
        t = np.linspace(0, 1, n * 4 + 1)
        path = np.stack(
            (x + 0.026 * np.sin(8 * t + n), y - 0.023 * np.sin(4 * t), 1.55 + t * (base - 1.55)), axis=1
        )
        scene.tube(f"Vine{k}", path[::2], 0.0018, [0.051, 0.096, 0.031], 0.84, 4)
        for j in range(n):
            size = rng.uniform(0.051, 0.09) * (1 - 0.39 * j / n)
            axis = unit(np.array([(-1) ** j, rng.uniform(-1.2, 1), rng.uniform(-1.55, -0.18)]))
            out = np.array([0.06, -1, rng.uniform(0.1, 0.74)])
            side = unit(np.cross(axis, out))
            u = np.linspace(0, 1, 5)[:, None]
            v = np.array([-1, 0, 1])[:, None]
            half = 0.36 * (0.002 + np.sin(pi * u**0.62) ** 0.82)
            spine = path[3 + j * 4] + size * (u * axis + [0, 0, 0.23] * np.sin(pi * u))
            heart = v * side - out * 0.26 * abs(v) - axis * 0.61 * abs(v) * (1 - u[:, None]) ** 3
            scene.patch(
                f"Ivy{k}{j}", spine[:, None] + size * half[:, None] * heart, [0.118, 0.204, 0.051], 0.58
            )


def _wall(scene):
    """Integrate the west opening and foliage silhouettes on local plaster."""
    from PIL import Image, ImageDraw

    xmin, xmax, zmin, zmax = -0.89, 1.16, -0.58, 2.24
    w, h = 256, 352
    y, x = np.mgrid[:h, :w]
    z = zmax - (zmax - zmin) * (y + 0.5) / h
    x = xmin + (xmax - xmin) * (x + 0.5) / w
    shadow = Image.new("L", (w * 2, h * 2))
    coverage = ImageDraw.Draw(shadow)
    for part in scene.shadow:
        points = (part - [xmin, zmax]) * [2 * w / (xmax - xmin), -2 * h / (zmax - zmin)]
        for tri in points.tolist():
            coverage.polygon([tuple(p) for p in tri], fill=255)
    occlusion = np.asarray(shadow).reshape(h, 2, w, 2).mean((1, 3)) / 255
    sun = gaussian_filter(_lit(x, WALL, z).astype(float), 2.25)
    sun *= 1 - 0.94 * gaussian_filter(occlusion, 1.53)
    rng = np.random.default_rng(674)
    pigment = 0
    for radius, scale in ((21, 0.0033), (6, 0.0013), (1, 0.0007)):
        patches = gaussian_filter(rng.standard_normal(x.shape), radius)
        pigment += scale * patches / patches.std()
    daylight = 0.055 + 0.033 * z + 0.012 * x + pigment
    glow = daylight[..., None] * [0.981, 1.017, 0.876] + sun[..., None] * [0.267, 0.23, 0.173]
    vertices = np.array([[xmin, WALL, zmin], [xmax, WALL, zmin], [xmin, WALL, zmax], [xmax, WALL, zmax]])
    floor = np.array([[[xmin, WALL, FLOOR], [xmax, WALL, FLOOR]], [[xmin, 0.5, FLOOR], [xmax, 0.5, FLOOR]]])
    scene.patch("Floor", floor, [0.231, 0.124, 0.075], 0.85)
    # The light map already contains all wall radiance. Suppress the panel
    # diffuse term with a rough, zero-reflectance conductor in the GLB.
    scene.parts.append(
        dict(
            name="Plaster",
            positions=_points(vertices),
            triangles=np.array([[0, 1, 2], [2, 1, 3]]),
            uv=np.array([[0, 1], [1, 1], [0, 0], [1, 0]]),
            color="#000000",
            roughness=1,
            metallic=1,
            glow=_rgb(glow),
        )
    )


def build():
    scene = _Set()
    _plant(scene)
    _chair(scene)
    _vine(scene)
    _wall(scene)
    return scene.parts


DECLARATION = """input seatBase: Mesh = meshFile("seat.glb")
const seatOrigin = point3(0m, 0m, 0m)
const seatAnchor = skeleton([joint("seat", seatOrigin)])
const seatHold = jointMotion(5s, [jointKey(0s, "seat"), jointKey(5s, "seat")], loop = false)
const seatGeometry = seatBase.skinned(seatAnchor).withClip("hold", seatHold)
const windowSeat = object3d("windowSeat", seatGeometry, seatOrigin).playing("hold")

"""


def stage(studio):
    anchor = "const lightAim = "
    actors = "presenterEyes, presenterOral"
    if studio.count(anchor) != 1 or studio.count(actors) != 1 or "windowSeat" in studio:
        raise ValueError("Expected an unmodified presenter stage with six models")
    return studio.replace(anchor, DECLARATION + anchor).replace(actors, actors + ", windowSeat")


def install(studio, folder):
    """Write a seventh, static mesh in build.py's unpublished staging directory."""
    program = stage(studio)
    parts = build()
    data = glb(parts)
    with (folder / "seat.glb").open("xb") as out:
        out.write(data)
    return program, dict(
        bytes=len(data), sha256=sha256(data).hexdigest(), triangles=sum(len(p["triangles"]) for p in parts)
    )
