"""Cycles fibre replacement for the animated brow and lid meshes.

Install Lashes(rig, eyes) once, then call apply() after rig.apply() and
eyes.apply(). Riffglass's source morph and joint tracks remain authoritative.
"""

import numpy as np


def _unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1.0e-12)


def _ease(u):
    a = np.clip(u, 0.0, 1.0)
    return a * a * (3.0 - 2.0 * a)


def _rings(model):
    """Recover five authored cross-sections from original triangle corners."""
    (faces,) = (p.faces for p in model.parts if p.name == "Brows")
    if len(faces) % 38:
        raise ValueError("Expected Mira's square brow cross-sections")
    tris = faces.reshape(-1, 38, 3)
    origin = tris[:, 0][:, [0, 2, 1]]
    root = np.column_stack((origin, tris[:, 1, 1]))
    j = 2 + np.arange(4)[:, None] * 2 + 9 * np.arange(4)
    rings = np.concatenate((root[:, None], np.roll(tris[:, j, 2], 1, axis=2)), axis=1)
    tip = tris[:, 10, 2]
    # An SDK export can duplicate a corner at a hard normal. Check *each*
    # extra index against its original station, including all position targets
    # and joint weights. Coincident roots alone do not imply the same hair.
    station = np.column_stack((rings.reshape(len(tris), 20), tip))
    if len(np.unique(station)) != station.size or not np.array_equal(
        np.unique(faces), np.arange(len(model.vertices))
    ):
        raise ValueError("Unexpected brow vertices")
    cross = [(0, 2, 1), (0, 3, 2)]
    for side in range(4):
        for row in range(0, 16, 4):
            a, b = row + side, row + (side + 1) % 4
            cross.extend(((a, b, b + 4), (a, b + 4, a + 4)))
        cross.append((16 + side, 16 + (side + 1) % 4, 20))
    expected = station[:, np.asarray(cross)]
    split = tris != expected
    if split.any():
        left, right = tris[split], expected[split]
        values = [model.vertices, model.colors, *getattr(model, "shares", ())]
        values.extend(d for d, _ in getattr(model, "deltas", ()))
        if np.intersect1d(left, station).size or any(
            v is not None and not np.array_equal(v[left], v[right]) for v in values
        ):
            raise ValueError("Unexpected brow triangle order or inconsistent corner motion")
    return rings, tip


def _center(points, rings, tip):
    return np.concatenate([points[rings].mean(axis=2), points[tip, None]], axis=1)


