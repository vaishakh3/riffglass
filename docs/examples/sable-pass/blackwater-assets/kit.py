"""Stage equipment for the Sable. All dimensions in metres, nose towards -Z."""
from math import cos, sin, pi, hypot


def build_kit(positions, normals, faces, materials, finish, polygon):
    laminate = finish('Prepreg carbon', '20252b', .29, .27)
    edge = finish('Graphite edge tape', '42494c', .37, .29)
    black = finish('EPDM hardware seal', '0c1015', .03, .66)
    metal = finish('Turned stainless steel', 'cccac1', .76, .23)
    safety = finish('Safety yellow', 'ffda63', .09, .36)
    strap = finish('Vermilion tow webbing', 'ed321f', .01, .72)
    stitch = finish('Webbing selvedge', '891914', .02, .66)
    up = (0, 1, 0)
    front = (0, 0, -1)

    def delta(a, b):
        return tuple(x-y for x, y in zip(a, b))

    def centre(ring):
        return tuple(sum(t)/len(ring) for t in zip(*ring))

    def connect(a, b, mats, joins=None):
        # Keep the rolled edges sharp but share normals along each sweep.
        c = centre(a + b)
        for j, mat in enumerate(mats):
            k = (j+1) % len(a)
            quad = [a[j], a[k], b[k], b[j]]
            first = len(positions)
            polygon(mat, quad, delta(centre(quad), c))
            if joins is not None:
                for index in range(first, len(positions)):
                    joins.setdefault((j, positions[index]), []).append(index)

    def sweep(mat, rows, palette):
        joins = {}
        for i in range(len(rows)-1):
            connect(rows[i], rows[i+1], palette(i), joins)
        for indices in joins.values():
            if len(indices) > 1:
                n = [sum(normals[i][j] for i in indices) for j in range(3)]
                length = hypot(*n)
                if length > 1e-6:
                    for i in indices:
                        normals[i] = tuple(v/length for v in n)
        # A fan from an interior point keeps the thin tapered tips watertight.
        for ring, inside in [(rows[0], rows[1]), (rows[-1], rows[-2])]:
            c = centre(ring)
            for j in range(len(ring)):
                polygon(mat, [c, ring[j-1], ring[j]], delta(c, centre(inside)))

    # Seat the quarter-turn catches and dive planes on the existing painted
    # triangles. These samplers only need the small patch under each part.
    body = faces[0]
    nearby = []
    for a, b, c in zip(body[::3], body[1::3], body[2::3]):
        t = [positions[i] for i in (a, b, c)]
        if min(p[2] for p in t) < -1.69 and max(p[0] for p in t) > .42:
            nearby.append(t)

    def sample(axis, u, v):
        hit = []
        for tri in nearby:
            (a, b, c), (d, e, f), (g, h, i) = [
                (x, z, y) if axis == 'hood' else (y, z, x) for x, y, z in tri]
            det = (d-a)*(h-b)-(e-b)*(g-a)
            if abs(det) < 1e-10:
                continue
            s = ((u-a)*(h-b)-(v-b)*(g-a))/det
            t = ((v-b)*(d-a)-(u-a)*(e-b))/det
            if min(s, t, 1-s-t) >= -1e-6:
                hit.append(c+s*(f-c)+t*(i-c))
        if not hit:
            raise ValueError(f'No {axis} mounting surface at {u}, {v}')
        return max(hit)

    for side in (-1, 1):
        # Chamfered flush latch and recessed release lever, set on a tangent
        # plane at the fastening point. Four countersunk machine screws.
        x, z = .503, -1.827
        y = sample('hood', x, z)
        slope = (sample('hood', x, z+.04)-sample('hood', x, z-.04))/.08
        camber = (sample('hood', x+.03, z)-sample('hood', x-.03, z))/.06

        def mount(u, v, h):
            return side*(x+u), y+h+v*slope+u*camber, z+v

        def capsule(radius, length, h):
            return [mount(radius*cos(a), d*length+radius*sin(a), h)
                    for d in (1, -1) for a in [pi*k/8+(0 if d == 1 else pi) for k in range(9)]]

        a = capsule(.037, .027, -.006)
        b = capsule(.037, .027, .004)
        c = capsule(.033, .026, .008)
        connect(a, b, [black]*18)
        connect(b, c, [edge]*18)
        polygon(laminate, c, up)
        polygon(black, capsule(.017, .027, .009), up)
        polygon(edge, [mount(u, v, .010) for u, v in [
            (-.012, -.026), (.012, -.026), (.009, .031), (-.009, .031)]], up)
        polygon(safety, [mount(u, v, .011) for u, v in [
            (-.009, .018), (.009, .018), (.009, .026), (-.009, .026)]], up)
        for u, v, r in [(-.025, -.030, .004), (.025, -.030, .004),
                        (-.025, .030, .004), (.025, .030, .004), (0, -.026, .010)]:
            for mat, size, h in [(metal, r, .012), (black, r*.48, .013)]:
                polygon(mat, [mount(u+size*cos(j*pi/4), v+size*sin(j*pi/4), h)
                              for j in range(8)], up)

        # Paired low camber dive planes. Each root follows the curved air dam
        # into the front quarter, with a thin rolled edge at the outer tip.
        for level, start, run, rise, chord in [(.463, -2.039, .220, .085, .067),
                                               (.534, -2.033, .151, .056, .049)]:
            rows = []
            for i in range(15):
                t = i/14
                z = start+run*t
                y = level+rise*(.48*t+.52*t*t)
                root = sample('bumper', y, z)
                width = chord*(.18+.54*t+.54*sin(pi*t))

                def section(u, h):
                    return (side*(root-.008+u*(width+.008)),
                            y+u*u*.009+h, z-.026*u*(1-t))
                row = [section(0, .006), section(.69, .005), section(.97, .006),
                       section(1, .003), section(1, -.004), section(.92, -.006),
                       section(0, -.006)]
                rows.append(row)
            sweep(laminate, rows, lambda i: [laminate, laminate, edge, edge, laminate, black, black])

    # Lower carbon splitter. A bowed leading edge projects just ahead of the
    # air dam, then sweeps back under both wheel arches. Corner tapes stop at
    # the rear of the radius so the entire blade doesn't read as a gold line.
    rows = []
    for i in range(-26, 27):
        s = abs(i)
        if s <= 12:
            x = .818*s/12
            z = -2.222+.098*x*x
            nx, nz = .196*x, -1
        else:
            t = (s-12)/14
            u = 1-t
            x = .818*u**3+3*1.004*t*u*u+3*1.036*t*t*u+1.033*t**3
            z = -2.1564*u**3-3*2.126*t*u*u-3*1.944*t*t*u-1.728*t**3
            dx = .186*u*u+.064*t*u-.003*t*t
            dz = .0304*u*u+.364*t*u+.216*t*t
            nx, nz = dz/hypot(dx, dz), -dx/hypot(dx, dz)
        y = .328+.010*x*x
        d = -1 if i < 0 else 1

        def lip(distance, h):
            return (d*(x-distance*nx), y+h, z-distance*nz)

        row = [lip(.130, .019), lip(.020, .019), lip(.004, .016),
               lip(0, .011), lip(0, -.001), lip(.007, -.005), lip(.130, -.005)]
        rows.append(row)

    def marking(i):
        paint = safety if 10 < abs(i-25.5) < 21 else laminate
        return [laminate, paint, paint, paint, black, black, black]

    sweep(black, rows, marking)

    # Flat woven strap folded around its steel anchor. A thick ribbon follows
    # the upper fold, rounded lower bend and return, leaving an open loop.
    attach = .353
    path = [(.504, -2.098), (.507, -2.143), (.500, -2.174), (.477, -2.197),
            (.439, -2.211), (.406, -2.215), (.389, -2.207), (.382, -2.195),
            (.386, -2.182), (.397, -2.176), (.432, -2.170), (.469, -2.159),
            (.484, -2.143), (.486, -2.100)]
    rows = []
    for i, (y, z) in enumerate(path):
        dy, dz = delta(path[min(i+1, len(path)-1)], path[max(i-1, 0)])
        scale = .003/hypot(dy, dz)
        x = attach+.020*(.50-y)/.12
        row = [(x+w, y-dz*k*scale, z+dy*k*scale) for w, k in
               [(-.027, 1), (-.023, 1), (.023, 1), (.027, 1), (.027, -1), (-.027, -1)]]
        rows.append(row)
    sweep(stitch, rows, lambda i: [stitch, strap, stitch, stitch, strap, stitch])

    def plate(mat, x, y, w, h, depth):
        polygon(mat, [(x+u*w, y+v*h, -depth) for u, v in
                      [(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)]], front)

    plate(edge, attach, .496, .091, .056, 2.131)
    plate(black, attach, .496, .065, .038, 2.132)
    for d in (-1, 1):
        polygon(metal, [(attach+d*.038+.005*cos(j*pi/3), .496+.005*sin(j*pi/3), -2.133)
                        for j in range(6)], front)
    # High-contrast recovery mark beside the mounting slot.
    plate(safety, .230, .498, .075, .019, 2.134)
    polygon(safety, [(.264,.466,-2.134),(.306,.498,-2.134),(.264,.530,-2.134)], front)

    # Roof aerial with a swept flexible whip and a short ferrule.
    sections = [(.041, 1.448, .360, black), (.041, 1.462, .360, black),
                (.035, 1.469, .360, laminate), (.014, 1.480, .364, edge),
                (.012, 1.492, .368, metal), (.010, 1.498, .370, black),
                (.006, 1.522, .379, black), (.004, 1.655, .435, black),
                (.003, 1.731, .478, black), (.004, 1.740, .483, black)]
    rows = []
    for radius, y, z, mat in sections:
        row = [(radius*cos(i*pi/6), y, z+radius*sin(i*pi/6)) for i in range(12)]
        if rows:
            connect(rows[-1], row, [mat]*12)
        rows.append(row)
    polygon(black, rows[-1], up)
