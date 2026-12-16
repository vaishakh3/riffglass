"""A late afternoon in the window seat. Blender metres, +Y toward the wall."""

from math import cos, pi, sin, radians
from random import Random


# The two luminous rectangles lie within one off-camera opening. Their
# local -Z axes point into the room. The eye solver recognises "Bounce".
LIGHTS = (
    ("West sky", (-0.805, -0.614, 1.083), (0, -0.614, 1.083), (1.050, 1.286), 34.85, (0.935, 0.968, 1.0)),
    ("Sunlit reveal", (-0.805, 0.277, 1.017), (0, 0.277, 1.017), (0.425, 1.15), 5.2, (1.0, 0.777, 0.487)),
    ("Bounce", (0.238, -0.805, 0.646), (0, -0.093, 0.708), (1.14, 0.942), 2.86, (1.0, 0.878, 0.753)),
)
# Brighter sky above a darker view of the courtyard. The narrow rear
# pane grazes the hair. All three rectangles lie in the same opening.
WINDOW_LIGHTS = (
    ("Upper sky", (-0.805, -0.666, 1.216), (0, -0.666, 1.216), (0.928, 0.94), 32.0, (0.722, 0.874, 1.0)),
    ("Courtyard", (-0.805, -0.666, 0.492), (0, -0.666, 0.492), (0.928, 0.422), 4.3, (1.0, 0.924, 0.816)),
    ("Far pane", (-0.805, 0.309, 1.184), (0, 0.309, 1.184), (0.342, 0.946), 9.4, (0.875, 0.934, 1.0)),
    ("Bounce", (0.528, -1.205, 0.921), (0, -0.093, 0.708), (1.056, 1.446), 8.4, (0.920, 0.960, 1.0)),
)
# A small diffusing pane near the camera end of the window reflects
# closer to the centre of the cornea through a change of gaze.
FROSTED = (-1.61, -1.25, 0.94, 1.248)
CLOUD = (-0.805, -1.43, 1.094), (0, -1.43, 1.094), (0.277, 0.225), 10.0, (0.906, 0.961, 1.0)
# One white reflector to camera right and a small horizontal soft light
# just above the lens. Light the set with the same two panels the eye sees.
# Aim the soft light at the face, not the backdrop. Dimensions in metres.
PANEL = (-0.107, -0.961, 0.926), (0.0, -0.125, 0.728), (0.164, 0.092), 3.60, (0.919, 0.967, 1.0)
REFLECTOR = (
    "Bounce", (0.559, -0.962, 0.891), (0, -0.105, 0.706), (0.948, 1.213), 12.25, (0.951, 0.974, 1.0)
)


def lighting(window_light, fill):
    if not fill:
        return WINDOW_LIGHTS if window_light else LIGHTS
    if not window_light:
        raise ValueError("The portrait reflector needs the split window")
    name, p, target, size, power, tint = WINDOW_LIGHTS[0]
    sky = (name, p, target, size, 0.78 * power, tint)
    return (sky, *WINDOW_LIGHTS[1:3], ("Frosted pane light", *CLOUD), REFLECTOR)


RAY = (0.45, 1.0, -0.31)
WINDOW = (-0.83, -1.15, 0.535, 0.235, 1.835)
WALL = 2.265
FLOOR = -0.52


def sunlit(point):
    """Centre of the solar disk visible through the west wall, excluding foliage."""
    x, lo, hi, sill, head = WINDOW
    through = [(point[0] - plane) / RAY[0] for plane in (x, x - 0.09)]
    return all(lo < point[1] - t * RAY[1] < hi and sill < point[2] - t * RAY[2] < head for t in through)