class _Brows:
    """Recover the six stations of each native brow instead of drawing its shells."""

    def __init__(self, model, rng):
        self.rings, self.tip = _rings(model)
        center = _center(model.vertices.astype(float), self.rings, self.tip)
        n = len(center)
        x = np.abs(center[:, 0, 0])
        t = np.clip((x - 0.0112) / 0.0405, 0.0, 1.0)
        tail = _ease((t - 0.50) / 0.46)
        front = 1 - _ease((t - 0.012) / 0.14)
        # The projected arch is already painted faintly on the underlying
        # face. Give a fraction of these shafts a much finer vellus diameter.
        base = 0.7433 + 0.0036 * np.sin(2.93 * t) + 0.0025 * t - 0.0028 * t**4 + 0.0018 * center[:, 0, 0]
        width = np.maximum(0.001, 0.0032 + 0.0009 * np.sin(4 * t + 0.44) - 0.0014 * t)
        margin = _ease((np.abs(center[:, 0, 1] - base) / width - 0.56) / 0.55)
        baby = rng.random(n) < 0.113 + 0.204 * margin + 0.084 * tail + 0.19 * front
        self.side = (
            rng.uniform(-0.00028, 0.00028, (n, 1, 1)) * (1 + 0.84 * margin + 0.94 * front)[:, None, None]
        )
        self.lift = rng.uniform(0.00004, 0.00029, (n, 1, 1))
        # The authored shafts average about 104 micrometres. Keep their
        # variation, then taper from individual diameters within the natural fan.
        a, c = self.rings[:, 2, 0], self.rings[:, 2, 2]
        diameter = np.linalg.norm(model.vertices[a] - model.vertices[c], axis=1)
        diameter *= (0.828 - 0.115 * tail - 0.109 * front - 0.096 * margin) * rng.uniform(0.91, 1.09, n)
        diameter = np.clip(diameter, 0.000046, 0.000108) * np.where(baby, 0.49, 1.0)
        self.radius = 0.5 * diameter[:, None] * np.array([0.72, 1.0, 0.947, 0.78, 0.424, 0.036])
        red = model.colors[self.rings[:, 3, 0], 0]
        self.pigment = np.clip(
            0.779
            - 2.08 * (red - 0.044)
            - 0.062 * tail
            - 0.093 * baby
            - 0.054 * front
            + rng.uniform(-0.042, 0.042, n),
            0.50,
            0.91,
        )

    def positions(self, frame):
        pose = frame.poses["brows"]
        center = _center(pose.vertices, self.rings, self.tip)
        # The source cross-sections carry the transported transverse and
        # outward directions, including all animated brow and head motion.
        a, b, c, d = np.moveaxis(pose.vertices[self.rings], 2, 0)
        across = _unit(a - c)
        up = _unit(b - d)
        across = np.concatenate((across, across[:, -1:]), axis=1)
        up = np.concatenate((up, up[:, -1:]), axis=1)
        stations = np.array([0.0, 0.12, 0.34, 0.61, 0.84, 1.0])[None, :, None]
        center += self.lift * up * np.sin(2.18 * stations)
        center += self.side * across * stations**1.38
        return center


def _anchors(vertices, triangles, xy, *, min_depth=0.119):
    """Bind follicles to the visible skin in the supplied patch."""
    a, b, c = vertices[triangles].transpose(1, 0, 2)
    e, f = b - a, c - a
    det = e[:, 0] * f[:, 1] - e[:, 1] * f[:, 0]
    candidates = det > 1e-13
    for k in (0, 1):
        candidates &= np.maximum.reduce((a[:, k], b[:, k], c[:, k])) >= xy[:, k].min()
        candidates &= np.minimum.reduce((a[:, k], b[:, k], c[:, k])) <= xy[:, k].max()
    a, e, f, det = (q[candidates] for q in (a, e, f, det))
    x, y = (xy[:, None, :] - a[None, :, :2]).transpose(2, 0, 1)
    u = (x * f[:, 1] - y * f[:, 0]) / det
    v = (y * e[:, 0] - x * e[:, 1]) / det
    z = np.where((u >= 0) & (v >= 0) & (u + v <= 1), a[:, 2] + u * e[:, 2] + v * f[:, 2], -np.inf)
    i, j = np.arange(len(xy)), z.argmax(axis=1)
    if np.any(z[i, j] < min_depth):
        raise ValueError("Follicle missed the visible skin patch")
    s, t = u[i, j], v[i, j]
    return triangles[candidates][j], np.column_stack((1 - s - t, s, t))


_STEPS = 10


