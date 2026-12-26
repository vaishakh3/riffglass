"""A continuous pressed roof, windshields, quarter lights and rolled pillars."""
import math
from math import pi, cos, sin, hypot


def build_greenhouse(positions, normals, faces, materials, finish, polygon):
    # Delete the old glass volume, flat roof and all exposed tube work.
    for slot in (1, 2, 18, 23, 25, 26):
        del faces[slot]
    # Keep the upholstered head restraints. Remove the old window dividers.
    # Keep the scoop hollow. Its new lip and ramps meet the roof crown.
    vent = faces[21]
    faces[21] = [i for tri in zip(vent[::3], vent[1::3], vent[2::3])
                 if not all(positions[k][1] > 1.38 and abs(positions[k][2]) < .6 for k in tri)
                 for i in tri]
    old = faces[22]
    faces[22] = [i for k in range(0, len(old), 3)
                 if all(abs(positions[j][0]) < .54 for j in old[k:k+3]) for i in old[k:k+3]]
    # Recess the safety cage behind the glazing. It belongs inside the shell.
    for i in set(faces[24]):
        x, y, z = positions[i]
        positions[i] = (.93*x, y-.021, z)
    materials[24]['pbrMetallicRoughness']['baseColorFactor'] = [.059, .061, .064, 1]
    # A dark perimeter frit protects the laminated edge. Window openings are
    # holes in the paint grid, so even grazing views see only one glass layer.
    frit = finish('Ceramic frit', '0a0d10', .18, .28)
    gasket = finish('Window weatherstrip', '191b1c', .01, .58)
    pillar = finish('Piano black pillar', '101619', .33, .18)
    light = finish('High stop lamp', '731e14', .21, .18)
    materials[light]['emissiveFactor'] = [.78, .018, .006]
    glass = 1
    materials[glass]['pbrMetallicRoughness'].update(
        baseColorFactor=[.022, .041, .052, .70], metallicFactor=.41, roughnessFactor=.105)
    materials[glass]['extensions'] = {'KHR_materials_clearcoat':
                                     {'clearcoatFactor': 1, 'clearcoatRoughnessFactor': .062}}
    # A parcel shelf and inner trim keep the road out of the rear window.
    polygon(gasket, [(-.69,.954,.35),(.69,.954,.35),(.69,.984,1.54),(-.69,.984,1.54)], (0,1,0))
    for sign in (-1, 1):
        polygon(gasket, [(sign*.69,.909,-1.21), (sign*.69,.96,-1.21),
                        (sign*.69,.991,1.49), (sign*.69,.892,1.52)], (-sign,0,0))
    # Cubic Hermite stations, in longitudinal metres. Match the crown and
    # rake derivatives at the transitions between glass, roof and rear deck.
    stations = [(-1.40,.855,.64), (-1.19,1.011,.71), (-.57,1.401,.42),
                (-.30,1.453,.052), (.15,1.465,0), (.47,1.453,-.094),
                (.72,1.402,-.305), (1.50,1.056,-.42), (1.78,.921,-.66)]

    def height(z):
        for (a, y, dy), (b, h, dh) in zip(stations, stations[1:]):
            if z <= b:
                u = (z-a)/(b-a)
                return y+(h-y)*u*u*(3-2*u)+(b-a)*u*(1-u)*(dy*(1-u)-dh*u)
        return stations[-1][1]

    def interval(a, b, count):
        return [a+(b-a)*i/count for i in range(count)]

    # Park two low-profile wipers along the curved base of the windscreen.
    def cowl(x, z):
        w = .844-.012*(z-.18)**2-.312*(height(z)-.86)-.076
        return x, height(z)-.038*(x/w)**2+.009, z
    for shift in (-.28, .28):
        for j in range(14):
            x = shift-.253+j*.036
            z = -1.128-.052*(x-shift)
            polygon(gasket, [cowl(x,z), cowl(x+.036,z-.0019), cowl(x+.036,z+.012), cowl(x,z+.014)], (0,.7,-1))
        polygon(frit, [cowl(shift-.18,-1.211), cowl(shift+.028,-1.125),
                       cowl(shift-.004,-1.121), cowl(shift-.212,-1.202)],(0,.7,-1))

    # Both halves share these stations, including narrow strips for glazing
    # seals. Sloping side glass follows the roof and the rising belt line.
    stops = [-1.4, -1.224, -1.21, -1.18, -1.035, -1.018, -.991, -.62, -.58, -.56,
             -.46, .235, .254, .34, .359, .629, .645, .681, .703, .716,
             1.01, 1.034, 1.05, 1.464, 1.497, 1.515, 1.78]
    stations_z = [v for a, b in zip(stops, stops[1:]) for v in interval(a, b, math.ceil((b-a)/.038))] + [stops[-1]]
    grid = []
    pos = []
    for z in stations_z:
        h = height(z)
        shoulder = .844 - .012*(z-.18)**2
        w = shoulder - .312*(h-.86) - .076
        # Across the glass the transverse crown is shallow. A tight rolled
        # radius connects it to the steep side without a hard crease.
        row = []
        def place(x, y, mat):
            row.append((len(pos), mat))
            pos.append((x, y, z))

        # Bend the glazing perimeter into the corners inside both headers.
        front = z < 0
        low, high = (-1.224, -.56) if front else (.629, 1.515)
        diff = min(z-low, high-z)
        inset = .085 if front else .134
        edge = w - inset - .062 * max(0, 1-max(0, diff)/.092)**2
        across = interval(0, edge, 14) + [edge, edge+.026, edge+.041]
        for j, x in enumerate(across):
            mat = 0
            recess = 0
            if diff >= -1e-6:
                if j <= 15:
                    recess = min(1, diff/.016) * .006
                if j < 16 and z < high:
                    mat = gasket
                    if j < 15 and ((-1.21 <= z < -.58) or (.645 <= z < 1.497)):
                        mat = frit
                        if j < 14 and ((-1.18 <= z < -.62) or (.681 <= z < 1.464)):
                            mat = glass
                            if .703 <= z < .716 and j < 6:
                                mat = light
            place(x, h-.038*(x/w)**2-recess, mat)
        for j in range(8):
            a = j*1.25/8
            place(w+.078*sin(a), h-.038-.078*(1-cos(a))-.009*sin(a), 0)

        x0 = w+.078*sin(1.25)
        y0 = h-.038-.078*(1-cos(1.25))-.009*sin(1.25)
        base = .798
        sill = .986 + .017*z + .014*z*z
        edge_z = min(z+1.035, 1.05-z)
        # Quarter lights end ahead of the broad fastback sail panel.
        reveal = .035 + .095*max(0,1-max(0,edge_z)/.42)**2
        top = y0 - reveal
        floor = sill + .048*max(0,1-max(0,edge_z)/.19)**2
        width = max(.018, top-floor)
        centre = min(y0-.025, (top+floor)*.5)
        top = min(y0-.011, centre+width*.5)
        floor = max(base+.01, min(top-.005, centre-width*.5))
        if y0 < base+.05 or edge_z < -1e-6:
            for j in range(14):
                y = y0+(base-y0)*j/13
                t = (y0-y)/(y0-base)
                place(x0 + (shoulder-x0)*t + .012*t*(1-t), y, 0)
            grid.append(row)
            continue
        border = min(.023, (top-floor)*.21)
        ys = [y0, top, top-border*.43, top-border] + interval(top-border, floor+border, 7)[1:] + [
            floor+border, floor+border*.43, floor, base]
        for j, y in enumerate(ys):
            t = (y0-y)/(y0-base)
            x = x0+(shoulder-x0)*t + .012*t*(1-t)
            mat = 0
            if 1 <= j < 12 and z < 1.05:
                mat = gasket
                if 2 <= j < 11 and -1.018 <= z < 1.034:
                    mat = frit
                    if 3 <= j < 10 and -.991 <= z < 1.01:
                        mat = glass
                        if .235 <= z < .359:
                            mat = pillar if .254 <= z < .34 else frit
                if 2 <= j <= 11:
                    x -= .005
            place(x, y, mat)
        grid.append(row)

    # The intake narrows into the roof. Its leading edge wraps around
    # a dark opening with three recessed vanes.
    for d in [-1,1]:
        rows = [(-.38,.18,1.51),(-.35,.181,1.516),(-.23,.169,1.512),(-.02,.147,1.474),(.08,.111,1.452)]
        for (a, wa, ha), (b, wb, hb) in zip(rows, rows[1:]):
            polygon(0, [(0,ha+.008,a),(d*wa,ha,a),(d*wb,hb,b),(0,hb+.008,b)], (0,1,0))
            polygon(0, [(d*wa,ha,a),(d*wb,hb,b),(d*(wb+.014),1.426,b),
                        (d*(wa+.014),1.426,a)],(d,0,0))
        polygon(frit, [(0,1.515,-.379),(d*.181,1.508,-.379),
                       (d*.19,1.43,-.379),(0,1.43,-.379)], (0,0,-1))
    for x in [-.086,0,.086]:
        polygon(gasket, [(x-.003,1.45,-.38),(x+.003,1.45,-.38),
                         (x+.003,1.514,-.38),(x-.003,1.514,-.38)],(0,0,-1))

    # Average unit normals across the common body lattice, including the
    # centreline. The two glass seals have separate material assignments.
    accum = [[0.,0.,0.] for _ in pos]
    tris = []
    for r, nxt in zip(grid, grid[1:]):
        assert len(r) == len(nxt)
        for j in range(len(r)-1):
            index, mat = r[j]
            for a, b, c in [(index, nxt[j][0], r[j+1][0]), (r[j+1][0], nxt[j][0], nxt[j+1][0])]:
                u, v = [[q-p for p,q in zip(pos[a], pos[k])] for k in (b,c)]
                n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]]
                length = hypot(*n)
                if length < 1e-10:
                    continue
                tris.append((mat,a,b,c))
                for k in (a,b,c):
                    for axis in range(3):
                        accum[k][axis] += n[axis]/length
    for side in [1,-1]:
        offset = len(positions)
        for (x, y, z), (nx, ny, nz) in zip(pos, accum):
            if x == 0:
                nx = 0
            norm = hypot(nx, ny, nz)
            positions.append((x*side, y, z))
            normals.append((side*nx/norm, ny/norm, nz/norm))
        for m, a, b, c in tris:
            if side < 0:
                b, c = c, b
            faces.setdefault(m, []).extend([offset+a, offset+b, offset+c])
