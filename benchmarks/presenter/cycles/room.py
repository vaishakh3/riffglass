"""A breakfast nook by a west-facing window. Blender metres. Camera sees positive Y."""

from math import pi, sin, cos
from random import Random
from mathutils import Vector

TAU = 2 * pi


def _fabric(mat, color, kind):
    """Surface detail in local metres. Streaks follow the individual grain direction."""
    if not kind:
        return
    t = mat.node_tree
    b = t.nodes.get("Principled BSDF")

    def node(k):
        return t.nodes.new("ShaderNode" + k)

    link = t.links.new
    vec = node("TexCoord").outputs["Object"]
    rates = {
        "ash": (2.1, 53.0, 78.0),
        "oak": (64.0, 61.0, 2.7),
        "linen": (77.0, 61.0, 5.0),
        "clay": (18.0, 18.0, 56.0),
        "plaster": (3.4, 3.4, 3.4),
        "paper": (6.0, 7.0, 82.0),
    }
    if kind in rates:
        scale = node("VectorMath")
        scale.operation = "MULTIPLY"
        scale.inputs[1].default_value = rates[kind]
        link(vec, scale.inputs[0])
        noise = node("TexNoise")
        noise.inputs["Scale"].default_value = 1.0
        noise.inputs["Detail"].default_value = 3.0
        noise.inputs["Roughness"].default_value = 0.65
        link(scale.outputs[0], noise.inputs["Vector"])
        span = {"ash": 0.62, "oak": 0.57, "clay": 0.23, "plaster": 0.18}.get(kind, 0.26)
        mix = node("MixRGB")
        mix.inputs[1].default_value = (*(c * (1 - span) for c in color), 1.0)
        mix.inputs[2].default_value = (*(c * (1 + span) for c in color), 1.0)
        link(noise.outputs["Fac"], mix.inputs[0])
        link(mix.outputs[0], b.inputs["Base Color"])
        grit = node("TexNoise")
        grit.inputs["Scale"].default_value = 183.0 if kind == "plaster" else 332.0
        grit.inputs["Detail"].default_value = 2.0
        link(vec, grit.inputs[0])
        bump = node("Bump")
        bump.inputs["Strength"].default_value = 0.22
        bump.inputs["Distance"].default_value = 0.00042 if kind == "plaster" else 0.00016
        link(grit.outputs["Fac"], bump.inputs["Height"])
        link(bump.outputs[0], b.inputs["Normal"])
    if kind in ("linen", "leaf"):
        trans = node("BsdfTranslucent")
        trans.inputs[0].default_value = (*color, 1.0)
        mix = node("MixShader")
        mix.inputs[0].default_value = 0.56 if kind == "linen" else 0.246
        link(b.outputs[0], mix.inputs[1])
        link(trans.outputs[0], mix.inputs[2])
        link(mix.outputs[0], t.nodes.get("Material Output").inputs["Surface"])
    if kind == "clay":
        b.inputs["Coat Weight"].default_value = 0.29
        b.inputs["Coat Roughness"].default_value = 0.23


def _grid(rows, cols, loop=True):
    for r in range(rows - 1):
        for i in range(cols - int(not loop)):
            a = r * cols + i
            b = r * cols + (i + 1) % cols
            yield (a, b, b + cols, a + cols)


def _lathe(profile, origin, segments=44, wobble=0.0):
    ox, oy, oz = origin
    pts = []
    for r, h in profile:
        for j in range(segments):
            t = j * TAU / segments
            a = r * (1 + wobble * (sin(4 * t) + 0.6 * cos(7 * t)))
            pts.append((ox + a * cos(t), oy + a * sin(t), oz + h + wobble * 0.046 * cos(3 * t)))
    return pts, list(_grid(len(profile), segments))


def _tube(path, radii, n=7):
    pts = []
    for i, p in enumerate(path):
        axis = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        ref = Vector((0.1, -1, 0.23))
        x = axis.cross(ref).normalized()
        y = axis.cross(x)
        for j in range(n):
            a = TAU * j / n
            pts.append(tuple(p + radii[i] * (x * cos(a) + y * sin(a))))
    return pts, list(_grid(len(path), n))