class _Row:
    """Staggered follicles in two or three layers along the living lid margin."""

    def __init__(
        self,
        vertices,
        triangles,
        seam,
        side,
        upper,
        rng,
        *,
        sockets=False,
        lash_fan=False,
        portrait_rng=None
    ):
        self.side, self.upper = side, upper
        groups = 31 if upper else 19
        sizes = rng.integers(3, 7, groups) if upper else rng.integers(1, 4, groups)
        ids = np.repeat(np.arange(groups), sizes)
        n = len(ids)
        intervals = np.sqrt(sizes) * rng.uniform(0.64, 1.46, groups)
        starts = np.r_[0.0, np.cumsum(intervals)]
        centers = (starts[:-1] + starts[1:]) * 0.5
        within = np.arange(n) - np.repeat(np.r_[0, np.cumsum(sizes)[:-1]], sizes)
        phase = (within + rng.uniform(0.13, 0.87, n)) / sizes[ids]
        t = (centers[ids] + (phase - 0.5) * intervals[ids] * 0.92) / starts[-1]
        # Independent origins, neighbouring hairs approach one another
        # toward the tips while the shorter underlayer retains negative space.
        layers = 3 if upper else 2
        self.layer = (within + rng.integers(0, layers, groups)[ids]) % layers
        medial, temporal = (0.0193, 0.04093) if upper else (0.02645, 0.04035)
        if sockets:
            # Index each lash row by distance between the fitted canthi.
            # The inset ratios preserve the bare zone near the duct and
            # keep the last fine hairs just inside the temporal fold.
            inner, outer = seam[[0, -1], 0] * side
            lo, hi = (0.153, 0.962) if upper else (0.420, 0.940)
            medial, temporal = inner + (outer - inner) * np.array((lo, hi))
        x = medial + (temporal - medial) * t
        order = np.argsort(seam[:, 0] * side)
        y = np.interp(x, seam[order, 0] * side, seam[order, 1])
        offset = 0.000174 + 0.000217 * self.layer if upper else -0.000225 - 0.000244 * self.layer
        # At a full blink the moving upper lid overlaps the lower crease
        # medially. Follow the skin outward at the inner corner of each row.
        if upper:
            offset += 0.00029 * (1 - _ease((t - 0.08) / 0.31))
        else:
            offset -= 0.00018 + 0.00097 * (1 - _ease((t - 0.18) / 0.79))
        y += offset + rng.uniform(-0.000068, 0.000068, n)
        self.faces, self.weights = _anchors(vertices, triangles, np.c_[side * x, y])

        def tuft(spread):
            return rng.uniform(-spread, spread, groups)[ids]

        # Hold the splay and curl of each small family through the blink.
        if upper:
            # A long middle layer and much shorter emerging hairs. The
            # centre curls upward. The outer fan sweeps toward the temple.
            base = 0.00318 + 0.00598 * np.sin(2.45 * t) ** 0.97
            self.angle = -10.4 + tuft(4.6) + rng.uniform(-1.8, 1.8, n) + self.layer * 3.3
            self.curl = 76.0 + tuft(9.0) + rng.uniform(-2.8, 2.8, n) + self.layer * 2.6
            self.curl -= 7.8 * _ease((t - 0.69) / 0.28)
            factor = np.array([0.645, 1.0, 0.891])[self.layer]
            radius = rng.uniform(0.000041, 0.000062, n)
            fan = -19.0 + 68.0 * t + tuft(5.2) + 3.2 * np.sin(8.0 * t + 0.72 * side)
        else:
            base = 0.00211 + 0.00221 * np.sin(2.64 * t)
            self.angle = (
                -46.0
                - 7.0 * _ease((t - 0.11) / 0.38)
                + tuft(5.4)
                + rng.uniform(-2.5, 2.5, n)
                - self.layer * 3.5
            )
            self.curl = 16.0 + tuft(4.8) + rng.uniform(-2.6, 2.6, n)
            factor = np.array([1.0, 0.727])[self.layer]
            radius = rng.uniform(0.000029, 0.000043, n)
            fan = -9.0 + 54.0 * t + tuft(6.8)
        self.length = base * factor * (1 + tuft(0.106)) * rng.uniform(0.902, 1.048, n)
        aim = (centers[ids] / starts[-1] - t) * (temporal - medial)
        self.fan = side * (np.deg2rad(fan + rng.uniform(-1.58, 1.58, n)))
        self.drift = np.deg2rad(tuft(4.8) + rng.uniform(-1.8, 1.8, n))
        # Bunch the shafts at the centre of each family but let their tips
        # split again. New short growth fills the interstices nearer the lid.
        self.gather = side * np.arctan2(aim, self.length)
        if lash_fan and upper:
            # Keep the broad sweep from duct to temple. Adjacent groups of
            # three to six shafts can otherwise converge into one dark tuft.
            # Blend their directions once in follicle order, retaining fine
            # variation within each layer and every root's individual curl.
            kernel = np.array([1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1]) / 36.0

            def spread(angle, retain):
                local = np.convolve(np.pad(angle, 5, mode="edge"), kernel, mode="valid")
                return local + retain * (angle - local)

            self.fan = spread(self.fan, 0.35)
            self.drift = spread(self.drift, 0.45)
            self.gather *= 0.25
        self.radius = (
            radius[:, None] * factor[:, None] ** 0.32 * (1 - 0.966 * np.linspace(0, 1, _STEPS + 1) ** 1.91)
        )
        self.pigment = (0.842 if upper else 0.736) + tuft(0.049) + rng.uniform(-0.039, 0.027, n)

        self.lift = self.exit = None
        if portrait_rng is not None:
            self._portrait(t, ids, portrait_rng)
            if not upper:
                # Measure the fold on the fitted head once. A face normal at
                # the root misses the steeper triangle immediately below it.
                root = np.einsum("ij,ijk->ik", self.weights, vertices[self.faces])
                below, bary = _anchors(vertices, triangles, root[:, :2] - [0.0, 0.0005])
                depth = np.einsum("ij,ij->i", bary, vertices[below, 2])
                slope = np.rad2deg(np.arctan2(depth - root[:, 2], 0.0005))
                fold = _ease((slope - 14.0) / 10.0)
                # Leave steep folds closer to horizontal. Under flatter skin
                # point the inner row away from the closing upper lid.
                medial = (1 - self.layer) * (1 - _ease(t / 0.14))
                self.exit = (8.4 + 3.6 * self.layer) * fold - 3.2 * medial * (1 - fold)

    def _portrait(self, t, ids, rng):
        """Shape the free shafts only. Orbit pins the original follicle triangles."""
        # A shared stiffness per tuft leaves uneven gaps between finer and
        # coarser families. Avoid drawing extra hairs or a solid liner.
        stiff = _ease((rng.random(ids[-1] + 1)[ids] - 0.23) / 0.69)
        if self.upper:
            # Sweep the outer lashes toward the temple. Limit the rise near
            # the first fifth of the shaft so the tips clear the brow roll.
            tail = _ease((t - 0.55) / 0.38)
            self.length *= 0.91 + 0.16 * stiff + 0.065 * tail
            self.fan += self.side * np.deg2rad(2.4 + 12.2 * tail)
            self.gather *= 0.58 + 0.64 * stiff
            self.lift = np.minimum(3.0 + 9.2 * stiff, np.maximum(0, 17 - self.angle - 0.20 * self.curl))
            # The brow roll projects furthest over the inner third. Keep the
            # tips farther forward under that overhang even when looking up.
            self.lift -= 3 * (1 - _ease((t - 0.30) / 0.20))
            self.angle -= 9.0 * tail
        else:
            # A steep lower fold can swallow a downward-facing root. Launch
            # the deeper layer 8 degrees closer to horizontal. Keep the upper
            # layer clear of the closing lid. Both recover their original curl.
            self.length *= 1.18 + 0.19 * stiff
            self.fan += self.side * np.deg2rad(-12.0 + 17.0 * _ease((t - 0.30) / 0.57))
            self.gather *= 0.4
            sweep = _ease((t - 0.30) / 0.42)
            self.lift = -46.5 - 7.5 * sweep + 8.0 * self.layer - self.angle
            # The inner rim runs under the leading edge of the upper lid at
            # peak closure. The shallow layer needs a slightly steeper exit.
            self.lift -= 2.5 * (1 - self.layer) * (1 - _ease(t / 0.25))
        u = np.linspace(0, 1, _STEPS + 1)
        root = np.minimum(self.radius[:, :1] * (1.36 if self.upper else 1.29), 85e-6)
        self.radius = root * (1.0 - 0.975 * u ** (1.88 + 1.36 * stiff[:, None]))
        if not self.upper:
            # The first lower follicles are inset from the tear duct. Fine
            # new growth softens the edge of the row. Scale each whole shaft
            # so the interpolated radius stays inside the original envelope.
            growth = _ease((t + 0.04 * stiff) / (0.46 + 0.04 * self.layer))
            self.radius *= (0.22 + 0.78 * growth)[:, None]
        self.pigment = np.minimum(self.pigment + 0.075, 1.0) - 0.06 * (1.0 - stiff)

    def curves(self, vertices, rotation, blink):
        xyz = np.einsum("ij,ijk->ik", self.weights, vertices[self.faces])
        root = xyz - 0.000046 * rotation[:, 2]
        t = (np.arange(_STEPS) + 0.5) / _STEPS
        fall = (28.5 if self.upper else 5.0) * blink
        bend = self.curl * (1 - (0.61 if self.upper else 0.14) * blink)
        pitch = np.deg2rad(self.angle[:, None] - fall + bend[:, None] * t**0.92)
        if self.lift is not None:
            if self.upper:
                # Release extra lift as the lid descends.
                pitch += np.deg2rad(self.lift[:, None] * (1 - blink) * (1 - t**2))
                pitch = np.minimum(pitch, np.deg2rad(89))
            else:
                pitch += np.deg2rad(self.lift[:, None] * (1 - _ease((t - 0.42) / 0.44)))
                pitch += np.deg2rad(self.exit[:, None] * (1 - _ease((t - 0.2) / 0.2)))
        fan = self.fan[:, None] * (0.88 + 0.242 * t) + self.drift[:, None] * np.sin(np.pi * t)
        fan += self.gather[:, None] * (1.46 + 1.17 * np.cos(np.pi * t) - 0.46 * t)
        v = np.stack((np.sin(fan) * np.cos(pitch), np.sin(pitch), np.cos(fan) * np.cos(pitch)), axis=-1)
        offsets = (self.length[:, None, None] / _STEPS) * v.cumsum(axis=1)
        return np.concatenate((root[:, None], root[:, None] + offsets @ rotation.T), axis=1)


