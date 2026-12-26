"""Blackwater rear deck, inverted aerofoil and machined mounts, in metres."""
from math import cos, sin, pi, hypot


def build_aero(g, positions, normals, faces, materials, finish, polygon):
    # Only the aero uprights and endplates use this finish high at the rear.
    faces.pop(6, None)
    faces.pop(29, None)
    trim = faces[21]
    faces[21] = [i for tri in zip(trim[::3], trim[1::3], trim[2::3])
                 if not all(positions[k][1] > .96 and positions[k][2] > 1.7 for k in tri)
                 for i in tri]
    carbon = finish('Graphite laminate', '242729', .28, .28)
    alloy = finish('Hard anodised mounts', '3c4143', .64, .32)
    seal = finish('Black rubber gasket', '101315', .04, .63)
    fastener = finish('Titanium fasteners', '97938a', .82, .31)

    def unit(v):
        r = hypot(*v)
        return tuple(q / r for q in v)

    def delta(a, b):
        return tuple(u-v for u, v in zip(a, b))

    def cross(a, b):
        x, y, z = a
        u, v, w = b
        return (y*w-z*v, z*u-x*w, x*v-y*u)

    # The original boolean wheel-cut leaves duplicated vertices at the loft
    # stations. Give the shoulder a common superellipse normal at each copy,
    # keeping the vertical lamp panel's sharp break at the back of the car.
    for i in set(faces[0]):
        x, y, z = positions[i]
        if z < 1.265 or z > 2.026 or y < .748 or abs(x) > .947:
            continue
        if z > 2.024 and normals[i][2] > .997:
            continue
        r = min(1, max(0, (z - 1.27) / .57))
        t = min(1, max(0, (z - 1.84) / .185))
        w = .94 - .025*r - .095*t
        h = .305 - .015*r - .045*t
        center = .68 - .01*r - .036*t
        a = (x/w) * abs(x/w)**(4-r) / w
        b = max(0, (y-center)/h)**(5-r) / h
        tilt = .035 + .095*r*r + .53*t
        normals[i] = unit((a, b, tilt*hypot(a, b)))

    def skin(mat, rows, invert=False):
        """Smooth open spanwise loft with normals from both parametric tangents."""
        first = len(positions)
        n = len(rows[0])
        indices = faces.setdefault(mat, [])
        for i, row in enumerate(rows):
            for j, point in enumerate(row):
                ds = delta(rows[min(len(rows)-1, i+1)][j], rows[max(0, i-1)][j])
                dt = delta(row[min(n-1, j+1)], row[max(0, j-1)])
                normal = cross(ds, dt) if invert else cross(dt, ds)
                positions.append(point)
                normals.append(unit(normal))
                if i and j:
                    k = first+i*n+j
                    group = [k-n-1, k-n, k, k-n-1, k, k-1]
                    indices.extend(group[::-1] if invert else group)

    # The deck rises gently from the lower window seal. The small return
    # underneath the lip rolls back inside the tail instead of ending square.
    deck = [
        (1.61, .958), (1.685, .979), (1.754, .982), (1.843, .987),
        (1.930, .998), (1.966, 1.003), (1.986, 1.002), (1.999, .994),
        (2.006, .978), (2.017, .948), (2.027, .915), (2.032, .892),
        (2.032, .877), (2.029, .867), (2.019, .861),
    ]

    def deck_point(s, z, y):
        # The shoulders taper inside the painted quarter panels at the tips.
        edge = abs(s)**4
        return (.827*s, y-.026*s*s-.088*edge, z-.102*edge)

    stations = [i/24 for i in range(-24, 25)]
    skin(0, [[deck_point(s, z, y) for z, y in deck] for s in stations])
    lip = [(1.931, .997), (1.968, 1.007), (1.998, 1.013), (2.006, 1.011),
           (2.009, 1.005), (2.006, .999), (1.991, .991)]
    lip_rows = [[deck_point(s*.94, z, y) for z, y in lip] for s in stations]
    skin(carbon, lip_rows)
    for d in (-1, 1):
        polygon(carbon, lip_rows[0 if d < 0 else -1], (d, 0, 0))

    # Thin inverted wing section. Cosine spacing rounds the leading edge,
    # the trailing edge lifts, and the chord shortens towards each endplate.
    def section(s, theta):
        u = .5 - .5*cos(theta)
        chord = .303 - .069*s*s
        radius = .016*(1-.18*s*s)
        thickness = radius*sin(theta)*(1.45-.99*u)
        camber = .044*u*u - .011*sin(pi*u)
        return (.896*s, 1.271+.032*s*s+camber+thickness, 1.798+.058*s*s+chord*u)

    # Upper surface runs from front to rear, lower returns to the nose.
    wing = [[section(s, pi*i/20) for i in range(-10, 31)] for s in stations]
    skin(carbon, wing)

    def plate(m, x, thickness, outline, slot=None):
        """Flat machined plate parallel to the longitudinal axis, with optional aperture."""
        cy = sum(y for z, y in outline)/len(outline)
        cz = sum(z for z, y in outline)/len(outline)

        def contour(points, d):
            return [(x + d*thickness/2, y, z) for z, y in points]

        for d in (-1, 1):
            ring = contour(outline, d)
            if slot is None:
                polygon(m, ring, (d, 0, 0))
            else:
                inner = contour(slot, d)
                for j in range(len(ring)):
                    polygon(m, [ring[j-1], ring[j], inner[j], inner[j-1]], (d, 0, 0))
        for sign, loop in [(1, outline), (-1, slot)]:
            if loop is None:
                continue
            a, b = contour(loop, -1), contour(loop, 1)
            for j, (z, y) in enumerate(loop):
                polygon(m, [a[j-1], a[j], b[j], b[j-1]],
                        (0, sign*(y-cy), sign*(z-cz)))

    def bolt(x, z, y, r):
        plate(fastener, x, .004, [(z+r*cos(j*pi/4), y+r*sin(j*pi/4)) for j in range(8)])

    for d in (-1, 1):
        # Broad feet, swept leading edge and a triangular lightening cutout.
        pylon = [(1.735, .945), (1.967, .945), (1.977, .979), (1.993, 1.261),
                 (1.982, 1.284), (1.911, 1.284), (1.887, 1.263), (1.738, .998)]
        slot = [(1.810, 1.037), (1.922, 1.037), (1.939, 1.058), (1.949, 1.202),
                (1.939, 1.220), (1.918, 1.220), (1.905, 1.203), (1.805, 1.055)]
        plate(alloy, d*.545, .019, pylon, slot)
        plate(seal, d*.545, .058, [(1.721, .92), (1.978, .92), (1.978, .975), (1.721, .968)])
        for z, y in [(1.799, .988), (1.947, .994), (1.922, 1.247), (1.972, 1.247)]:
            bolt(d*.555, z, y, .008)
        end = [(1.823, 1.302), (1.835, 1.282), (1.980, 1.254), (2.064, 1.247),
               (2.084, 1.252), (2.105, 1.338), (2.100, 1.396), (2.082, 1.404),
               (1.970, 1.390), (1.862, 1.347), (1.828, 1.323)]
        plate(carbon, d*.898, .012, end)
        for z, y in [(1.883, 1.302), (1.960, 1.307), (2.051, 1.332)]:
            bolt(d*.905, z, y, .006)