def _stems(origin):
    rng = Random(94)
    batches = {}

    def batch(tag, vertices, faces):
        buf, polys = batches.setdefault(tag, ([], []))
        start = len(buf)
        buf.extend(vertices)
        polys.extend(tuple(start + i for i in f) for f in faces)

    for k, (dx, dy, dz) in enumerate(
        [
            (-0.080, 0.019, 0.452),
            (0.112, -0.040, 0.367),
            (0.067, 0.043, 0.486),
            (-0.046, -0.089, 0.315),
            (0.160, 0.092, 0.364),
            (-0.100, 0.058, 0.229),
        ]
    ):
        base = Vector(origin)

        def branch(u):
            return base + Vector(
                (dx * u**1.59 + 0.014 * sin(7 * u + k), dy * u + 0.012 * sin(5 * u + 2 * k), dz * u)
            )

        ts = [i / 16 for i in range(17)]
        batch("twig", *_tube([branch(t) for t in ts], [0.0022 - 0.00158 * t for t in ts]))
        for j in range(9):
            start = branch(0.14 + 0.103 * j)
            angle = j * 2.422 + k * 2.3
            direct = Vector((cos(angle), sin(angle), rng.uniform(0.02, 1.0))).normalized()
            mid = start + direct * 0.013
            batch("twig", *_tube([start, mid], [0.00078, 0.00047], 5))
            length = rng.uniform(0.047, 0.086)
            width = rng.uniform(0.012, 0.022)
            cross = direct.cross(Vector((0.0, -1.0, 0.63))).normalized()
            face = direct.cross(cross)
            twist = rng.uniform(-1, 1)
            vertices = []
            for i in range(10):
                u = i / 9
                arch = sin(pi * u)
                p = mid + direct * (length * u) + Vector((0, 0, 0.012 * arch - 0.006 * u * u))
                a = 0.58 * sin(2 * u) + twist
                h = cross * cos(a) + face * sin(a)
                normal = direct.cross(h)
                for v in (-1.0, -0.14, 0.0, 0.14, 1.0):
                    w = width * (0.001 + arch**0.79)
                    vertices.append(tuple(p + w * (v * h + (0.25 * (1 - abs(v)) - 0.06 * v * v) * normal)))
            batch("leaf" + str(rng.randrange(4)), vertices, list(_grid(10, 5, False)))
    return batches