class _Groom:
    """Cache the actual display triangle map once, evaluate it after every pose."""

    def __init__(self, rig, eyes, seed=630521, *, brow_fit=None, sockets=False, lash_fan=False):
        model = rig.source.actors["face"]
        self.detail = rig.face_subdivision
        slot = next(i for i, p in enumerate(model.parts) if p.name == "Face")
        triangles = self.detail.faces[self.detail.slots == slot]
        display = self.detail.evaluate(model.vertices)
        rng = np.random.default_rng(seed)
        # Draw tuft parameters independently so the later rows retain their roots.
        brush = np.random.default_rng(seed + 19) if getattr(eyes, "portrait", False) else None
        self.rows = [
            _Row(
                display,
                triangles,
                model.vertices[seam],
                side,
                i == 0,
                rng,
                sockets=sockets,
                lash_fan=lash_fan,
                portrait_rng=brush,
            )
            for side, pair in zip((-1, 1), eyes.seams)
            for i, seam in enumerate(pair)
        ]
        self.bind = eyes.bind
        if brow_fit is None:
            self.brows = _Brows(rig.source.actors["brows"], np.random.default_rng(seed + 7))
        else:
            from brow_fibres import BrowFibres

            self.brows = BrowFibres(rig.source, self.detail, brow_fit, seed=seed + 7)

    def positions(self, frame):
        eye = frame.poses["eyes"]
        rotation = (eye.joints["head"] @ self.bind)[:3, :3]
        display = self.detail.evaluate(frame.poses["face"].vertices)
        return np.concatenate([row.curves(display, rotation, eye.weights["blink"]) for row in self.rows])


