#!/usr/bin/env python3
"""Generate stage-wheel.glb from millimetre profiles. The spin axis is X.

Warm white magnesium wheels have a machined lip and ceramic enamel faces.
The shot uses the same mesh for all four corners. Both sides have a finished
face and share a single cross-drilled rotor, barrel and tyre carcass.
"""
import json
import struct
from math import cos, sin, tau, hypot
from pathlib import Path

vertices = {}
faces = {}
materials = []


def finish(name, color, metallic, roughness):
    def linear(c):
        v = c / 255
        return v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4
    materials.append(dict(name=name, pbrMetallicRoughness=dict(
        baseColorFactor=[linear(c) for c in bytes.fromhex(color)] + [1],
        metallicFactor=metallic, roughnessFactor=roughness)))
    return len(materials) - 1


rubber = finish('Sidewall', '242628', 0, .71)
groove = finish('Channels', '111314', 0, .86)
tread = finish('Wet tread', '2a2927', 0, .56)
raised = finish('Mould marks', '474642', 0, .7)
alloy = finish('Satin aluminium', 'fff7e5', .18, .28)
lip = finish('Diamond cut', 'fbf5e8', .78, .21)
cast = finish('Cast returns', 'a29f99', .31, .4)
iron = finish('Brake track', '696767', .76, .41)
bell = finish('Graphite', '383b40', .63, .44)
bore = finish('Shadow', '0f1012', .15, .67)
gold = finish('Anodised bronze', 'd49947', .62, .28)
paint = finish('Inspection paint', 'ffc128', .02, .46)


ivory = finish('Vector', 'fff9e8', 0, .49)
cyan = finish('Timing', '29d4e2', .11, .37)
red = finish('Fixings', 'f03d1d', .29, .26)
navy = finish('Enamel', '10213a', .22, .27)


def unit(v):
    length = hypot(*v)
    return tuple(x / length for x in v)


def polar(x, r, a, t=0):
    return x, r*cos(a)-t*sin(a), r*sin(a)+t*cos(a)


def face(material, points, outward, normals=None):
    p, q, r = points[:3]
    a, b, c = [j-i for i, j in zip(p, q)]
    d, e, f = [j-i for i, j in zip(p, r)]
    n = unit((b*f-c*e, c*d-a*f, a*e-b*d))
    reverse = sum(i*j for i, j in zip(n, outward)) < 0
    if reverse:
        n = tuple(-k for k in n)
    ids = []
    for point, normal in zip(points, normals or [n]*len(points)):
        key = tuple(round(x/1000, 8) for x in point) + tuple(round(x, 7) for x in normal)
        ids.append(vertices.setdefault(key, len(vertices)))
    if reverse:
        ids.reverse()
    for i in range(2, len(ids)):
        faces.setdefault(material, []).extend([ids[0], ids[i-1], ids[i]])


def lathe(side, profile, count=80, offset=(0, 0), smooth=True, flip=False):
    """Material on each station covers the strip up to the next station."""
    edges = [unit((s-r, x-y)) for (x, r, _), (y, s, _) in zip(profile, profile[1:])]

    if flip:
        edges = [(-x, -y) for x, y in edges]

    def blend(i, j):
        u = edges[i]
        if smooth and 0 <= j < len(edges):
            v = edges[j]
            if sum(a*b for a, b in zip(u, v)) > .63:
                return unit((u[0]+v[0], u[1]+v[1]))
        return u

    for i, (nx, nr) in enumerate(edges):
        x, r, m = profile[i]
        y, s, _ = profile[i+1]
        for j in range(count):
            a, b = tau*j/count, tau*(j+1)/count
            points, normals = [], []
            for depth, radius, angle, k in [(x,r,a,-1), (y,s,a,1), (y,s,b,1), (x,r,b,-1)]:
                if not radius and angle == b:
                    continue
                px, py, pz = polar(side*depth, radius, angle)
                points.append((px, py+offset[0], pz+offset[1]))
                u, v = blend(i, i+k)
                normals.append(polar(side*u, v, angle))
            face(m, points, polar(side*nx, nr, (a+b)/2), normals if smooth else None)


