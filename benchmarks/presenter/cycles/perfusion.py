"""Expression-dependent vascular shading for the optional Cycles close-up.

This is an artistic approximation of attenuation and local blanching. It uses
resting skin coordinates and posed areas in metres, never a screen projection.
"""

import numpy as np

_UV = "DermalCoordinates"
_GAIN = "DermalGain"
_PX = 4  # samples per mm
_SIZE = 192 * _PX
_SHALLOW = np.array([0.026, 0.163, 0.121], dtype="f")
_DEEP = np.array([0.099, 0.081, 0.024], dtype="f")


def _ramp(x):
    t = np.clip(x, 0, 1)
    return t * t * (3 - 2 * t)


def _chart(x, y):
    # More arc length at the curved sides. Row zero is the bottom in Blender.
    return (96 + x * (1 + x**2 / 10240)) * _PX, (y - 610) * _PX


def _network(rng, deep):
    """Deposit tapered paths onto a shared tissue plane. Return projected density."""
    image = np.zeros((_SIZE, _SIZE), dtype="f")
    sigma = 0.68 if deep else 0.32

    def grow(x, y, angle, length, mass, depth):
        n = max(8, round(length * _PX * 2))
        t = np.linspace(0, 1, n)
        # Interpolate headings, so the tips and forks follow their parent.
        turns = rng.normal(0, 0.28, max(3, round(length / 1.5)))
        turns[0] = 0
        heading = angle + np.interp(t, np.linspace(0, 1, len(turns)), turns)
        heading += rng.uniform(-0.7, 0.7) * t
        step = length / n
        xs = x + np.cumsum(step * np.cos(heading))
        ys = y + np.cumsum(step * np.sin(heading))
        u, v = _chart(xs, ys)
        # Normalize a straight path by its length on the atlas. A blurred
        # subpixel branch loses contrast with increasing optical depth.
        ds = np.hypot(np.gradient(u), np.gradient(v))
        density = ds * mass * _ramp(t / 0.17) * _ramp((1 - t) / 0.39)
        density *= 2.507 * _PX * sigma
        u, v = u - 0.5, v - 0.5
        i, j = np.floor(u).astype(int), np.floor(v).astype(int)
        for a in (0, 1):
            for b in (0, 1):
                w = (1 - abs(u - i - a)) * (1 - abs(v - j - b))
                ok = (i >= 0) & (j >= 0) & (i < _SIZE - 1) & (j < _SIZE - 1)
                np.add.at(image, (j[ok] + b, i[ok] + a), density[ok] * w[ok])
        if depth:
            sign = rng.choice((-1, 1))
            for fraction in (0.37, 0.66):
                k = int(fraction * n)
                direction = heading[k] + sign * rng.uniform(0.47, 1.12)
                grow(xs[k], ys[k], direction, length * rng.uniform(0.4, 0.8), mass * 0.61, depth - 1)
                sign = -sign

    # Near the nose and cheekbones, fine warm branches spread laterally.
    # Deeper, wider tracks turn along the orbit and up towards the temple.
    for side in (-1, 1):
        groups = (
            [(48, 709, 1.13, 28, 0.58), (17, 713, -0.28, 22, 0.39), (43, 738, 1.71, 27, 0.36)]
            if deep
            else [
                (12, 696, 1.26, 11, 0.52),
                (11, 702, -0.52, 9, 0.43),
                (6, 697, 2.01, 9, 0.36),
                (22, 700, 0.38, 17, 0.42),
                (26, 705, -0.26, 18, 0.32),
                (27, 690, 0.54, 14, 0.34),
                (19, 714, -0.62, 12, 0.25),
                (16, 651, 2.03, 11, 0.24),
            ]
        )
        for x, y, angle, length, mass in groups:
            a = angle + rng.uniform(-0.41, 0.41)
            grow(
                side * (x + rng.uniform(-2, 2)),
                y + rng.uniform(-3, 3),
                a if side > 0 else np.pi - a,
                length * rng.uniform(0.76, 1.21),
                mass * rng.uniform(0.65, 1.18),
                2,
            )
    # Small separable Gaussian. Blender ships NumPy without SciPy.
    radius = int(np.ceil(_PX * sigma * 3))
    x = np.arange(-radius, radius + 1)
    kernel = np.exp(-0.5 * (x / (_PX * sigma)) ** 2).astype("f")
    for axis in (0, 1):
        padded = np.pad(image, radius)
        output = np.zeros_like(image)
        for k, w in zip(x, kernel / kernel.sum()):
            i, j = (radius + k, radius) if axis == 0 else (radius, radius + k)
            output += w * padded[i : i + _SIZE, j : j + _SIZE]
        image = output
    return np.tanh(image)


def attenuation(seed):
    """Scene-linear multiplier. Packed as RGBA for the renderer."""
    rng = np.random.default_rng([seed, 0xAB1])
    rgb = _network(rng, False)[:, :, None] * _SHALLOW
    rgb += _network(rng, True)[:, :, None] * _DEEP
    result = np.ones((_SIZE, _SIZE, 4), dtype="f")
    np.exp(-rgb, out=result[:, :, :3])
    return result


def _areas(points, faces):
    a, b, c = points[faces].transpose(1, 0, 2)
    return 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1)


