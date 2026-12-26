#!/usr/bin/env python3
"""Build original procedural fir meshes. Run with Python 3 and no dependencies."""

import json
import math
import random
import struct
from pathlib import Path


ROOT = Path(__file__).resolve().parent


def vector_add(a, b):
    return tuple(x + y for x, y in zip(a, b))


def vector_scale(a, scale):
    return tuple(value * scale for value in a)


def difference(a, b):
    return tuple(x - y for x, y in zip(a, b))


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def normal(a):
    return vector_scale(a, 1 / math.hypot(*a))


def linear(color):
    return tuple((x / 255 / 12.92 if x <= 10 else ((x / 255 + 0.055) / 1.055) ** 2.4) for x in color)


class Surface:
    def __init__(self):
        self.vertices = []
        self.normals = []
        self.colors = []

    def face(self, a, b, c, color, shades=(1, 1, 1)):
        area = cross(difference(b, a), difference(c, a))
        if math.hypot(*area) < 1e-9:
            return
        self.vertices.extend((a, b, c))
        self.normals.extend([normal(area)] * 3)
        self.colors.extend(linear(vector_scale(color, k)) for k in shades)

    def bark(self, line, sizes, sides, rng, pigment):
        # Reuse each flute along the trunk so its grain runs vertically.
        grain = [rng.uniform(0.68, 1.26) for _ in range(sides)]
        rings = []
        for i, (center, radius) in enumerate(zip(line, sizes)):
            axis = normal(difference(line[min(i + 1, len(line) - 1)], line[max(0, i - 1)]))
            across = normal(cross(axis, (0, 0, 1) if abs(axis[1]) > 0.85 else UP))
            along = cross(axis, across)
            ring = []
            for j in range(sides):
                a = math.tau * j / sides + 0.05 * i
                ray = offset((0, 0, 0), across, math.cos(a), along, math.sin(a))
                ring.append(vector_add(center, vector_scale(ray, radius * rng.uniform(0.92, 1.09))))
            rings.append(ring)
        for i, (low, high) in enumerate(zip(rings, rings[1:])):
            for j in range(sides):
                k = (j + 1) % sides
                tone = vector_scale(pigment, grain[j] * rng.uniform(0.87, 1.13))
                self.face(low[j], low[k], high[k], tone)
                self.face(low[j], high[k], high[j], tone)


UP = (0, 1, 0)


def offset(p, axis, x, flank, z, y=0):
    return (p[0] + axis[0]*x + flank[0]*z,
            p[1] + axis[1]*x + flank[1]*z + y,
            p[2] + axis[2]*x + flank[2]*z)


def trunk(y):
    return (0.066 * math.sin(y * 1.15) - y * 0.015, y, 0.055 * math.sin(y * 0.78) + 0.012 * y)


def along(points, t):
    # Interpolate on the actual branch segments to keep all shoots attached.
    index = min(int(t * (len(points) - 1)), len(points) - 2)
    a, b = points[index:index+2]
    return vector_add(a, vector_scale(difference(b, a), t * (len(points) - 1) - index))


def spray(mesh, start, end, width, pigment, rng, count, detailed):
    axis = difference(end, start)
    wing = normal(cross(UP, axis))
    loft = normal(cross(axis, wing))
    roll = rng.uniform(-0.86, 0.86)
    side = offset((0, 0, 0), wing, math.cos(roll), loft, math.sin(roll))

    # Thin folded leader follows gravity, then turns up at the bud.
    rib = width * (0.22 if detailed else 0.60)
    sag = rng.uniform(0.29, 0.73)
    bend = offset(start, axis, 0.53, loft, -width * sag)
    face = vector_add(bend, vector_scale(side, rib))
    back = vector_add(bend, vector_scale(side, -rib))
    mesh.face(start, face, back, pigment, (0.48, 0.77, 0.85))
    mesh.face(face, end, back, pigment, (0.77, 1.11, 0.85))

    # Feathered fans of lateral shoots. A cluster shares a direction of
    # growth, but individual tips vary in pitch, reach and shade.
    count -= 2
    fall = rng.uniform(-1.25, -0.38)
    advance = rng.uniform(0.17, 0.30)
    for j in range(count):
        t = (j + rng.random()) / count * 0.87
        sign = -1 if j % 2 else 1
        stem = along((start, bend, end), t)
        span = width * (1.12 - t * 0.53) * rng.uniform(0.74, 1.22)
        spread = rng.uniform(0.81, 1.51) * sign
        hang = fall + rng.uniform(-0.77, 0.87) + t * 0.61
        reach = advance * rng.uniform(0.65, 1.23) * (1 - 0.33 * t)
        tip = offset(stem, axis, reach, side, span * spread, span * hang)
        # Rotate each fan's narrow base around the shoot direction.
        direction = normal(difference(tip, stem))
        across = normal(cross(direction, loft))
        up = cross(across, direction)
        turn = rng.uniform(-1.48, 1.48)
        size = span * (0.34 if detailed else 0.90)
        base = offset(stem, across, size * math.cos(turn), up, size * math.sin(turn))
        tone = vector_scale(pigment, rng.uniform(0.78, 1.20) * (0.82 + 0.33 * t))
        mesh.face(stem, base, tip, tone, (0.60, 0.76, 1.27))