def room(scene, lamp, shader, box):
    """Install geometry and the window and practical lights. Leave camera, world and key unchanged."""
    import bpy

    made = []
    mats = {}

    def cub(name, center, half, color, kind="", radius=0.0, yaw=0.0, emit=0.0):
        obj = box(name, center, half, color, radius=radius, emission=emit)
        obj.rotation_euler[2] = yaw
        _fabric(obj.data.materials[0], color, kind)
        made.append(obj)
        return obj

    def surface(name, geometry, color, kind="", rough=0.69, glow=0.0):
        verts, faces = geometry
        key = (tuple(color), kind, rough, glow)
        if key not in mats:
            mat, _, bs = shader(name)
            bs.inputs["Base Color"].default_value = (*color, 1.0)
            bs.inputs["Roughness"].default_value = rough
            if glow:
                bs.inputs["Emission Color"].default_value = (*color, 1.0)
                bs.inputs["Emission Strength"].default_value = glow
            _fabric(mat, color, kind)
            mats[key] = mat
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(verts, [], faces)
        mesh.update()
        mesh.shade_smooth()
        obj = bpy.data.objects.new(name, mesh)
        scene.collection.objects.link(obj)
        mesh.materials.append(mats[key])
        made.append(obj)

    def source(*args):
        obj = lamp(*args)
        made.append(obj)
        return obj

    # The real window reveal is left of the seated subject. Its horizontal
    # rails cast oblique bands of late afternoon daylight across the wall.
    clay = (0.388, 0.343, 0.287)
    sage = (0.217, 0.241, 0.195)
    white = (0.695, 0.641, 0.55)
    ash = (0.266, 0.129, 0.063)
    cub("Mineral wash", (0.821, 3.23, 0.82), (1.355, 0.042, 1.38), clay, "plaster")
    cub("Kitchen return", (0.887, 2.907, 0.82), (0.425, 0.284, 1.38), sage, "plaster", 0.012)
    cub("Near pier", (-0.493, 0.662, 0.82), (0.064, 0.481, 1.38), clay, "plaster")
    cub("Window pier", (-0.493, 2.872, 0.82), (0.064, 0.315, 1.38), clay, "plaster", 0.006)
    cub("Apron", (-0.493, 1.687, -0.016), (0.064, 0.887, 0.335), white)
    cub("Deep sill", (-0.455, 1.685, 0.311), (0.088, 0.925, 0.018), white, "ash", 0.005)
    cub("Sky beyond", (-4.90, 23.90, 0.69), (0.021, 9.28, 8.63), (0.406, 0.589, 0.818), emit=3.61)
    # Distant courtyard return set back beyond the glass. Seen only obliquely.
    cub("Courtyard", (-2.97, 16.6, -0.972), (0.09, 6.4, 2.33), (0.526, 0.485, 0.418), emit=1.28)
    for y in (12.72, 14.30, 15.88, 17.46, 19.04):
        cub("Courtyard reflection", (-2.86, y, 0.341), (0.04, 0.59, 0.74), (0.196, 0.329, 0.384), emit=1.27)
        cub("Courtyard mullion", (-2.802, y, 0.341), (0.024, 0.032, 0.768), white, emit=1.35)
        cub("Outer lintel", (-2.796, y, 1.13), (0.082, 0.66, 0.057), white, emit=1.84)
    for y in (1.162, 1.758, 2.486):
        cub("Painted sash", (-0.525, y, 1.18), (0.042, 0.024, 0.893), white, "oak", 0.003)
    for z in (0.385, 1.147, 1.687):
        cub("Window rail", (-0.526, 1.756, z), (0.041, 0.76, 0.021), white, "ash", 0.0025)
    cub("Inside stop", (-0.414, 2.553, 1.216), (0.022, 0.019, 0.886), white, "oak", 0.002)
    # Woven linen. Each front fold is slightly heavier at the hem.
    curtain = []
    for j in range(21):
        h = j / 20.0
        for i in range(137):
            u = i / 136.0
            angle = TAU * (5.38 * u + 0.087 * sin(8 * u) + 0.036 * h * sin(14 * u))
            curtain.append(
                (
                    -0.305 + (0.037 + 0.017 * (1 - h)) * cos(angle) + 0.006 * cos(2 * angle + 0.42),
                    1.71 + 0.73 * u - 0.063 * (1 - h) * sin(2.43 * u + 0.23) + 0.009 * sin(angle),
                    0.346 + 1.695 * h + 0.0051 * cos(angle + 0.29),
                )
            )
    surface("Oat linen", (curtain, list(_grid(21, 137, False))), (0.674, 0.607, 0.489), "linen")
    source(
        "Cool opening",
        (-0.258, 1.350, 1.149),
        (0.168, 3.125, 0.716),
        (0.668, 1.041),
        15.3,
        (0.731, 0.861, 1.0),
    )
    source(
        "Sun through casement",
        (-1.14, 0.769, 1.68),
        (0.014, 3.15, 0.651),
        (0.143, 0.131),
        63.0,
        (1.0, 0.798, 0.588),
    )
    source(
        "Warm reflection",
        (0.75, 1.069, 0.85),
        (0.168, 3.01, 0.57),
        (0.647, 0.634),
        1.39,
        (1.0, 0.733, 0.523),
    )

    # A hanging pleated paper shade in the nook behind the table.
    centre = (0.359, 2.854, 1.090)
    paper = [(0.032, 0.0)]
    for i in range(61):
        u = i / 60
        paper.append(
            (0.044 + 0.065 * sin(pi * u) ** 0.66 + (0.0014 if i % 2 else -0.0014), 0.005 + u * 0.177)
        )
    paper.append((0.025, 0.184))
    surface("Pleated rice paper", _lathe(paper, centre, 64), (0.752, 0.382, 0.141), "paper", 0.72, 1.25)
    surface(
        "Brass ferrule",
        _lathe([(0.021, 0.183), (0.021, 0.19), (0.009, 0.196), (0.009, 0.213)], centre),
        (0.16, 0.082, 0.042),
        rough=0.34,
    )
    surface("Braided cord", _lathe([(0.003, 0.207), (0.003, 0.932)], centre, 10), (0.055, 0.036, 0.02))
    source(
        "Pendant spill",
        (0.359, 3.011, 1.162),
        (0.328, 3.188, 0.744),
        (0.173, 0.183),
        1.02,
        (1.0, 0.535, 0.231),
    )

    # A console with a slightly worn lip and a small inlaid groove.
    cub("Console", (0.165, 1.621, 0.304), (0.531, 0.235, 0.016), ash, "ash", 0.004)
    cub("Lower edge", (0.165, 1.61, 0.282), (0.522, 0.219, 0.006), (0.117, 0.058, 0.034), "ash", 0.002)
    cub("Under apron", (0.165, 1.649, 0.166), (0.508, 0.236, 0.112), (0.186, 0.087, 0.041), "ash", 0.003)
    cub("Oak floor", (0.871, 1.197, -0.403), (1.31, 2.11, 0.024), (0.187, 0.102, 0.059), "ash")
    cub("Baseboard", (0.032, 3.171, -0.339), (0.502, 0.017, 0.041), white, "ash", 0.002)
    for x in (-0.298, 0.628):
        for y in (1.491, 1.780):
            cub("Foot", (x, y, -0.162), (0.024, 0.024, 0.217), ash, "oak", 0.004)
    for x in (-0.088, 0.418):
        cub("Inset drawer", (x, 1.402, 0.163), (0.251, 0.013, 0.106), ash, "ash", 0.004)
        cub("Patinated brass", (x, 1.383, 0.203), (0.056, 0.01, 0.005), (0.128, 0.081, 0.038), "", 0.002)
    for x, y, z, a, b, th, yaw, dye in [
        (-0.242, 1.535, 0.320, 0.111, 0.081, 0.029, 0.124, (0.103, 0.202, 0.204)),
        (-0.251, 1.551, 0.349, 0.103, 0.074, 0.020, -0.071, (0.389, 0.237, 0.131)),
    ]:
        for dz, h in [(0.0, 0.0014), (th - 0.0028, 0.0014)]:
            cub("Bound linen", (x, y, z + dz + h), (a, b, h), dye, "linen", 0.0008, yaw)
        cub(
            "Worn paper",
            (x, y, z + th / 2),
            (a - 0.003, b - 0.003, th / 2 - 0.0027),
            (0.528, 0.446, 0.338),
            "paper",
            0.001,
            yaw,
        )
        cub(
            "Book cloth",
            (x + sin(yaw) * (b - 0.002), y - cos(yaw) * (b - 0.002), z + th / 2),
            (a, 0.002, th / 2),
            dye,
            "",
            0.0015,
            yaw,
        )
    cup = (-0.246, 1.552, 0.369)
    ceramic = (0.443, 0.191, 0.091)
    profile = [
        (0.027, 0),
        (0.032, 0.003),
        (0.032, 0.006),
        (0.038, 0.009),
        (0.042, 0.024),
        (0.042, 0.063),
        (0.044, 0.081),
        (0.044, 0.084),
        (0.042, 0.086),
        (0.040, 0.083),
        (0.039, 0.064),
        (0.036, 0.016),
    ]
    surface("Thrown mug", _lathe(profile, cup, wobble=0.007), ceramic, "clay", 0.38)
    surface(
        "Tea",
        _lathe([(0.040, 0.067), (0.0388, 0.066), (0.00001, 0.066)], cup),
        (0.042, 0.013, 0.004),
        rough=0.147,
    )
    arc = [
        Vector(
            (
                cup[0] + 0.039 + 0.029 * sin(pi * j / 18),
                cup[1] - 0.003,
                cup[2] + 0.044 + 0.027 * cos(pi * j / 18),
            )
        )
        for j in range(19)
    ]
    surface("Mug handle", _tube(arc, [0.0053] * len(arc), 10), ceramic, "clay", 0.38)
    pot = (0.259, 1.662, 0.32)
    profile = [
        (0.041, 0),
        (0.045, 0.002),
        (0.046, 0.006),
        (0.054, 0.012),
        (0.069, 0.042),
        (0.074, 0.067),
        (0.074, 0.082),
        (0.070, 0.108),
        (0.061, 0.124),
        (0.033, 0.141),
        (0.029, 0.152),
        (0.029, 0.176),
        (0.032, 0.183),
        (0.031, 0.186),
        (0.027, 0.186),
        (0.026, 0.164),
        (0.025, 0.156),
    ]
    surface("Olive bottle", _lathe(profile, pot, wobble=0.005), (0.252, 0.293, 0.238), "clay", 0.49)
    palette = [(0.056, 0.098, 0.038), (0.086, 0.133, 0.043), (0.119, 0.157, 0.052), (0.167, 0.199, 0.081)]
    for name, geometry in _stems((pot[0], pot[1], pot[2] + 0.165)).items():
        if name == "twig":
            surface(name, geometry, (0.102, 0.059, 0.02))
        else:
            surface(name, geometry, palette[int(name[-1])], "leaf", 0.48)
    return made
