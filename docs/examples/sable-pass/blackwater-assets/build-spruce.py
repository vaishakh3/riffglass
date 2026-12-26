#!/usr/bin/env python3
"""Build original procedural spruce meshes. Run with Python 3 and no dependencies."""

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

    def triangle(self, a, b, c, color):
        area = cross(difference(b, a), difference(c, a))
        if math.hypot(*area) < 1e-9:
            return
        self.vertices.extend((a, b, c))
        self.normals.extend([normal(area)] * 3)
        self.colors.extend([linear(color)] * 3)

    def tube(self, points, radii, sides, rng, pigment):
        rings = []
        for i, (point, radius) in enumerate(zip(points, radii)):
            axis = normal(difference(points[min(i + 1, len(points) - 1)], points[max(0, i - 1)]))
            side = normal(cross(axis, (1, 0, 0) if abs(axis[0]) < 0.85 else (0, 0, 1)))
            across = cross(axis, side)
            ring = []
            for j in range(sides):
                angle = math.tau * j / sides
                local = vector_add(vector_scale(side, math.cos(angle)), vector_scale(across, math.sin(angle)))
                ring.append(vector_add(point, vector_scale(local, radius * (0.83 + rng.random() * 0.31))))
            rings.append(ring)
        for i, (near, far) in enumerate(zip(rings, rings[1:])):
            for j in range(sides):
                k = (j + 1) % sides
                color = tuple(round(value * rng.uniform(0.70, 1.22)) for value in pigment)
                self.triangle(near[j], near[k], far[k], color)
                self.triangle(near[j], far[k], far[j], color)

    def needles(self, start, end, width, teeth, rng, pigment):
        axis = difference(end, start)
        wing = normal(cross((0, 1, 0), axis))
        loft = normal(cross(axis, wing))
        levels = [0, 0.14] + [j / (teeth * 2 + 1) for j in range(1, teeth * 2 + 1)] + [1]
        levels = sorted(set(levels))
        for turn in (0.0, 1.18):
            side = vector_add(vector_scale(wing, math.cos(turn)), vector_scale(loft, math.sin(turn)))
            spine = []
            edges = []
            for i, t in enumerate(levels):
                along = vector_add(start, vector_scale(axis, t))
                along = vector_add(along, vector_scale(loft, width * 0.85 * math.sin(math.pi * t)))
                taper = math.sin(math.pi * t) ** 0.72 * (1.18 - t * 0.48)
                serration = 0.37 if i % 2 == 0 else rng.uniform(0.75, 1.17)
                span = width * taper * serration
                spine.append(along)
                edges.append((vector_add(along, vector_scale(side, -span)),
                              vector_add(along, vector_scale(side, span * rng.uniform(0.70, 1.15)))))
            for i, (a, b) in enumerate(zip(spine, spine[1:])):
                green = rng.uniform(0.78, 1.22) * (0.83 + i / len(spine) * 0.25)
                color = tuple(round(value * green) for value in pigment)
                left0, right0 = edges[i]
                left1, right1 = edges[i + 1]
                self.triangle(a, b, left0, color)
                self.triangle(b, left1, left0, color)
                self.triangle(a, right0, b, color)
                self.triangle(b, right0, right1, color)


def spruce(seed, detailed):
    rng = random.Random(seed)
    wood, foliage = Surface(), Surface()
    height = 9.1
    trunk = [(0, 0, 0), (0.04, 0.42, 0.015), (0.025, 1.45, 0.03), (-0.082, 2.66, 0.06),
             (-0.13, 4.58, 0.05), (-0.05, 6.14, -0.08), (0.035, 7.46, -0.09), (0.116, height, -0.16)]
    wood.tube(trunk, (0.26, 0.174, 0.131, 0.104, 0.079, 0.052, 0.030, 0.0023),
              11 if detailed else 7, rng, (79, 61, 45))
    count = 39 if detailed else 25
    for i in range(count):
        depth = i / (count - 1)
        y = 0.74 + depth * 8.04 + rng.uniform(-0.13, 0.13)
        azimuth = i * 2.39996 + rng.uniform(-0.45, 0.45)
        ground = (math.cos(azimuth), 0, math.sin(azimuth))
        crosswise = (-ground[2], 0, ground[0])
        spread = (2.56 * (1 - depth) ** 0.96 + 0.17) * rng.uniform(0.67, 1.14)
        root = (0.015 - math.sin(y * 0.48) * 0.075, y, -y * 0.012)
        side = rng.uniform(-0.31, 0.22)
        tip = vector_add(root, vector_add(vector_scale(ground, spread), (0, spread * side, 0)))
        middle = vector_add(root, vector_add(vector_scale(ground, spread * 0.54), (0, -0.18 * spread, 0)))
        if detailed or i % 3 == 0:
            branch = spread * 0.038
            wood.tube([root, middle, tip], [branch, branch * 0.50, 0.0012], 5, rng, (75, 53, 40))
        count_twigs = 7 if detailed else 4
        for twig in range(count_twigs):
            t = (twig + 1) / count_twigs
            sign = -1 if twig % 2 else 1
            height_sweep = -0.20 * math.sin(math.pi * t) + side * t
            start = vector_add(root, vector_add(vector_scale(ground, spread * (0.14 + 0.70 * t)), (0, spread * height_sweep, 0)))
            reach = spread * (0.45 * (1 - 0.40 * t) + 0.11) * rng.uniform(0.77, 1.20)
            reach_up = spread * rng.uniform(-0.18, 0.21)
            offset = vector_add(vector_scale(ground, reach * rng.uniform(0.41, 0.96)),
                                vector_scale(crosswise, sign * reach * (0.72 - t * 0.42)))
            end = vector_add(start, vector_add(offset, (0, reach_up, 0)))
            tint = rng.uniform(0.75, 1.16) + depth * 0.11
            pigment = (round(52 * tint), round(75 * tint), round(39 * tint))
            foliage.needles(start, end, (0.15 + 0.13 * (1 - t)) * (0.50 + spread / 2.75),
                            5 if detailed else 2, rng, pigment)
        if detailed and y < 4.7 and i % 3 == 0:
            endpoint = vector_add(tip, (0, -spread * 0.19, 0))
            foliage.needles(middle, endpoint, spread * 0.105, 4, rng, (45, 59, 33))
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
        'asset': {'version': '2.0', 'generator': 'Riffglass Blackwater original procedural spruce'},
        'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0, 'name': name}],
        'meshes': [{'primitives': primitives}], 'buffers': [{'byteLength': len(payload)}],
        'bufferViews': views, 'accessors': accessors,
        'materials': [
            {'name': 'bark', 'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': 0.97}},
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


save_glb('spruce', spruce(42721, True))
save_glb('spruce-distant', spruce(62572, False))