def casing(side):
    lathe(side, [
        (99,205,rubber), (105,219,rubber), (114,235,rubber),
        (116,240,raised), (118,242,rubber), (117,244,rubber),
        (118.5,257,rubber), (119,274,rubber), (118.5,289,rubber),
        (117,298,raised), (118,300,rubber), (116,302,rubber),
        (113,311,rubber), (106,319,groove), (96,324,groove),
        (80,326,groove), (46,327,groove), (0,327,None)])
    lettering(side)
    for i in range(60):
        a = tau*i/60
        if abs(cos(a)) > .75:
            continue
        for j in range(2 if i % 5 == 0 else 1):
            h = a + j*.017
            face(raised, [polar(side*x, r, h+t) for x,r,t in
                          [(120,282,0),(120,282,.009),(118.8,295,.034),(118.8,295,.025)]],
                 (side,0,0))
    for m, a, radius in [(red, .87, 6), (paint, .927, 4), (cyan, -1.97, 5)]:
        face(m, [polar(120*side, 260+radius*cos(j*tau/12), a, radius*sin(j*tau/12))
                 for j in range(12)], (side,0,0))
    for j in range(3):
        a = 1.42 + .062*j
        face(paint, [polar(120*side,r,a+t) for r,t in
                     [(247,0),(247,.045),(288,.107),(288,.062)]], (side,0,0))


# Convex strokes of our slanted race lettering, on a 9 by 10 grid. Only
# advance varies with the side. Both tyre faces read left to right.
glyphs = {
    'V': [[(0,10),(2.8,10),(4.5,2.92),(4.5,0),(3.1,0)],[(6.2,10),(9,10),(5.9,0),(4.5,0),(4.5,2.92)]],
    'E': [[(0,0),(2.6,0),(2.6,10),(0,10)],[(2.6,0),(9,0),(9,2.2),(2.6,2.2)],
          [(2.6,4),(7.8,4),(7.8,6),(2.6,6)],[(2.6,7.8),(9,7.8),(9,10),(2.6,10)]],
    'T': [[(0,7.6),(9,7.6),(9,10),(0,10)],[(3,0),(6,0),(6,7.6),(3,7.6)]],
    'R': [[(0,0),(2.7,0),(2.7,10),(0,10)],[(2.7,7.8),(6.3,7.8),(9,8.3),(7.3,10),(2.7,10)],
          [(6.3,6),(9,5.5),(9,8.3),(6.3,7.8)],[(2.7,3.8),(7.3,3.8),(9,5.5),(6.3,6),(2.7,6)],
          [(3.5,3.8),(6.6,3.8),(9.3,0),(6.1,0)]],
    '4': [[(0,3),(2.6,3),(2.6,10),(0,10)],[(2.6,3),(6.3,3),(6.3,5.3),(2.6,5.3)],
          [(6.3,0),(9,0),(9,10),(6.3,10)]],
}
glyphs['C'] = [
    [(0,1.8),(2.6,2.3),(2.6,7.7),(0,8.2)],
    [(0,8.2),(2.6,7.7),(6.4,7.7),(9,8.2),(7.2,10),(1.8,10)],
    [(0,1.8),(1.8,0),(7.2,0),(9,1.8),(6.4,2.3),(2.6,2.3)]]
glyphs['O'] = glyphs['C'] + [[(6.4,2.3),(9,1.8),(9,8.2),(6.4,7.7)]]
glyphs['C'] += [[(6.4,6.5),(9,6.5),(9,8.2),(6.4,7.7)],[(6.4,2.3),(9,1.8),(9,3.5),(6.4,3.5)]]


def lettering(side):
    for a in (0, tau/2):
        def mark(m, start, points):
            face(m, [polar(side*120, 248+4*y, a-side*(start+4*x+.86*y)/268)
                     for x, y in points], (side,0,0))
        for i, c in enumerate('VECTOR'):
            for stroke in glyphs[c]:
                mark(ivory, i*42-127, stroke)
        for i, color in enumerate((cyan, paint, red)):
            mark(color, -177+i*15, [(0,0),(2.8,0),(4,10),(1.2,10)])
        mark(paint, 134, [(0,0),(2.2,0),(4.5,10),(2.3,10)])
        for stroke in glyphs['R']:
            mark(paint, 158, stroke)