def _coverage(detail, slot, mm):
    # Keep the entire painted lip, wet edges, lash anchors and cuts fixed.
    guards = np.ones(len(detail.to_glb))
    for key in ("r-eye", "l-eye", "mouth"):
        guards[detail.rings[key]] = 0
    mask = np.r_[guards, guards[detail.pair].mean(1), guards[detail.quads].mean(1)]
    mask[detail.faces[detail.slots != slot]] = 0
    mask[detail.cut] = 0
    x, y, z = mm.T
    front = _ramp((z - 70) / 38) * _ramp((66 - abs(x)) / 14)
    return front * mask * _ramp((y - 634) / 17) * _ramp((794 - y) / 26)


class Tissue:
    """A pose-local response, indexed on the welded display mesh."""

    def __init__(self, detail, actor, seed):
        self.detail = detail
        self.slot = next(i for i, part in enumerate(actor.parts) if part.name == "Face")
        rest = detail.evaluate(actor.vertices)
        mm = rest * 1000
        self.cover = _coverage(detail, self.slot, mm)
        x, y, _ = mm.T
        self.uv = np.column_stack(_chart(x, y)) / _SIZE
        a = abs(x)
        # Separate the warmer pads and nose from the cooler under-eye tissue.
        # Broad, asymmetric variation supplements the existing pigment maps.
        rng = np.random.default_rng([seed, 0xAB2])
        cx = np.where(x < 0, rng.uniform(27, 36), rng.uniform(27, 36))
        cy = np.where(x < 0, rng.uniform(694, 701), rng.uniform(694, 701))

        def patch(x0, y0, width, height):
            return np.exp(-(((a - x0) / width) ** 2 + ((y - y0) / height) ** 2))

        self.warm = 0.34 * patch(cx, cy, 18, 13) + 0.29 * patch(9, 699, 8, 10)
        self.cool = 0.56 * patch(31, 716, 16, 7) + 0.36 * patch(52, 743, 10, 25)
        # Average the local area ratios over incident triangles, weighting by
        # bind area so a narrow cell at the mouth cannot dominate a vertex.
        self.faces = detail.faces[(detail.slots == self.slot) & (self.cover[detail.faces].max(1) > 0)]
        self.reference = self._sums(rest)
        if (
            not np.isfinite(rest).all()
            or not np.any(self.cover > 0)
            or np.any(self.reference[self.cover > 0] <= 1e-12)
        ):
            raise ValueError("Expected nondegenerate presenter skin")

    def _sums(self, points):
        weights = np.repeat(_areas(points, self.faces), 3)
        return np.bincount(self.faces.ravel(), weights, minlength=len(points))

    def sample(self, vertices):
        # A bounded proxy for blanching under compression. Treat stretch as
        # neutral and ease out at zero pressure to avoid a flicker on release.
        moved = self._sums(self.detail.evaluate(vertices))
        load = np.maximum(0, self.reference - moved) / np.maximum(1e-12, self.reference * 0.19)
        pressure = np.tanh(load) ** 2
        weight = self.cover * (1 - 0.57 * pressure)
        coords = np.column_stack((self.uv, weight))
        warm = self.warm - 0.56 * pressure
        optical = warm[:, None] * _SHALLOW + self.cool[:, None] * _DEEP
        gains = np.exp(-self.cover[:, None] * optical)
        return tuple(np.ascontiguousarray(values, dtype="f") for values in (coords, gains))


def _shader(tree, image):
    node, link = tree.nodes.new, tree.links.new
    bs = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    target = bs.inputs["Base Color"]

    def attr(name):
        n = node("ShaderNodeAttribute")
        n.attribute_name = name
        return n.outputs["Vector"]

    def multiply(base, layer, factor=None):
        n = node("ShaderNodeMixRGB")
        n.blend_type = "MULTIPLY"
        n.use_clamp = True
        if factor is None:
            n.inputs[0].default_value = 1.0
        else:
            link(factor, n.inputs[0])
        link(base, n.inputs[1])
        link(layer, n.inputs[2])
        return n.outputs[0]

    coords = attr(_UV)
    separate = node("ShaderNodeSeparateXYZ")
    link(coords, separate.inputs[0])
    tex = node("ShaderNodeTexImage")
    tex.image = image
    tex.interpolation = "Linear"
    tex.extension = "EXTEND"
    link(coords, tex.inputs["Vector"])
    base = target.links[0].from_socket
    vessel = multiply(base, tex.outputs["Color"], separate.outputs["Z"])
    link(multiply(vessel, attr(_GAIN)), target)


class Perfusion:
    def __init__(self, rig, *, seed):
        import bpy

        self.mesh = mesh = rig.objects["face"].data
        self.tissue = Tissue(rig.face_subdivision, rig.source.actors["face"], seed)
        if len(mesh.vertices) != len(self.tissue.cover) or any(
            mesh.attributes.get(n) for n in (_UV, _GAIN)
        ):
            raise ValueError("Expected an unmodified subdivided presenter face")
        for name in (_UV, _GAIN):
            mesh.attributes.new(name, "FLOAT_VECTOR", "POINT")
        image = bpy.data.images.new("Dermal attenuation", _SIZE, _SIZE, float_buffer=True, is_data=True)
        image.pixels.foreach_set(attenuation(seed).ravel())
        image.update()
        _shader(mesh.materials[self.tissue.slot].node_tree, image)

    def apply(self, snapshot):
        for name, data in zip((_UV, _GAIN), self.tissue.sample(snapshot.poses["face"].vertices)):
            self.mesh.attributes[name].data.foreach_set("vector", data.ravel())
        self.mesh.update()