def fir(detailed):
    wood, foliage = Surface(), Surface()
    rng = random.Random(64768)
    heights = [0, 0.23, 0.71, 1.4, 2.4, 3.5, 4.4, 5.4, 6.5, 7.3, 8.2, 9.1]
    radii = [0.286, 0.205, 0.167, 0.149, 0.133, 0.125, 0.111, 0.088, 0.067, 0.048, 0.032, 0.003]
    centers = list(map(trunk, heights))
    wood.bark(centers, radii, 18 if detailed else 8, rng, (66, 56, 47))
    if detailed:
        for j in range(8):
            a = 0.7854 * j + rng.random() * 0.55
            ray = (math.cos(a), 0, math.sin(a))
            root = [trunk(rng.uniform(0.31, 0.62)), vector_add(trunk(0.14), vector_scale(ray, 0.23)),
                    vector_scale(ray, rng.uniform(0.31, 0.58))]
            wood.bark(root, [0.109, 0.081, 0.006], 6, rng, (65, 61, 44))

    # Independent streams keep each branch's position and extent identical
    # across detail levels, even when the near tree grows extra sprays.
    for i in range(96):
        r = random.Random(19381 + i)
        depth = i / 95
        y = 1.51 + depth * 7.49 + r.uniform(-0.115, 0.115)
        angle = i * 2.39996 + r.uniform(-0.54, 0.54)
        ray = (math.cos(angle), 0, math.sin(angle))
        flank = (-ray[2], 0, ray[0])
        reach = (0.12 + 2.24 * (1 - depth) ** 0.71) * r.uniform(0.63, 1.16)
        # Weathered low limbs are shorter on the exposed side.
        reach *= 1 - 0.13 * max(0, ray[0]) * max(0, 1 - 5 * depth)
        bend = r.uniform(-0.21, 0.17)
        incline = r.uniform(-0.21, 0.025) + 0.18 * depth ** 3
        sag = r.uniform(0.05, 0.17)

        ring = next(k for k in range(1, len(heights)) if heights[k] >= y)
        root = along(centers[ring-1:ring+1], (y - heights[ring-1]) / (heights[ring] - heights[ring-1]))

        def point(t):
            return offset(root, ray, reach * t, flank, reach * bend * t*t,
                          reach * (incline * t - sag * math.sin(t * math.pi)))

        spine = [point(k / 3) for k in range(4)]
        if detailed:
            size = reach * 0.014 + 0.003
            wood.bark(spine, [size, size * 0.72, size * 0.39, 0.001], 4, rng, (57, 48, 39))
        else:
            # Narrow tapered spine linking the outermost sprays.
            a, b, c, d = spine
            left = vector_add(b, vector_scale(UP, 0.023 * reach))
            right = vector_add(b, vector_scale(UP, -0.023 * reach))
            top = vector_add(c, vector_scale(UP, 0.012 * reach))
            bottom = vector_add(c, vector_scale(UP, -0.012 * reach))
            wood.face(a, left, right, (42, 47, 33))
            wood.face(left, right, top, (41, 52, 35))
            wood.face(right, top, bottom, (41, 52, 35))
            wood.face(top, bottom, d, (43, 58, 36))

        hue = r.uniform(-1, 1)
        green = (50 + 8 * hue, 79 + 3 * hue, 53 - 10 * hue)
        exposure = r.uniform(0.82, 1.14) * (0.84 + depth * 0.24)
        # Spend more triangles on long, low boughs viewed against sky.
        level = i // 32
        sprays = (14, 11, 8)[level] if detailed else (8, 7, 6)[level]
        for j in range(sprays):
            t = 0.80 if j == 5 else 0.125 + (j % 5 + j // 5 * 0.36) * 0.155
            t += r.uniform(-0.062, 0.062)
            length = reach * (0.49 - 0.29 * t) * r.uniform(0.77, 1.23)
            spread = 0 if j == 5 else (1 if j % 2 else -1) * r.uniform(0.47, 0.96)
            lift = r.uniform(-0.67, 0.02) + 0.26 * t*t + depth * 0.18
            start = along(spine, t)
            end = offset(start, ray, length * (1 - 0.52 * abs(spread)), flank,
                         length * spread, length * lift)
            if j == 5:
                end = along(spine, 1.06)
            width = (0.087 + 0.036 * reach) * (1 - 0.36 * t) * r.uniform(0.93, 1.21)
            tint = vector_scale(green, exposure * (0.76 + 0.38 * t) * r.uniform(0.86, 1.14))
            count = (30, 18, 11)[level] if detailed else (6, 5, 5)[level]
            # The tips read in silhouette, while inner shoots overlap.
            if not detailed:
                count += 3 if j == 5 else -1 if j < 3 else 0
            spray(foliage, start, end, width * (1 if detailed else 1.20), tint, rng, count, detailed)
    return wood, foliage


def save_glb(name, surfaces):
    payload = bytearray()
    views = []
    accessors = []
    primitives = []
    for mat, surface in enumerate(surfaces):
        attrs = {}
        for name_key, values in [('POSITION', surface.vertices), ('NORMAL', surface.normals), ('COLOR_0', surface.colors)]:
            # Interpolation receives normalized colors and full positions and normals.
            color = name_key == 'COLOR_0'
            view = len(views)
            length = len(values) * (4 if color else 12)
            views.append({'buffer': 0, 'byteOffset': len(payload), 'byteLength': length, 'target': 34962})
            if color:
                payload.extend(bytes(round(n * 255) for value in values for n in (*value, 1)))
            else:
                for value in values:
                    payload.extend(struct.pack('<3f', *value))
            while len(payload) % 4:
                payload.append(0)
            row = {'bufferView': view, 'componentType': 5121 if color else 5126,
                   'count': len(values), 'type': 'VEC4' if color else 'VEC3'}
            if color:
                row['normalized'] = True
            if name_key == 'POSITION':
                row['min'] = [min(axis) for axis in zip(*values)]
                row['max'] = [max(axis) for axis in zip(*values)]
            attrs[name_key] = len(accessors)
            accessors.append(row)
        primitives.append({'attributes': attrs, 'material': mat})
    document = {
        'asset': {'version': '2.0', 'generator': 'Riffglass Blackwater original procedural fir'},
        'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0, 'name': name}],
        'meshes': [{'primitives': primitives}], 'buffers': [{'byteLength': len(payload)}],
        'bufferViews': views, 'accessors': accessors,
        'materials': [
            {'name': 'bark', 'doubleSided': True, 'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': 0.97}},
            {'name': 'needles', 'doubleSided': True, 'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': 0.83}},
        ],
    }
    data = bytearray(json.dumps(document, separators=(',', ':')).encode('ascii'))
    while len(data) % 4:
        data.append(0x20)
    target = ROOT / f'{name}.glb'
    target.write_bytes(struct.pack('<4sII', b'glTF', 2, 28 + len(data) + len(payload))
                       + struct.pack('<I4s', len(data), b'JSON') + data
                       + struct.pack('<I4s', len(payload), b'BIN\0') + payload)
    print(f'{target.name}: {sum(len(part.vertices) // 3 for part in surfaces):,} triangles, {target.stat().st_size:,} bytes')


if __name__ == '__main__':
    save_glb('fir', fir(True))
    save_glb('fir-distant', fir(False))