def hardware(side):
    # Two unequal runs of zinc clips curl over the barrel lip.
    for start, count in [(-.43,3),(2.67,2)]:
        for j in range(count):
            a = start + j*.078
            def row(x,r):
                return [polar(side*x,r,a+t) for t in (-.036,.036)]
            for lo, hi, m, dx, dr in [(row(104,204),row(109,208),iron,1,-1),
                                      (row(109,208),row(109,218),cast,1,0),
                                      (row(109,218),row(102,220),iron,1,1)]:
                face(m, lo+hi[::-1], polar(side*dx,dr,a))
                for k in (0,1):
                    face(iron,[lo[k],hi[k],(side*101,*hi[k][1:]),(side*101,*lo[k][1:])],
                         polar(0,0,a,2*k-1))

    # Numbered dust cap and five torque witnesses.
    for i, char in enumerate('O4'):
        for stroke in glyphs[char]:
            face(ivory, [(side*89,1.7*(y-5),-side*(1.7*(x-10)+i*18)) for x,y in stroke],
                 (side,0,0))
    for j in range(5):
        a = tau*j/5
        face(paint, [polar(side*98.2,r,a,t) for r,t in
                     [(53.5,-1.3),(56.7,-1.3),(56.7,1.3),(53.5,1.3)]], (side,0,0))


def block(side, a, shoulder):
    # Clipped corners and tapered returns leave open channels even at the roots.
    def contour(inset, height):
        result = []
        for u, v in [(-1,-.6),(-.73,-1),(1,-1),(1,.57),(.76,1),(-1,1)]:
            x = (82 if shoulder else 27) + u*((27 if shoulder else 25)-inset)
            t = v*(17.1-inset) + u*(6 if shoulder else 11)
            r = 335 - max(x-42,0)*.045 - max(x-87,0)*.26
            result.append(polar(side*x, r+height, a+t/335))
        return result

    base, edge, top = contour(0,-13), contour(1,-1.6), contour(2.6,0)
    center = tuple(sum(axis)/6 for axis in zip(*base))
    face(tread, top, polar(0,1,a))
    for lower, upper, m in [(base,edge,rubber), (edge,top,tread)]:
        for i in range(6):
            away = tuple((x+y)/2-z for x,y,z in zip(lower[i-1],lower[i],center))
            face(m, [lower[i-1],lower[i],upper[i],upper[i-1]], away)


def rim(side):
    hardware(side)
    lathe(side, [
        (0,188,bell), (62,188,cast), (76,191,alloy), (94,193,alloy),
        (101,198,lip), (104,201,alloy), (104,206,cast), (102,208,cast),
        (102,210,lip), (107,212,lip), (107,216,alloy), (104,219,cast),
        (96,219,None)])
    lathe(side, [
        (24,65,cast),
        (57,68,alloy), (72,72,alloy), (79,69,alloy), (83,63,alloy),
        (83,33,lip), (85,30,bell), (85,26,red), (88,24,navy),
        (88,20,cyan), (88,19,navy), (88,0,None)], 50, flip=True)
    for i in range(5):
        a = tau*i/5
        offset = polar(0,49,a)[1:]
        lathe(side, [(82,15,cast),(84,14,bore),(84,9,bore),
                     (85,0,None)], 12, offset, flip=True)
        lathe(side, [(83,10,red),(95,10,gold),(98,8,red),
                     (98,5,bore),(96,4,bore),(96,0,None)], 6, offset, smooth=False, flip=True)
        for direction in [-1, 1]:
            # Paired forged spokes split from a shared root and flare into the rim.
            rings = []
            for r, spread, x, w in [(61,10,78,13),(84,15,85,12),(142,28,100,9),
                                     (175,38,102,11),(199,46,98,16)]:
                rings.append([polar(side*depth,r,a+tau/10,direction*spread+t)
                              for depth,t in [(x-24,-w-3),(x-3,-w),(x,-w+3),
                                              (x,w-3),(x-3,w),(x-24,w+3)]])
            for lo, hi in zip(rings, rings[1:]):
                for j, (m, dx, dt) in enumerate([(cast,0,-1),(lip,1,-1),(alloy,1,0),
                                                  (lip,1,1),(cast,0,1),(cast,-1,0)]):
                    k = (j+1)%6
                    face(m, [lo[j],lo[k],hi[k],hi[j]], polar(side*dx,0,a+tau/10,dt))


