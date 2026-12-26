#!/usr/bin/env python3
"""Build the Blackwater stage trim from the baked glazed Sable, in metres.

Run python3 build-stage-car.py after baking glazed-coupe.glb. The new
coachwork, interior and aero use the same chassis origin as the glazed coupe.
The four suspended wheel assemblies are animated separately by the shot.
"""
import json
import math
import struct
from pathlib import Path
from math import sin, cos, pi

here = Path(__file__).parent
source = (here / 'glazed-coupe.glb').read_bytes()
end = 20 + struct.unpack_from('<I', source, 12)[0]
g = json.loads(source[20:end])
data = source[end + 8:]
primitives = g['meshes'][0]['primitives']
materials = g['materials']

# Riffglass groups some accessories by shared finish. Verify those slots
# before selecting individual parts by their location on the chassis.
slots = {
    0: 'body', 1: 'glass', 7: 'exhaust', 11: '#a9241e', 12: '#f7c172',
    13: '#171a1e', 15: '#e9e1cb', 16: '#161d20', 17: '#a5a5a0', 18: '#e7caa0',
    19: '#151c21', 20: '#292929', 21: '#151c21', 30: '#828176', 32: '#5a4536',
}
for index, name in slots.items():
    if index >= len(materials) or materials[index]['name'] != name:
        raise ValueError(f'Expected {name} in slot {index}. Check the coupe material layout.')
if any(p['attributes'].get('POSITION') != 0 or p['attributes'].get('NORMAL') != 1 for p in primitives):
    raise ValueError('Expected the shared positions and normals from glazedHeritageBody.')



def read(index):
    accessor = g['accessors'][index]
    view = g['bufferViews'][accessor['bufferView']]
    offset = view['byteOffset']
    fmt = {5123: 'H', 5125: 'I', 5126: 'fff'}[accessor['componentType']]
    return list(struct.iter_unpack('<' + fmt, data[offset:offset + view['byteLength']]))


def finish(name, color, metal=0.1, rough=.4):
    def linear(c):
        v = c / 255
        return v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4
    rgb = [linear(c) for c in bytes.fromhex(color)]
    materials.append(dict(name=name, pbrMetallicRoughness=dict(
        baseColorFactor=rgb + [1], metallicFactor=metal, roughnessFactor=rough)))
    return len(materials) - 1


ink = finish('Charcoal enamel', '171c20', .22, .31)
black = finish('Recess', '090b0f', 0, .82)
silver = finish('Brushed alloy', 'ddd8c9', .56, .29)
bone = finish('Old ivory', 'f2e6cb', .09, .36)
red = finish('Reflector', 'aa1616', .31, .17)
mud = [finish('Shale', '584535', .04, .59), finish('Loam', '806549', .05, .51)]
positions, normals = read(0), read(1)
faces = {}
skin = []
# Remove the original raised door plaques, old lamp backing, stone guards and
# solid exhaust block. Some finishes are shared with the roof scoop and nose.
for prim in primitives:
    m = prim['material']
    if m in (7, 11, 12, 15, 16, 19, 20, 30, 32):
        continue
    ids = [j for j, in read(prim['indices'])]
    for a, b, c in zip(ids[::3], ids[1::3], ids[2::3]):
        _, y, z = positions[a]
        if (m == 18 and y < 1) or (m == 21 and abs(z) < 1 and y < 1):
            continue
        if m == 17 and z > 1:
            m2 = silver
        else:
            m2 = m
        faces.setdefault(m2, []).extend((a, b, c))
        if m == 0 and min(positions[i][0] for i in (a, b, c)) > .68:
            skin.append([positions[i] for i in (a, b, c)])

# Center the original die-cut SABLE script and seat it in the rear valance.
for i in set(faces[silver]):
    x, y, z = positions[i]
    positions[i] = (x + .16, y, z - .025)
# Mud flaps clear the back of the tyre, including suspension travel.
for i in set(faces[13]):
    x, y, z = positions[i]
    positions[i] = x, y + .032, z + .103


def polygon(m, points, outward):
    a, b, c = points[:3]
    u, v = [[j-i for i, j in zip(a, p)] for p in (b, c)]
    n = [u[1]*v[2] - u[2]*v[1], u[2]*v[0] - u[0]*v[2], u[0]*v[1] - u[1]*v[0]]
    mag = math.hypot(*n)
    if mag < 1e-10:
        return
    if sum(i*j for i, j in zip(n, outward)) < 0:
        points = points[::-1]
        mag *= -1
    idx = len(positions)
    positions.extend(points)
    normals.extend([tuple(k/mag for k in n)] * len(points))
    for i in range(1, len(points)-1):
        faces.setdefault(m, []).extend((idx, idx+i, idx+i+1))


rear = (0, 0, 1)


def panel(m, x, y, w, h, z, depth, cut=.004):
    """Chamfered rim, including returns to the body."""
    a, b = w/2, h/2
    cut = min(cut, a*.8, b*.8)
    ring = [(x+i, y+j, z) for i, j in [
        (-a+cut, -b), (a-cut, -b), (a, -b+cut), (a, b-cut),
        (a-cut, b), (-a+cut, b), (-a, b-cut), (-a, -b+cut)]]
    polygon(m, ring, rear)
    for p, q in zip(ring, ring[1:] + ring[:1]):
        polygon(m, [p, q, (*q[:2], z-depth), (*p[:2], z-depth)], (p[0]-x, p[1]-y, 0))