def _material(bpy, name, level):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    hair = tree.nodes.new("ShaderNodeBsdfHairPrincipled")
    hair.parametrization = "MELANIN"
    if hasattr(hair, "model"):
        hair.model = "CHIANG"
    for key, value in [
        ("Melanin", level),
        ("Melanin Redness", 0.36),
        ("Roughness", 0.485),
        ("Radial Roughness", 0.51),
        ("Random Color", 0.065),
        ("Random Roughness", 0.115),
    ]:
        slot = hair.inputs.get(key)
        if slot is not None:
            slot.default_value = value
    if hair.inputs.get("Melanin") is not None:
        shift = tree.nodes.new("ShaderNodeAttribute")
        shift.attribute_name = "MiraTone"
        add = tree.nodes.new("ShaderNodeMath")
        add.operation = "ADD"
        add.inputs[0].default_value = level
        tree.links.new(shift.outputs["Fac"], add.inputs[1])
        tree.links.new(add.outputs[0], hair.inputs["Melanin"])
    tree.links.new(hair.outputs[0], out.inputs["Surface"])
    return mat


def _fibres(bpy, rig, name, radius, pigment, level, material=None):
    data = bpy.data.hair_curves.new(name)
    data.add_curves([radius.shape[1]] * len(radius))
    if hasattr(data, "set_types"):
        data.set_types(type="CATMULL_ROM")
    attr = data.attributes.get("radius") or data.attributes.new(name="radius", type="FLOAT", domain="POINT")
    attr.data.foreach_set("value", np.ascontiguousarray(radius, dtype="f").ravel())
    res = data.attributes.get("resolution") or data.attributes.new(
        name="resolution", type="INT", domain="CURVE"
    )
    res.data.foreach_set("value", np.full(len(radius), 3, dtype="i"))
    tone = data.attributes.new(name="MiraTone", type="FLOAT", domain="CURVE")
    tone.data.foreach_set("value", np.ascontiguousarray(pigment - level, dtype="f"))
    data.materials.append(material if material is not None else _material(bpy, name, level))
    obj = bpy.data.objects.new(name, data)
    rig.scene.collection.objects.link(obj)
    return obj


