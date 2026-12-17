"""Expression-driven relief for the subdivided presenter face.

Construct Folds(rig) once after Bridge and call folds.apply(snapshot) on
each returned pose, including fractional shutter samples. No history is kept.
"""

import numpy as np


def _ramp(x):
    t = np.clip(x, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _bell(x, width):
    return np.exp(-((x / width) ** 2))


def _curves(detail, actor, skin):
    # Match the coordinates painted by complexion.py. The UV charts retain
    # each original diagonal, even where subdivision rounds the actual skin.
    p = actor.vertices[detail.to_glb].astype(float)
    mid = p[detail.pair].mean(1)
    center = p[detail.quads[:, [0, 2]]].mean(1)
    x, y, z = 10.0 * np.concatenate((p, mid, center)).T  # decimetres
    a = abs(x)
    allowed = np.ones(len(x), bool)
    allowed[detail.faces[detail.slots != skin]] = False
    allowed[detail.cut] = False
    pins = np.zeros(len(p), bool)
    for name in ("l-eye", "r-eye", "mouth"):
        pins[detail.rings[name][:5]] = True
    protected = pins[detail.quads].any(1)
    allowed[detail.children.reshape(-1, 4, 4)[protected]] = False
    front = allowed * _ramp((z - 0.82) / 0.24)
    phase, amplitude = [], []

    def line(delta, width, span, microns):
        # Interpolate signed distance, not height. A narrow crease can
        # then cross a large forehead cell between all its vertices.
        phase.append(np.clip(delta / width, -32.0, 32.0))
        end = _ramp((0.126 - abs(delta)) / 0.076)
        amplitude.append(-0.01 * microns * span * front * end)

    for i, depth in zip((-1, 0, 1), (38, 54, 31)):
        path = 7.692 + 0.053 * i + 0.079 * (x - 0.03) ** 2
        path += 0.012 * np.sin(14 * x + 3.8 * i) + 0.003 * np.sin(43 * x + 2 * i)
        line(y - path, 0.009, _bell(x - 0.077 * i, 0.228), depth)

    for i, depth in zip((-1, 0, 1), (64, 71, 43)):
        path = 7.277 + (a - 0.428) * (0.081 + 0.415 * i) + 0.009 * i
        path -= 0.004 * np.cos(47 * a + 12 * x + i)
        line(y - path, 0.007, _bell(a - 0.492, 0.059) * _ramp((a - 0.424) / 0.04), depth)

    under = y - (7.169 + 0.86 * (a - 0.295) ** 2 + 0.054 * (a - 0.30) + 0.008 * x)
    orbital = _bell(a - 0.29, 0.163) * _ramp((a - 0.118) / 0.074)
    line(under + 0.007, 0.010, orbital, 83)
    line(under + 0.032 + 0.005 * np.sin(32 * x), 0.008, orbital, 43)
    edge = 0.132 + 0.56 * (6.952 - y) - 0.62 * (6.805 - y) ** 2 + 0.008 * np.sign(x)
    cheek = a - edge + 0.0022 * np.sin(50 * y + 4 * x) - 0.006
    # The lip corner already folds tightly in a wide smile. Taper out
    # above it so compressed display triangles cannot pinch the relief.
    span = _bell(y - 6.808, 0.148) * _ramp((a - 0.11) / 0.061)
    line(cheek, 0.013, span * _ramp((y - 6.70) / 0.087), 118)
    return np.asarray(phase, "f"), np.asarray(amplitude, "f")


class Relief:
    """Measure transverse edge shortening in the actual deformed skin."""

    def __init__(self, detail, actor):
        self.detail = detail
        self.slot = next(i for i, item in enumerate(actor.parts) if item.name == "Face")
        self.phase, self.amplitude = _curves(detail, actor, self.slot)
        self.trough_balance = 0.0
        rest = detail.evaluate(actor.vertices) * 1000.0
        self.right = _ramp((rest[:, 0] + 9.0) / 18.0).astype("f")

        # Each child begins at an original corner and connects its edge
        # midpoint to the centre. These two sides cover every interior edge.
        q = detail.children[detail.slots[::2] == self.slot]
        pair = np.vstack((q[:, :2], q[:, 1:3]))
        u, v = rest[pair].transpose(1, 0, 2)
        x, y, z = ((u + v) * 0.5).T
        a = abs(x)
        valid = (z > 83) & (y > 660) & (y < 786) & (a < 61)
        length = np.linalg.norm(v - u, axis=1)
        valid &= length > 0.20
        dx, dy, _ = (v - u).T
        # Direction and length weighting avoid over-counting short, nearly
        # tangent edges at the corners of the eye and lip.
        vertical = dy**2 / np.maximum(length, 0.20)
        oblique = (np.sign(x) * dx + 0.56 * dy) ** 2 / np.maximum(length, 0.20)
        windows = [
            vertical * _bell(a, 25) * _bell(y - 769, 8.5),
            vertical * _bell(a - 49, 5.1) * _bell(y - 728, 6.4),
            vertical * _bell(a - 32, 10) * _bell(y - 715.4, 4.2),
            oblique * _bell(a - (14.7 + 0.53 * (695 - y)), 4.7) * _bell(y - 681, 9.5),
        ]
        weights = np.array([w * (side * x > 0) for w in windows for side in (-1, 1)])
        take = valid & (weights.max(axis=0) > 0.002)
        self.edges = pair[take]
        self.length = length[take]
        weights = weights[:, take]
        self.average = weights / weights.sum(axis=1, keepdims=True)

    def pressure(self, face):
        p = self.detail.evaluate(face.vertices)
        a, b = self.edges.T
        moved = np.linalg.norm(p[a] - p[b], axis=1) * 1000.0
        shortening = np.clip(1.0 - moved / self.length, 0.0, 0.24)
        strain = (self.average @ shortening).reshape(4, 2)
        # The upper lid sweeps down rather than concertinaing. Its closure
        # also recruits a little circular muscle beyond the protected rings.
        blink = np.clip(face.weights.get("blink", 0.0), 0.0, 1.0)
        strain[1] += 0.012 * blink
        strain[2] += 0.010 * blink
        scale = np.array([0.030, 0.040, 0.077, 0.078])[:, None]
        return np.tanh(strain / scale)

    def heights(self, face):
        left, right = self.pressure(face).astype("f").T
        t = left[:, None] + self.right * (right - left)[:, None]
        depths = self.amplitude * t[[0, 0, 0, 1, 1, 1, 2, 2, 3]]
        if self.trough_balance:
            # Keep both compression responses. The second generic fold
            # sits farther down the cheek than the observed portrait arc.
            depths[6] *= 1.0 - 0.45 * self.trough_balance
            depths[7] *= 1.0 - 0.65 * self.trough_balance
        return depths


def _vectors(rows, offset):
    return np.ascontiguousarray(rows[offset : offset + 3].T, dtype="f").ravel()


def _shader(tree, pairs):
    node = tree.nodes.new
    link = tree.links.new

    def vector(name):
        attr = node("ShaderNodeAttribute")
        attr.attribute_name = name
        return attr.outputs["Vector"]

    def combine(op, a, b):
        value = node("ShaderNodeVectorMath")
        value.operation = op
        for slot, arg in zip(value.inputs, (a, b)):
            if isinstance(arg, tuple):
                slot.default_value = arg
            else:
                link(arg, slot)
        return value.outputs["Value" if op == "DOT_PRODUCT" else "Vector"]

    # Three channels at a time. The smooth profile 1/(1+d²)² keeps the
    # trough rounded, without a discontinuity at its centre or outer edge.
    one = (1.0, 1.0, 1.0)
    height = None
    for phase_name, depth_name in pairs:
        d = vector(phase_name)
        spread = combine("ADD", combine("MULTIPLY", d, d), one)
        profile = combine("DIVIDE", one, combine("MULTIPLY", spread, spread))
        group = combine("DOT_PRODUCT", vector(depth_name), profile)
        if height is None:
            height = group
        else:
            total = node("ShaderNodeMath")
            total.operation = "ADD"
            link(height, total.inputs[0])
            link(group, total.inputs[1])
            height = total.outputs[0]

    skin = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    previous, output = None, None
    for key in ("Normal", "Coat Normal"):
        target = skin.inputs[key]
        source = target.links[0].from_socket if target.is_linked else None
        if output is None or source != previous:
            bump = node("ShaderNodeBump")
            bump.inputs["Distance"].default_value = 0.0001
            bump.inputs["Strength"].default_value = 1.0
            link(height, bump.inputs["Height"])
            if source is not None:
                link(source, bump.inputs["Normal"])
            previous, output = source, bump.outputs["Normal"]
        link(output, target)


class Folds:
    """Attach to a Bridge after its material graph and skin have been created."""

    def __init__(self, rig):
        self.relief = relief = Relief(rig.face_subdivision, rig.source.actors["face"])
        self.mesh = mesh = rig.objects["face"].data
        self.pairs = []
        for offset, region in zip((0, 3, 6), ("Forehead", "Canthus", "Cheek")):
            rest = mesh.attributes.new(region + "Distance", "FLOAT_VECTOR", "POINT")
            rest.data.foreach_set("vector", _vectors(relief.phase, offset))
            name = rest.name
            moved = mesh.attributes.new(region + "Depth", "FLOAT_VECTOR", "POINT")
            self.pairs.append((name, moved.name))
        _shader(mesh.materials[relief.slot].node_tree, self.pairs)

    def apply(self, snapshot):
        depths = self.relief.heights(snapshot.poses["face"])
        for i, (_, name) in enumerate(self.pairs):
            attr = self.mesh.attributes[name]
            attr.data.foreach_set("vector", _vectors(depths, i * 3))
        self.mesh.update()
