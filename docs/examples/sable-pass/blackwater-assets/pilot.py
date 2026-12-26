"""Right-hand cockpit insert for the Blackwater Sable, in chassis metres."""
from math import sin, cos, pi, hypot


def build_pilot(positions, normals, faces, materials, finish, polygon):
    shell = finish('Pearl helmet', 'f5eee0', .12, .23)
    visor = finish('Smoked shield', '101922', .62, .09)
    carbon = finish('HANS carbon', '191c20', .19, .36)
    cloth = finish('Graphite Nomex', '33383f', .01, .86)
    belt = finish('Vermilion webbing', 'd54926', .02, .64)
    buckle = finish('Harness adjusters', 'adafa9', .65, .26)
    cx = .345

    def cross(a, b):
        return (a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])

    def delta(a, b):
        return tuple(i-j for i, j in zip(a, b))

    def unit(a):
        length = hypot(*a)
        return tuple(i/length for i in a)

    def loft(rings, material, loop=False):
        """Smooth closed sections. Ring order winds around the direction of travel."""
        start = len(positions)
        n = len(rings[0])
        for i, ring in enumerate(rings):
            before = rings[i-1] if loop or i else ring
            after = rings[(i+1) % len(rings)] if loop or i+1 < len(rings) else ring
            for j, p in enumerate(ring):
                k = (j+1) % n
                positions.append(p)
                normals.append(unit(cross(delta(ring[k], ring[j-1]), delta(after[j], before[j]))))
                if i+1 < len(rings) or loop:
                    a = start+i*n
                    b = start+((i+1) % len(rings))*n
                    m = material(i, j) if callable(material) else material
                    faces.setdefault(m, []).extend((a+j, a+k, b+j, b+j, a+k, b+k))

    def oval(m, x, profile, count=16):
        rings = []
        for y, z, w, d in profile:
            rings.append([(x+w*sin(t), y, z+d*cos(t)) for t in
                          (2*pi*i/count for i in range(count))])
        loft(rings, m)

    def sleeve(m, a, b, profile, count=10):
        axis = unit(delta(b, a))
        u = unit(cross(axis, (0, 1, 0) if abs(axis[1]) < .95 else (1, 0, 0)))
        v = cross(axis, u)
        rings = []
        for t, r in profile:
            centre = [p+(q-p)*t for p, q in zip(a, b)]
            rings.append([tuple(c+r*(s*cos(theta)+h*sin(theta))
                                for c, s, h in zip(centre, u, v))
                          for theta in (2*pi*i/count for i in range(count))])
        loft(rings, m)

    # The shield narrows towards the pivots. The lower shell projects into
    # a chin bar while the occipital edge rises clear of the HANS collar.
    rings = []
    for y, z, w, d, lift in [
        (1.074,-.056,.088,.120,.055), (1.083,-.054,.113,.150,.044),
        (1.097,-.053,.123,.161,.037), (1.135,-.041,.131,.163,.018),
        (1.157,-.035,.133,.16,.016), (1.164,-.035,.135,.16,.016),
        (1.231,-.032,.136,.155,-.005), (1.238,-.031,.134,.154,-.005),
        (1.264,-.024,.13,.144,0), (1.294,-.018,.119,.131,0),
        (1.324,-.015,.095,.105,0), (1.345,-.014,.066,.073,0),
        (1.356,-.014,.034,.038,0), (1.36,-.014,.002,.002,0)]:
        rings.append([(cx+w*sin(t), y+lift*(1+cos(t))*.5, z+d*cos(t))
                      for t in (2*pi*j/32 for j in range(32))])

    def helmet(i, j):
        if i == 0 or (i in (4, 6) and 9 <= j <= 22):
            return carbon
        if i == 5 and 9 <= j <= 22:
            return visor
        if i == 2 and (j < 11 or j > 20):
            return belt
        return shell

    loft(rings, helmet)
    oval(cloth, cx, [(.59,-.056,.17,.13), (.93,-.026,.212,.147),
                     (.997,-.013,.225,.13), (1.039,-.01,.199,.115),
                     (1.059,-.01,.102,.098), (1.145,-.01,.08,.078)])
    # Recessed dash, binnacle and the inclined plane of the wheel.
    oval(cloth, 0, [(.75,-.82,.68,.21), (.924,-.82,.704,.23),
                    (.966,-.82,.68,.211), (.978,-.82,.005,.005)], 24)
    oval(carbon, cx, [(.922,-.744,.208,.149), (.994,-.744,.192,.145),
                      (1.034,-.744,.12,.127), (1.047,-.744,.004,.004)])

    def wheel(x, y, z=0):
        return (cx+x, .934+.96*y+.28*z, -.469-.28*y+.96*z)

    rim = []
    for i in range(40):
        a = i*pi/20
        rim.append([wheel((.164+.017*cos(b))*cos(a), (.164+.017*cos(b))*sin(a), -.017*sin(b))
                    for b in (j*pi/4 for j in range(8))])
    loft(rim, lambda i, j: belt if i in (9, 10) else carbon, True)
    centre = wheel(0, 0)
    sleeve(carbon, wheel(0, 0, -.32), centre, [(0,.048), (.87,.046), (1,.053), (1.02,.001)])
    for angle in (0, pi, -pi/2):
        sleeve(carbon, centre, wheel(.164*cos(angle), .164*sin(angle)), [(0,.023), (1,.015)])

    for side in (-1, 1):
        def point(x, y, z):
            return (cx+side*x, y, z)

        sleeve(carbon, point(.118,1.196,-.071), point(.141,1.196,-.071),
               [(0,.021), (.87,.021), (1,.017), (1.02,.001)], 16)
        sleeve(buckle, point(.14,1.196,-.071), point(.143,1.196,-.071),
               [(0,.009), (1,.009), (1.02,.001)])
        shoulder = point(.187,.97,-.025)
        elbow = point(.233,.798,-.255)
        grip = wheel(side*.159,.04)
        sleeve(cloth, shoulder, elbow, [(-.23,.008), (-.15,.061), (0,.083),
                                        (.28,.077), (.85,.06), (1,.066), (1.14,.028)], 14)
        sleeve(cloth, elbow, grip, [(-.14,.021), (0,.067), (.35,.063), (.72,.045), (.87,.043)], 14)
        sleeve(shell, elbow, grip, [(.69,.048), (.75,.046)])
        sleeve(carbon, elbow, grip, [(.76,.045), (.93,.045), (1,.052), (1.12,.035), (1.15,.002)])
        sleeve(cloth, grip, wheel(side*.121,.064), [(0,.03), (.84,.022), (1,.005)])
        # Separate paths over each shoulder for the rigid yoke and harness.
        path = [(.109,1.012,.161), (.111,1.059,.073), (.117,1.067,-.028),
                (.116,1.043,-.113), (.114,.989,-.159), (.102,.936,-.172),
                (.09,.87,-.182), (.05,.689,-.20)]
        for i, (p, q) in enumerate(zip(path, path[1:])):
            def edge(pos, sign, width, offset):
                x, y, z = pos
                return point(x+sign*width, y+offset, z-offset)
            for m, width, off in [(carbon,.046,0), (buckle if i == 5 else belt,.029,.005)]:
                polygon(m, [edge(r,s,width,off) for r,s in ((p,-1),(p,1),(q,1),(q,-1))],
                        (0, p[2]-q[2], q[1]-p[1]))