def _place(obj, xyz):
    data = obj.data
    coords = xyz[:, :, [0, 2, 1]] * [1, -1, 1]
    data.attributes["position"].data.foreach_set("vector", np.ascontiguousarray(coords, dtype="f").ravel())
    stroke = data.attributes.get("Hairstroke")
    if stroke is not None:
        # Brows move in world space. Regenerate the visible directions
        # after each lift and turn, including fractional shutter poses.
        from portrait_hair import _tangents

        offsets = np.arange(len(coords) + 1) * coords.shape[1]
        vectors = _tangents(coords.reshape(-1, 3), offsets)
        stroke.data.foreach_set("vector", vectors.ravel())
    if hasattr(data, "tag_positions_changed"):
        data.tag_positions_changed()
    data.update_tag()


class Lashes:
    """Place both sets in posed metres and retain their identity transforms."""

    def __init__(
        self, rig, eyes, *, seed=630521, material=None, brow_fit=None, sockets=False, lash_fan=False
    ):
        import bpy

        self.rig = rig
        self.groom = _Groom(rig, eyes, seed, brow_fit=brow_fit, sockets=sockets, lash_fan=lash_fan)
        radius = np.concatenate([row.radius for row in self.groom.rows])
        pigment = np.concatenate([row.pigment for row in self.groom.rows])
        self.obj = _fibres(bpy, rig, "Mira.Lashes", radius, pigment, 0.816, material)
        brow = self.groom.brows
        self.brows = _fibres(bpy, rig, "Mira.BrowFibres", brow.radius, brow.pigment, 0.73)
        self.apply()
        # Continue sampling the original morph tracks, hide only their shells.
        rig.objects["brows"].hide_render = True

    def apply(self):
        _place(self.obj, self.groom.positions(self.rig.current))
        _place(self.brows, self.groom.brows.positions(self.rig.current))