# Rear valance, seals and recessed registration, flanked by original LED arrays.
panel(ink, 0, .673, 1.603, .186, 2.069, .056, .038)
panel(black, 0, .677, .477, .152, 2.076, .009, .012)
panel(bone, 0, .677, .448, .118, 2.081, .006, .008)
panel(ink, 0, .806, 1.211, .093, 2.033, .011, .025)
panel(black, -.37, .427, .083, .071, 2.082, .046)
for d in (-1, 1):
    panel(17, d*.208, .677, .011, .011, 2.085, .005)
    panel(black, d*.588, .788, .008, .131, 2.035, .012)
    # Vertical prisms inside the red lens.
    for j in range(22):
        panel(red, d*(.281+j*.0225), .661, .009, .018, 2.107, .004, .001)

# A custom narrow block alphabet on a 4x6 grid. Front-facing plate reads left to right.
glyph = {
    'S': '400003434606', '0': '0040460600', '4': '000444 4046',
    'B': '0600404606 0343', 'L': '000646',
    'R': '0600404303 2346',
}
for i, ch in enumerate('RS04SBL'):
    for path in glyph[ch].split():
        pts = [(-.185 + .053*i + .00775*int(a) + (.011 if i>=2 else 0) +
                (.011 if i>=4 else 0), .712 - .0116*int(b))
               for a, b in zip(path[::2], path[1::2])]
        for (x, y), (u, v) in zip(pts, pts[1:]):
            length = math.hypot(u-x, v-y)
            dx, dy = (u-x)*.005/length, (v-y)*.005/length
            polygon(black, [(x-dx+dy, y-dy-dx, 2.083), (u+dx+dy, v+dy-dx, 2.083),
                            (u+dx-dy, v+dy+dx, 2.083), (x-dx-dy, y-dy+dx, 2.083)], rear)

# Twin rolled exhaust tips with dark bores.
for cx in (.492, .61):
    def circle(r, z):
        return [(cx+r*cos(i*pi/12), .426+r*sin(i*pi/12), z) for i in range(24)]
    polygon(black, circle(.042, 2.043), rear)
    for m, a, b in [(17, circle(.049, 2.018), circle(.049, 2.102)),
                  (silver, circle(.049, 2.102), circle(.042, 2.102)),
                  (black, circle(.042, 2.102), circle(.042, 2.043))]:
        for j in range(24):
            x, y, _ = a[j]
            out = (x-cx, y-.426, 1) if m!=black else (cx-x, .426-y, 0)
            polygon(m, [a[j-1], a[j], b[j], b[j-1]], out)


def width(z, y):
    """Project paint onto the actual triangulated door, preserving loft creases."""
    result = 0
    for (x1, y1, z1), (x2, y2, z2), (x3, y3, z3) in skin:
        det = (y2-y1)*(z3-z1) - (z2-z1)*(y3-y1)
        if abs(det) < 1e-10:
            continue
        a = ((y-y1)*(z3-z1)-(z-z1)*(y3-y1))/det
        b = ((z-z1)*(y2-y1)-(y-y1)*(z2-z1))/det
        if min(a, b, 1-a-b) >= -1e-6:
            result = max(result, x1+a*(x2-x1)+b*(x3-x1))
    return result


def side(m, coords, offset):
    pts = [(width(z, y)+offset, y, z) for z, y in coords]
    if min(x for x, y, z in pts) < .7:
        return
    for d in (-1, 1):
        polygon(m, [(d*x, y, z) for x, y, z in pts], (d, 0, 0))


for y, h, m in [(.477, .031, ink), (.513, .026, bone), (.538, .008, bone)]:
    for i in range(32):
        a = -.83+i*.052
        side(m, [(a, y-h/2), (a+.052, y-h/2), (a+.052, y+h/2), (a, y+h/2)], .002)
# Bridge the mirror pods to the door and seat the latches against the panel.
for d in (-1, 1):
    for y, z, w, h, x0, x1 in [(1.058, -.59, .073, .046, .682, .778), (.868, .78, .117, .025, .873, .903)]:
        panel(ink, d*(x0+x1)/2, y, x1-x0, h, z+w/2, w)
for z in (-.706, .688):
    for i in range(16):
        y = .456+.027*i
        side(black, [(z, y), (z+.006, y), (z+.006, y+.027), (z, y+.027)], .004)
# Concentric paint masks and slanted door numerals. Both doors read 04.
for j in range(48):
    def arc(i, r):
        return -.109+r*cos(i*pi/24), .695+r*sin(i*pi/24)
    for r, s, m in [(0, .1, bone), (.1, .124, bone), (.124, .143, bone), (.143, .159, bone), (.159, .168, ink), (.168, .177, bone)]:
        points = [arc(j, r), arc(j, s), arc(j+1, s)]
        side(m, points+([arc(j+1, r)] if r else []), .004)
