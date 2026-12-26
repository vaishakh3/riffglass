"""Front bumper, brake ducts, projector lamps and pressed bonnet details."""
from math import cos, sin, pi, hypot


def build_nose(positions, normals, faces, materials, finish, polygon):
    for m in (4, 5, 8, 9, 10, 41, 42):
        faces.pop(m, None)
    trim = faces[21]
    faces[21] = [i for tri in zip(trim[::3], trim[1::3], trim[2::3])
                 if not all(positions[k][2] < -1.8 for k in tri) for i in tri]
    # Auxiliary reflector discs share the alloy used on the door hardware.
    alloy = faces[17]
    faces[17] = [i for tri in zip(alloy[::3], alloy[1::3], alloy[2::3])
                 if not all(positions[k][2] < -2.0 for k in tri) for i in tri]
    # Retire the original shell forward of the full-width -1.08 m loft
    # station. Keep outboard arch returns and the underbody behind the liner.
    shell = faces[0]
    def original_nose(triangle):
        points = [positions[i] for i in triangle]
        return (max(p[2] for p in points) <= -1.0799 and
                max(abs(p[0]) for p in points) < .94 and
                max(p[1] for p in points) > .425)

    faces[0] = [k for tri in zip(shell[::3], shell[1::3], shell[2::3])
                if not original_nose(tri) for k in tri]

    dark = finish('Intake shadow', '090d11', .02, .73)
    rubber = finish('Lamp surround', '1b2022', .06, .47)
    blade = finish('Graphite air dam', '252a2d', .31, .27)
    mesh = finish('Radiator mesh', '62696b', .45, .42)
    chrome = finish('Optical reflector', 'afbac0', .76, .21)
    blue = finish('Smoked optics', '3f545e', .53, .12)

    def led(name, color, power):
        m = finish(name, color, .13, .23)
        materials[m]['emissiveFactor'] = materials[m]['pbrMetallicRoughness']['baseColorFactor'][:3]
        materials[m]['extensions'] = {'KHR_materials_emissive_strength': {'emissiveStrength': power}}
        return m

    white = led('Daylight signature', 'e0edff', 2.2)
    beam = led('Projector arc', 'fff3d8', 5.1)
    amber = led('Amber marker', 'ff922d', 1.0)
    front = (0, 0, -1)

    def point(x, y, depth):
        return (x, y, -depth + .099*x*x)

    def span(a, b, t):
        # Follow the convex fascia curve between long horizontal edges.
        x, y, z = [u+(v-u)*t for u, v in zip(a, b)]
        return x, y, z-.099*t*(1-t)*(a[0]-b[0])**2

    def ring(m, outer, inner):
        for j in range(len(inner)):
            count = 1+int(abs(outer[j][0]-outer[j-1][0])/.052)
            for k in range(count):
                a, b = k/count, (k+1)/count
                polygon(m, [span(outer[j-1], outer[j], a), span(outer[j-1], outer[j], b),
                            span(inner[j-1], inner[j], b), span(inner[j-1], inner[j], a)], front)

    def rim(x, y, w, h, cut, depth):
        a, b = w/2, h/2
        return [point(x+i, y+j, depth) for i, j in
                [(-a+cut, -b), (a-cut, -b), (a, -b+cut), (a, b-cut),
                 (a-cut, b), (-a+cut, b), (-a, b-cut), (-a, -b+cut)]]

    def insert(x, y, w, h, cut, depth, m, fill, bevel):
        a = rim(x, y, w, h, cut, depth)
        b = rim(x, y, w-2*bevel, h-2*bevel, cut*.7, depth-.012)
        ring(m, a, b)
        # Side returns seat the bevels into the fascia at grazing angles.
        for j in range(len(a)):
            p, q = a[j-1], a[j]
            outward = ((p[0]+q[0])/2-x, (p[1]+q[1])/2-y, 0)
            segments = 1+int(abs(p[0]-q[0])/.052)
            for k in range(segments):
                u = span(p, q, k/segments)
                v = span(p, q, (k+1)/segments)
                polygon(m, [u, v, (v[0], v[1], v[2]+.054), (u[0], u[1], u[2]+.054)], outward)
        # Span the curved opening in strips so the bumper stays behind it.
        k = int(w/.05)+1
        for i in range(k):
            l = b[0][0]+(b[1][0]-b[0][0])*i/k
            r = b[0][0]+(b[1][0]-b[0][0])*(i+1)/k
            polygon(fill, [point(xx, yy, depth-.012) for xx, yy in
                           [(l, b[0][1]), (r, b[0][1]), (r, b[4][1]), (l, b[4][1])]], front)
        polygon(fill, [b[i] for i in (0, 7, 6, 5)], front)
        polygon(fill, [b[i] for i in (1, 2, 3, 4)], front)

    # Each row runs around both corners without a duplicate seam. At the
    # brake duct shoulders the lower section sweeps out to the arch flare.
    # Row values are height, centre depth, front width, arch width, finish.
    profile = [
        (.730, 1.976, .722, .838, 0), (.759, 2.065, .754, .901, 0),
        (.733, 2.092, .768, .907, 0), (.628, 2.107, .785, .910, 0),
        (.593, 2.111, .792, .919, 0), (.580, 2.112, .795, .924, 0),
        (.566, 2.118, .798, .932, 0), (.530, 2.119, .801, .947, 0),
        (.470, 2.115, .801, .976, 0), (.423, 2.116, .801, .998, 0),
        (.400, 2.125, .806, 1.010, 0), (.389, 2.132, .810, 1.012, blade),
        (.383, 2.153, .821, 1.016, blade), (.372, 2.169, .828, 1.021, blade),
        (.357, 2.171, .829, 1.022, blade), (.345, 2.161, .823, 1.020, blade),
        (.337, 2.123, .806, 1.009, dark), (.342, 1.912, .765, .877, dark),
    ]

    def wrap(i, row):
        y, depth, width, arch, _ = profile[row]
        s = min(1., abs(i)/24)
        x = width*s
        z = -depth + .099*x*x
        if abs(i) > 24:
            t = (abs(i)-24)/14
            # Cubic Bezier tangent to the bowed fascia and the arch shoulder.
            u = 1-t
            step = (arch-width)*.85
            x = width*u**3 + 3*(width+step)*t*u*u + 3*(arch-.015)*t*t*u + arch*t**3
            z = z*u**3 + 3*(z+.198*width*step)*t*u*u - 3*1.832*t*t*u - 1.711*t**3
        return (-x if i < 0 else x, y+.008*s*s, z)

    def tangent(a, b):
        delta = tuple(u-v for u,v in zip(a,b))
        length = hypot(*delta)
        return tuple(t/length for t in delta)

    def surface(first, last):
        # Across-column tangent crossed with the downward section tangent
        # points towards -Z at centre. Keep the splitter crease independent.
        for j in range(first, last+1):
            for i in range(-38, 39):
                a, b, c = tangent(wrap(min(38, i+1), j), wrap(max(-38, i-1), j))
                u, v, w = tangent(wrap(i, min(last, j+1)), wrap(i, max(first, j-1)))
                n = (b*w-c*v, c*u-a*w, a*v-b*u)
                length = hypot(*n)
                positions.append(wrap(i, j))
                normals.append(tuple(t/length for t in n))
                if j > first and i > -38:
                    k = len(positions)-1
                    faces.setdefault(profile[j-1][4], []).extend(
                        [k-78, k-77, k, k-78, k, k-1])

    # Match the exact baked shoulder station to avoid a crack at the cowl.
    # The other end of each longitudinal curve lands on the bumper rim.
    landmarks = [(0, 0., .96499), (7, .20998, .96499), (15, .44213, .96443),
                 (24, .70621, .95471), (32, .88556, .90110), (38, .91810, .82216)]

    def hood(i, t):
        if t == 0:
            return wrap(i, 1)
        x, y, z = wrap(abs(i), 1)
        for (j, left, ly), (k, right, ry) in zip(landmarks, landmarks[1:]):
            if abs(i) <= k:
                f = (abs(i)-j)/(k-j)
                tx, ty = left+(right-left)*f, ly+(ry-ly)*f
                break
        # Lift the leading edge before easing into the near-flat cowl.
        u = 1-t
        edge = min(1., max(0., (abs(i)-24)/14))
        edge = edge*edge*(3-2*edge)
        px = x*u**3 + 3*(x+.024*edge*(1-edge))*t*u*u + 3*(tx-.006*edge)*t*t*u + tx*t**3
        py = y*u**3 + 3*(y+.166-.116*edge)*t*u*u + 3*(ty-.019)*t*t*u + ty*t**3
        pz = z + (-1.08-z)*(.44*t+1.12*t*t-.56*t**3)
        return (-px if i<0 else px, py, pz)

    def patch(point, steps, rows, flip):
        base = len(positions)
        for j in range(rows+1):
            for i in range(steps+1):
                a, b, c = tangent(point(min(i+1, steps), j), point(max(0, i-1), j))
                u, v, w = tangent(point(i, min(j+1, rows)), point(i, max(j-1, 0)))
                n = (b*w-c*v, c*u-a*w, a*v-b*u)
                length = hypot(*n)*flip
                positions.append(point(i,j))
                normals.append(tuple(v/length for v in n))
                if i and j:
                    k = base+j*(steps+1)+i
                    tris = [k-steps-2, k-steps-1, k, k-steps-2, k, k-1]
                    faces[0].extend(tris if flip>0 else tris[::-1])

    start = len(positions)
    patch(lambda i,j: hood(i-38, j/32), 76, 32, -1)
    for d in (-1, 1):
        def shoulder(i, j):
            # Keep the lower cut just inside the painted rolled lip.
            if i == 0:
                return wrap(38*d, j+1)
            x, y, z = hood(d*38, i/32)
            base = .335 + max(0., .432**2-(z+1.28)**2)**.5
            height = max(.431, base)
            t = (wrap(38, 1)[1]-wrap(38, j+1)[1])/(wrap(38, 1)[1]-wrap(38, 9)[1])
            flare = max(0., 1-(z+1.711)/.144)**2
            return x+d*((wrap(38, j+1)[0]-.901)*flare+.002*t*(1-flare)), y+(height-y)*t, z

        patch(shoulder, 32, 8, d)

    surface(1, 5)
    # Share normals at patch boundaries, preserving the lower bumper crease.
    seams = {}
    for i in range(start, len(positions)):
        seams.setdefault(tuple(round(v, 6) for v in positions[i]), []).append(i)
    for group in seams.values():
        if len(group) > 1:
            n = [sum(normals[i][k] for i in group) for k in range(3)]
            for i in group:
                normals[i] = tuple(v/hypot(*n) for v in n)

    # Match the baked door shoulder at the cowl, including its intermediate
    # normal samples. Blend towards the hood profile over the last 18 cm.
    for d in (-1, 1):
        samples = sorted((positions[i][1], normals[i]) for i in set(faces[0]) if i < start
                         and abs(positions[i][2]+1.08) < .0001 and d*positions[i][0] > .87
                         and d*normals[i][0] > .86)
        for i in range(start, len(positions)):
            x, y, z = positions[i]
            if d*x < .87 or z < -1.26 or d*normals[i][0] < .78:
                continue
            for (a, na), (b, nb) in zip(samples, samples[1:]):
                if a <= y <= b and b-a > 1e-6:
                    t = (y-a)/(b-a)
                    f = min(1., (z+1.26)/.18)
                    f = f*f*(3-2*f)
                    n = [(1-f)*v + f*(ra*(1-t)+rb*t) for v, ra, rb in zip(normals[i], na, nb)]
                    normals[i] = tuple(v/hypot(*n) for v in n)
                    break

    surface(5, 11)
    surface(11, 16)
    surface(16, 17)
    for d in (-1, 1):
        for j in range(9, len(profile)-1):
            a, b = wrap(d*38, j), wrap(d*38, j+1)
            polygon(profile[j][4], [a, b, (d*.815, b[1], -1.73),
                                    (d*.815, a[1], -1.73)], (0, 0, 1))

    # Central radiator opening with individual hexagonal cell edges.
    insert(0, .488, 1.003, .185, .049, 2.145, rubber, dark, .016)
    for row in range(-2, 3):
        for col in range(-14, 15):
            x = .031*(col+.5*(row%2))
            y = .488+.02685*row
            if abs(x) > .449:
                continue
            def cell(r):
                return [point(x+r*sin(j*pi/3), y+r*cos(j*pi/3), 2.135) for j in range(6)]
            ring(mesh, cell(.01788), cell(.0155))

    # Upper air inlet, ribs and small split-chevron enamel badge.
    insert(0, .673, .575, .142, .036, 2.123, rubber, dark, .012)
    for i in (-1, 0, 1):
        for j in range(-5, 5):
            a, b = j*.051, (j+1)*.051
            h = .671+i*.027
            polygon(mesh, [point(a,h,2.117), point(b,h,2.117), point(b,h+.005,2.119),
                           point(a,h+.005,2.119)], front)

    for d in (-1, 1):
        polygon(chrome, [point(d*x, y, 2.125) for x, y in
                         [(0, .642), (.059, .694), (.033, .694), (0, .664)]], front)
        x = d*.649
        insert(x, .49, .230, .152, .039, 2.143, blade, dark, .016)
        for h in (-.034, 0, .034):
            polygon(mesh, rim(x, .49+h, .171, .011, .004, 2.135), front)

        # Two reflector bowls, smoked glass, fluorescent rings and warm cores.
        insert(d*.535, .681, .488, .152, .034, 2.136, rubber, dark, .012)
        for cx, size in ((d*.389, .049), (d*.550, .058)):
            def circle(r, z):
                return [point(cx+size*r*cos(j*pi/10), .675+size*r*sin(j*pi/10), z)
                        for j in range(20)]
            bowl = [(blade, 1, 2.128), (chrome, .92, 2.133), (white, .79, 2.129),
                    (blue, .68, 2.130), (chrome, .42, 2.141), (beam, .32, 2.143)]
            previous = None
            for m, r, z in bowl:
                current = circle(r, z)
                if previous:
                    ring(m, previous, current)
                previous = current
            polygon(beam, previous, front)
            polygon(beam, rim(cx, .675, .058, .006, .002, 2.145), front)
        for j in range(5):
            polygon(amber, rim(d*(.670+j*.014), .674, .008, .043, .003, 2.128), front)
        polygon(white, rim(d*.54, .735, .376, .009, .003, 2.135), front)

    # Trace the actual upper bonnet triangles to fit the shut lines and vents.
    tris = []
    body = faces[0]
    for a, b, c in zip(body[::3], body[1::3], body[2::3]):
        pts = [positions[i] for i in (a, b, c)]
        if max(p[2] for p in pts) < -.38 and min(p[1] for p in pts) > .68:
            tris.append(pts)

    def bonnet(x, z, offset):
        height = 0
        for (a, b, c), (u, v, w), (l, h, k) in tris:
            det = (u-a)*(k-c)-(w-c)*(l-a)
            if abs(det) < 1e-9:
                continue
            s = ((x-a)*(k-c)-(z-c)*(l-a))/det
            t = ((z-c)*(u-a)-(x-a)*(w-c))/det
            if min(s, t, 1-s-t) >= -1e-5:
                height = max(height, b+s*(v-b)+t*(h-b))
        return x, height+offset, z

    def paint(m, coords, offset=.003):
        pts = [bonnet(x, z, offset) for x, z in coords]
        if min(y for x, y, z in pts) > .72:
            polygon(m, pts, (0, 1, 0))

    for d in (-1, 1):
        for i in range(32):
            z = -2.036+.031*i
            x = .578+.003*i
            paint(rubber, [(d*x,z), (d*(x+.006),z), (d*(x+.009),z+.031), (d*(x+.003),z+.031)])
        for i in range(6):
            z = -1.644+i*.054
            x = .222+i*.009
            paint(dark, [(d*x,z), (d*.473,z), (d*.465,z+.036), (d*(x+.01),z+.036)])
            paint(blade, [(d*x,z), (d*.473,z), (d*.468,z+.013), (d*(x+.006),z+.013)], .009)