def _limewash(mat):
    """Overlapping coats in local metres. Matte, with no emission."""
    tree = mat.node_tree
    bs = tree.nodes.get("Principled BSDF")
    node, link = tree.nodes.new, tree.links.new
    position = node("ShaderNodeTexCoord").outputs["Object"]
    marks = node("ShaderNodeTexNoise")
    marks.inputs["Scale"].default_value = 3.1
    marks.inputs["Detail"].default_value = 5.0
    marks.inputs["Roughness"].default_value = 0.64
    marks.inputs["Distortion"].default_value = 0.17
    link(position, marks.inputs["Vector"])
    pigment = node("ShaderNodeMixRGB")
    pigment.inputs[1].default_value = (0.187, 0.242, 0.209, 1.0)
    pigment.inputs[2].default_value = (0.462, 0.433, 0.346, 1.0)
    link(marks.outputs["Fac"], pigment.inputs[0])
    link(pigment.outputs["Color"], bs.inputs["Base Color"])
    grit = node("ShaderNodeTexNoise")
    grit.inputs["Scale"].default_value = 145.0
    grit.inputs["Detail"].default_value = 2.0
    link(position, grit.inputs["Vector"])
    bump = node("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.28
    bump.inputs["Distance"].default_value = 0.00071
    link(grit.outputs["Fac"], bump.inputs["Height"])
    link(bump.outputs["Normal"], bs.inputs["Normal"])
    bs.inputs["Roughness"].default_value = 0.92


def _shell(box, *, window_light=False):
    """Screen the seat from direct sun with the near pier of the opening."""
    x, lo, hi, sill, head = WINDOW
    front, right, ceiling = -2.14, 1.153, 2.22
    plaster = (0.338, 0.353, 0.288)

    def slab(name, a, b, color):
        center = tuple((i + j) / 2 for i, j in zip(a, b))
        half = tuple((j - i) / 2 for i, j in zip(a, b))
        return box(name, center, half, color)

    wall = slab("Limewash", (x, WALL, FLOOR), (right, WALL + 0.09, ceiling), plaster)
    _limewash(wall.data.materials[0])
    if window_light:
        # The glass diffuses the direct sun. Block the direct beam here
        # and represent the transmitted light once with the area source.
        near, far, low, high = FROSTED
        slab("West pier", (x - 0.09, front, FLOOR), (x, near, ceiling), plaster)
        slab("West mullion", (x - 0.09, far, FLOOR), (x, lo, ceiling), plaster)
        slab("West apron", (x - 0.09, near, FLOOR), (x, far, low), plaster)
        slab("West lintel", (x - 0.09, near, high), (x, far, ceiling), plaster)
        slab("Frosted pane", (x - 0.02, near, low), (x, far, high), (0.66, 0.711, 0.738))
    else:
        slab("West pier", (x - 0.09, front, FLOOR), (x, lo, ceiling), plaster)
    slab("West return", (x - 0.09, hi, FLOOR), (x, WALL, ceiling), plaster)
    slab("Window apron", (x - 0.09, lo, FLOOR), (x, hi, sill), plaster)
    slab("Window head", (x - 0.09, lo, head), (x, hi, ceiling), plaster)
    slab("Chalk ceiling", (x, front, ceiling), (right, WALL, ceiling + 0.04), (0.57, 0.552, 0.505))
    slab("Old boards", (x, front, FLOOR - 0.04), (right, WALL, FLOOR), (0.179, 0.091, 0.047))
    slab("Hall", (x, front - 0.06, FLOOR), (right, front, ceiling), (0.386, 0.326, 0.278))
    slab("Ink wall", (right, front, FLOOR), (right + 0.08, WALL, ceiling), (0.048, 0.059, 0.056))


def _plant(surface, V):
    """A pot of bird-of-paradise. Bowed stalks, folded blades and split edges."""
    from room import _grid, _lathe, _tube

    rng = Random(832)
    center = V((-0.346, 1.19, FLOOR))
    profile = [
        (0.122, 0),
        (0.125, 0.008),
        (0.128, 0.022),
        (0.172, 0.315),
        (0.181, 0.319),
        (0.182, 0.347),
        (0.165, 0.348),
        (0.164, 0.315),
        (0.001, 0.315),
    ]
    surface("Fired clay", _lathe(profile, center, wobble=0.008), (0.217, 0.088, 0.042), "clay")
    # Junction, growth direction and half width. A few smaller, still
    # furled leaves turn toward the glass behind the wider mature ones.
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
    greens = ((0.042, 0.126, 0.05), (0.029, 0.072, 0.023), (0.069, 0.141, 0.041), (0.119, 0.188, 0.059))
    for k, (a, direction, width) in enumerate(blades):
        start, limb = V(a), V(direction)
        foot = center + V((rng.uniform(-0.05, 0.05), rng.uniform(-0.05, 0.05), 0.308))
        stem = []
        for j in range(14):
            u = j / 13
            v = foot.lerp(start, u)
            v.x += (start.x - foot.x) * (u * u - u) * 0.48
            v.y += 0.024 * sin(pi * u) * cos(k)
            stem.append(v)
        surface("Stalk", _tube(stem, [0.009 - 0.00035 * j for j in range(14)]), (0.078, 0.128, 0.039))
        side = limb.cross(V((rng.uniform(-0.74, 0.35), -1, rng.uniform(-0.43, 0.45)))).normalized()
        out = limb.normalized().cross(side)
        # Older leaves split perpendicular to the central rib.
        tears = {(rng.randrange(7, 34), rng.choice((-1, 1))) for _ in range(1 + k % 4)}
        points, spine = [], []
        for i in range(39):
            u = i / 38
            arch = sin(pi * u)
            q = start + limb * u
            q.z += 0.056 * arch - (0.061 + 0.009 * (k % 3)) * u**3
            spine.append(q)
            angle = 0.36 * sin(4 * u + k) + 0.29 * u
            axis = side * cos(angle) + out * sin(angle)
            normal = out * cos(angle) - side * sin(angle)
            for v in (-1, -0.66, -0.17, 0, 0.17, 0.66, 1):
                tear = (i, -1 if v < 0 else 1) in tears
                edge = v * (0.32 if tear else 1.0)
                extent = width * (0.002 + arch**0.63) * (1 + 0.046 * sin(23 * u + k + v))
                fold = -0.26 * abs(edge) + 0.039 * sin(57 * u + k) * edge**2
                points.append(tuple(q + extent * (edge * axis + fold * normal)))
        surface("Leaf", (points, list(_grid(39, 7, False))), greens[k % 4], "leaf", 0.43)
        surface("Rib", _tube(spine, [0.0038 - j * 0.000093 for j in range(39)], 5), (0.109, 0.185, 0.063))


def _trailing(surface, box, V):
    """Two short pothos stems from a high ledge outside the phone crop."""
    from room import _grid, _tube, _lathe

    rng = Random(116)
    box("High ledge", (0.396, 2.103, 1.443), (0.384, 0.162, 0.013), (0.203, 0.112, 0.048))
    pot = [(0.08, 0), (0.104, 0.139), (0.086, 0.139), (0.001, 0.124)]
    surface("Pot", _lathe(pot, (0.31, 2.062, 1.456)), (0.354, 0.166, 0.081), "clay")
    for n, x, y, base in ((10, 0.353, 1.883, 0.93), (7, 0.272, 1.914, 1.174)):
        path = []
        for j in range(n * 4 + 1):
            u = j / (n * 4)
            path.append(V((x + 0.026 * sin(8 * u + n), y - 0.023 * sin(4 * u), 1.55 + u * (base - 1.55))))
        vine = [V((x, 2.058, 1.57)), V((x, 1.986, 1.638)), V((x, y, 1.617))] + path
        thickness = [0.0021 - 0.001 * j / len(vine) for j in range(len(vine))]
        surface("Pothos", _tube(vine, thickness, 5), (0.056, 0.102, 0.023))
        for j in range(n):
            p = path[3 + j * 4]
            size = rng.uniform(0.051, 0.090) * (1.0 - 0.39 * j / n)
            axis = V(((-1) ** j, rng.uniform(-1.2, 1.0), rng.uniform(-1.55, -0.18))).normalized()
            out = V((0.06, -1.0, rng.uniform(0.1, 0.74)))
            across = axis.cross(out).normalized()
            vertices = []
            for i in range(11):
                u = i / 10
                width = 0.36 * (0.002 + sin(pi * u**0.62) ** 0.82)
                q = p + size * (u * axis + V((0, 0, 0.23 * sin(pi * u))))
                for v in (-1, -0.24, 0, 0.24, 1):
                    heart = across * v - out * (0.26 * abs(v)) - axis * (0.61 * abs(v) * (1 - u) ** 3)
                    vertices.append(tuple(q + size * width * heart))
            shade = (0.071, 0.137, 0.029) if j % 3 else (0.123, 0.163, 0.041)
            surface("Vine leaf", (vertices, list(_grid(11, 5, False))), shade, "leaf", 0.47)


def _chair(surface, box, V):
    """A bentwood chair used for a half-folded throw."""
    from room import _grid, _tube

    oak = (0.231, 0.104, 0.047)
    yaw = -0.274

    def point(x, y, z):
        return V((0.253 + x * cos(yaw) - y * sin(yaw), 1.329 + x * sin(yaw) + y * cos(yaw), z))

    def rail(path, width):
        surface("Beech", _tube(path, [width] * len(path), 11), oak, "oak", 0.42)

    cushion = box("Cushion", point(0, 0, -0.064), (0.228, 0.216, 0.038), (0.145, 0.083, 0.049), radius=0.03)
    cushion.rotation_euler[2] = yaw
    for i in (-1, 1):
        for j in (-1, 1):
            rail([point(0.206 * i, 0.199 * j, FLOOR), point(0.187 * i, 0.158 * j, -0.074)], 0.017)

    def top(x):
        return 0.229 + 0.237 * max(0, 1 - (x / 0.206) ** 2) ** 0.5

    def back(x, z):
        return point(x, 0.174 + 0.115 * z, z)

    rail(
        [back(-0.206, -0.055)]
        + [back(-0.206 * cos(i * pi / 50), 0.229 + 0.237 * sin(i * pi / 50)) for i in range(51)]
        + [back(0.206, -0.055)],
        0.018,
    )
    for j in range(-3, 4):
        x = 0.046 * j
        rail([back(0.89 * x, -0.041), back(x, top(x))], 0.0073)

    # The cloth wraps over the rail. Folds spread and sag under their own
    # weight toward the lower edge. One corner hangs lower than the other.
    roll = [(0.183, -0.319), (0.109, -0.123), (0.048, -0.032)]
    roll += [(0.033 * cos(i * pi / 14), 0.033 * sin(i * pi / 14)) for i in range(15)]
    roll += [(-0.036 - 0.103 * j / 24, -0.422 * j / 24) for j in range(1, 25)]
    verts = []
    for dy, dz in roll:
        h = max(0.0, -dz / 0.42)
        for i in range(73):
            u = i / 72
            a = 31 * u + 0.94 * sin(8 * u + h * 0.79)
            x = -0.117 + 0.268 * u + 0.045 * h * h * (u - 0.75)
            y = 0.174 + 0.115 * top(x) + dy + (0.008 + 0.019 * h) * cos(a)
            z = top(x) + dz - h * (0.061 * u + 0.011 * sin(9 * u) + 0.004 * sin(a))
            if z < -0.01:
                y += z + 0.01
                z = -0.01 + 0.003 * sin(a)
            verts.append(tuple(point(x, y, z)))
    surface("Saffron throw", (verts, list(_grid(len(roll), 73, False))), (0.398, 0.174, 0.048), "cotton")


def studio(scene, bob, lamp, shader, box, *, window_light=False, fill=False):
    """Install the apartment before corneal lights, without changing lens or rig."""
    import bpy
    from mathutils import Vector
    from room import _fabric

    materials = {}

    def surface(name, geometry, color, kind="", rough=0.68):
        vertices, faces = geometry
        key = (tuple(color), kind, rough)
        if key not in materials:
            mat, _, bs = shader(name)
            bs.inputs["Base Color"].default_value = (*color, 1.0)
            bs.inputs["Roughness"].default_value = rough
            if kind == "cotton":
                bs.inputs["Sheen Weight"].default_value = 0.21
                bs.inputs["Sheen Roughness"].default_value = 0.63
                _fabric(mat, color, "paper")
            else:
                _fabric(mat, color, kind)
            materials[key] = mat
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(vertices, [], faces)
        mesh.update()
        mesh.shade_smooth()
        mesh.materials.append(materials[key])
        scene.collection.objects.link(bpy.data.objects.new(name, mesh))

    _shell(box, window_light=window_light)
    _plant(surface, Vector)
    _trailing(surface, box, Vector)
    _chair(surface, box, Vector)
    for settings in lighting(window_light, fill):
        lamp(*settings)
    light = bpy.data.lights.new("Late sun", type="SUN")
    light.angle = radians(1.32 if window_light else 0.93)
    light.energy = 3.82 if window_light else 4.54
    light.color = (1.0, 0.849, 0.685) if window_light else (1.0, 0.719, 0.462)
    sun = bpy.data.objects.new(light.name, light)
    sun.rotation_euler = Vector(RAY).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(sun)

    scene.world = bpy.data.worlds.new("Afternoon sky")
    scene.world.use_nodes = True
    sky = scene.world.node_tree.nodes.get("Background")
    sky.inputs["Color"].default_value = (0.532, 0.692, 0.90, 1.0)
    sky.inputs["Strength"].default_value = 0.183
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = 0.107 if bob else -0.16

    # Eyes creates its small emitter once. In the fill setup the
    # frosted pane is one of the broad reflected windows instead.
    def through_glass(name, *_):
        return lamp(name, *(PANEL if fill else CLOUD))

    return through_glass if window_light else lamp