for d in (-1, 1):
    for l, b, r, t in [(-.105, -.094, -.07, .094), (-.045, -.094, -.01, .094),
                    (-.07, .059, -.045, .094), (-.07, -.094, -.045, -.059),
                    (.016, -.036, .048, .094), (.048, -.036, .116, -.005), (.075, -.094, .106, .094)]:
        pts = []
        for u, v in ((l, b), (r, b), (r, t), (l, t)):
            z, y = -.109-d*(u+v*.14), .695+v
            pts.append((d*(width(z, y)+.008), y, z))
        polygon(ink, pts, (d, 0, 0))

# Flared arch lips bridge the outboard wheel shoulders and the original wells.
for axle in (-1.28, 1.28):
    for d in (-1, 1):
        if axle < 0:
            for z in (axle-.431, axle+.431):
                panel(ink, d*.946, .374, .192, .082, z+.034, .068)
        def edge(j, r, w):
            a = pi*j/60
            return d*w, .335+r*sin(a), axle+r*cos(a)

        for i in range(60):
            for m, r, s, x, t in [(0, .469, .43, .838, 1.012), (0, .43, .414, 1.012, 1.038),
                              (ink, .414, .394, 1.038, 1.038), (black, .394, .394, 1.038, .855)]:
                if axle > 0 and m == 0:
                    continue
                out = (d, sin((i+.5)*pi/60), cos((i+.5)*pi/60))
                if m == black:
                    out = tuple(-k for k in out)
                polygon(m, [edge(i, r, x), edge(i+1, r, x), edge(i+1, s, t), edge(i, s, t)], out)
                # Smooth along the arch and keep each rolled edge sharp.
                if m == 0:
                    for k in range(len(positions)-4, len(positions)):
                        _, y, z = positions[k]
                        norm = math.hypot(r-s, t-x)
                        radius = math.hypot(y-.335, z-axle)
                        normals[k] = (d*(r-s)/norm, (t-x)*(y-.335)/radius/norm,
                                      (t-x)*(z-axle)/radius/norm)
            # A recessed matte liner closes the wheel well beyond the tread.
            polygon(black, [edge(i, .394, .855), edge(i+1, .394, .855),
                            edge(i+1, .392, .701), edge(i, .392, .701)],
                    (0, -sin((i+.5)*pi/60), -cos((i+.5)*pi/60)))
            # A shallow matte back wall occludes the original painted wheel cut.
            polygon(black, [(d*.696, .335, axle), edge(i, .392, .701),
                            edge(i+1, .392, .701)], (d, 0, 0))

from aero import build_aero
build_aero(g, positions, normals, faces, materials, finish, polygon)

from finish import rear_finish
rear_finish(positions, normals, faces, materials, finish, polygon, panel, side, ink, black, mud, red)

from nose import build_nose
build_nose(positions, normals, faces, materials, finish, polygon)

from greenhouse import build_greenhouse
from pilot import build_pilot
build_greenhouse(positions, normals, faces, materials, finish, polygon)
build_pilot(positions, normals, faces, materials, finish, polygon)

# Write compact, shared position and normal buffers.
binary = bytearray()
g['accessors'] = []
g['bufferViews'] = []
primitives.clear()


def append(values, fmt, component, kind, target):
    index = len(g['accessors'])
    start = len(binary)
    for v in values:
        binary.extend(struct.pack('<'+fmt, *v))
    g['bufferViews'].append(dict(buffer=0, byteOffset=start, byteLength=len(binary)-start, target=target))
    g['accessors'].append(dict(bufferView=index, componentType=component, count=len(values), type=kind))
    binary.extend(b'\0'*(-len(binary)%4))
    return index


used = sorted({i for ids in faces.values() for i in ids})
remap = {old:new for new, old in enumerate(used)}
points = [positions[i] for i in used]
append(points, 'fff', 5126, 'VEC3', 34962)
g['accessors'][0].update(min=list(map(min, zip(*points))), max=list(map(max, zip(*points))))
append([normals[i] for i in used], 'fff', 5126, 'VEC3', 34962)
g['materials'] = []
for m, ids in faces.items():
    # A replacement panel can retire every triangle using a finish.
    if not ids:
        continue
    indices = append([(remap[i],) for i in ids], 'I', 5125, 'SCALAR', 34963)
    prim = dict(attributes=dict(POSITION=0, NORMAL=1), indices=indices, material=len(g['materials']))
    if 'extras' in materials[m]:
        prim['extras'] = materials[m]['extras']
    primitives.append(prim)
    g['materials'].append(materials[m])
g['buffers'] = [dict(byteLength=len(binary))]
js = json.dumps(g, separators=(',', ':'), allow_nan=False).encode()
js += b' '*(-len(js)%4)
out = struct.pack('<4sIII4s', b'glTF', 2, 28+len(js)+len(binary), len(js), b'JSON')
(here/'stage-car.glb').write_bytes(out+js+struct.pack('<I4s', len(binary), b'BIN\0')+binary)
print(len(used), 'vertices,', sum(map(len, faces.values()))//3, 'triangles')