def rotor():
    # Each polar cell is triangulated around a real through-hole. The two
    # swept rows meet at radius 135; the shaded inner walls span both faces.
    for side in (-1,1):
        lathe(side, [(27,0,bell),(27,42,bell),(29,74,bell),(26,86,cast),
                     (15,94,iron),(15,111,None)], 48)
        lathe(side, [(15,158,iron),(15,163,cast),(13,165,bell),(0,165,None)],48)
    for i in range(24):
        a = i*tau/24
        for lo, hi, shift in [(111,135,-3),(135,158,3)]:
            r = (lo+hi)/2
            cell = [polar(15,rad,a+t*tau/48) for rad,t in
                    [(hi,0),(hi,1),(r,1),(lo,1),(lo,0),(lo,-1),(r,-1),(hi,-1)]]
            hole = [polar(15,r+3.8*cos(j*tau/8),a,shift+3.8*sin(j*tau/8)) for j in range(8)]
            back = [(-x,y,z) for x,y,z in hole]
            for j in range(8):
                strip = [cell[j-1],cell[j],hole[j],hole[j-1]]
                face(iron, strip, (1,0,0))
                face(iron, [(-x,y,z) for x,y,z in strip], (-1,0,0))
                v = (j-.5)*tau/8
                face(bore, [hole[j-1],hole[j],back[j],back[j-1]], polar(0,-cos(v),a,-sin(v)))


def write():
    binary = bytearray()
    views, accessors, primitives = [], [], []

    def append(data, indices=False):
        start = len(binary)
        for row in data:
            binary.extend(struct.pack('<H', row) if indices else struct.pack('<fff', *row))
        views.append(dict(buffer=0, byteOffset=start, byteLength=len(binary)-start,
                          target=34963 if indices else 34962))
        binary.extend(b'\0'*(-len(binary)%4))
        accessors.append(dict(bufferView=len(views)-1, componentType=5123 if indices else 5126,
                              count=len(data), type='SCALAR' if indices else 'VEC3'))
        return len(accessors)-1

    positions = [v[:3] for v in vertices]
    append(positions)
    accessors[0].update(min=list(map(min,zip(*positions))), max=list(map(max,zip(*positions))))
    append([v[3:] for v in vertices])
    # Preserve the original primitive order. Riffglass uses the slot as
    # a fallback part key when a finish has spaces in its name.
    original = [rubber, raised, groove, paint, bell, cast, alloy, lip, gold, bore, tread, iron]
    for m in original + [ivory, cyan, red, navy]:
        ids = faces[m]
        primitives.append(dict(attributes=dict(POSITION=0, NORMAL=1), material=m, indices=append(ids,True)))
    gltf = dict(asset=dict(version='2.0', generator='Sable stage wheel'), scene=0,
                scenes=[dict(nodes=[0])], nodes=[dict(mesh=0, name='Stage wheel')],
                meshes=[dict(primitives=primitives)], materials=materials, accessors=accessors,
                bufferViews=views, buffers=[dict(byteLength=len(binary))])
    js = json.dumps(gltf,separators=(',', ':'),allow_nan=False).encode()
    js += b' '*(-len(js)%4)
    header = struct.pack('<4sIII4s', b'glTF',2,28+len(js)+len(binary),len(js),b'JSON')
    Path(__file__).with_name('stage-wheel.glb').write_bytes(
        header+js+struct.pack('<I4s',len(binary),b'BIN\0')+binary)
    print(len(vertices), 'vertices,', sum(map(len,faces.values()))//3, 'triangles')


if __name__ == '__main__':
    for side in (-1, 1):
        casing(side)
        rim(side)
        for j in range(52):
            angle = (j+side*.15)*tau/52
            block(side, angle, False)
            block(side, angle+tau/104, True)
    rotor()
    write()
