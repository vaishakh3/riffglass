"""Rear quarters, sill returns and pressed lower bumper of the Blackwater coupe."""
from math import pi, sin, cos, hypot
from random import Random


def rear_finish(positions, normals, faces, materials, finish, polygon, panel, side,
                ink, black, mud, red):
    graphite = finish('Wet graphite moulding', '323537', .27, .32)
    satin = finish('Satin nickel heat shield', '756f65', .55, .37)
    # Use one paint response across both panels at the front door shut line.
    copper = 0
    materials[copper]['pbrMetallicRoughness'].update(metallicFactor=.44, roughnessFactor=.31)

    # Retire the square rear crossmember and the five old rectangular fins.
    trim = faces[21]
    faces[21] = [i for tri in zip(trim[::3], trim[1::3], trim[2::3])
                 if not all(positions[k][1] < .415 and positions[k][2] > 1.94
                            for k in tri) for i in tri]

    def unit(x, y, z):
        length = hypot(x, y, z)
        return x/length, y/length, z/length

    # A tangent-continuous rolled flange. The inner edge stays at the
    # original 394 mm clearance and the matte liner is unchanged.
    profile = [(.850, .539), (.905, .494), (.940, .461), (.975, .446),
               (1.008, .439), (1.027, .432), (1.036, .425), (1.038, .414)]
    for d in (-1, 1):
        for j in range(len(profile)-1):
            for i in range(60):
                points, shades = [], {}
                for k, l in [(i,j), (i+1,j), (i+1,j+1), (i,j+1)]:
                    a = pi*k/60
                    x0, r0 = profile[max(0, l-1)]
                    x1, r1 = profile[min(len(profile)-1, l+1)]
                    w, radius = profile[l]
                    pt = (d*w, .335+radius*sin(a), 1.28+radius*cos(a))
                    points.append(pt)
                    # Ease the first two bands into the vertical quarter.
                    slope = (x1-x0) * (.22, .42, .83, 1, 1, 1, 1, 1)[l]
                    shades[pt] = unit(d*(r0-r1), slope*sin(a), slope*cos(a))
                polygon(copper, points, shades[pt])
                for h in range(-4, 0):
                    normals[h] = shades[positions[h]]
        for sign in (-1, 1):
            def arch_foot(x, r, y):
                return (d*x, y, 1.28+sign*r)
            for (x, r), (u, s) in zip(profile, profile[1:]):
                polygon(ink, [arch_foot(x,r,.335), arch_foot(u,s,.335),
                              arch_foot(u-.018,s,.304), arch_foot(x-.018,r,.304)],
                        (d, 0, sign))
            polygon(ink, [arch_foot(1.038,.414,.335), arch_foot(1.038,.394,.335),
                          arch_foot(1.020,.394,.304), arch_foot(1.020,.414,.304)], (d,0,0))

        # The lower door folds inboard below the pinstripe.
        section = [(.848,.436), (.895,.424), (.906,.418), (.905,.392),
                   (.896,.378), (.904,.366), (.883,.330), (.818,.308)]
        for j, ((x,y),(w,h)) in enumerate(zip(section, section[1:])):
            mat = [copper,copper,graphite,ink,graphite,ink,black][j]
            polygon(mat, [(d*x,y,-.833), (d*x,y,.865), (d*w,h,.865), (d*w,h,-.833)],
                    (d*(y-h),w-x,0))

    # Wrap the fascia around the body corners. The lower dark return
    # becomes narrower at its centre to expose the diffuser.
    contour = [(0,2.061), (.64,2.061), (.725,2.057), (.779,2.049),
               (.815,2.036), (.845,2.014), (.869,1.981), (.890,1.941),
               (.908,1.892), (.916,1.797), (.930,1.705)]
    bands = [(.587,-.049), (.569,-.012), (.555,-.005), (.548,-.006),
             (.541,-.002), (.526,0), (.499,-.002), (.487,-.009),
             (.478,-.012), (.432,-.017), (.368,-.023), (.350,-.034),
             (.341,-.058), (.321,-.157)]
    def point(d, k, j):
        x, z = contour[k]
        y, dz = bands[j]
        a = min(1, max(0, (k-2)/6))*pi/2
        return d*(x+dz*sin(a)), y, z+dz*cos(a)

    for d in (-1,1):
        for k in range(len(contour)-1):
            for j, mat in enumerate([copper,copper,ink,copper,copper,copper,copper,
                                     graphite,ink,ink,graphite,graphite,black]):
                pts = [point(d,k,j),point(d,k+1,j),point(d,k+1,j+1),point(d,k,j+1)]
                polygon(mat, pts, (d*k/9,0,1-k/10))
                for idx in range(-4,0):
                    l = k if positions[idx] in (pts[0],pts[3]) else k+1
                    x,y,z = point(d,max(0,l-1),j)
                    u,v,w = point(d,min(len(contour)-1,l+1),j)
                    a,b,c = point(d,l,j)
                    e,f,g = point(d,l,j+1)
                    normals[idx] = unit(d*(z-w)*(b-f), d*((g-c)*(u-x)-(e-a)*(w-z)),
                                        d*(u-x)*(b-f))
        panel(ink, d*.635, .517, .171, .027, 2.064, .012, .01)
        panel(red, d*.635, .517, .151, .014, 2.066, .004)
        for x in (.106,.272):
            for edge in (-.006,.006):
                polygon(graphite, [(d*x+edge,.355,1.928),(d*x+edge,.355,2.045),
                                   (d*x+edge,.313,2.061),(d*x+edge,.292,1.906)],(edge,0,0))
            polygon(ink, [(d*x+e,y,z) for e,y,z in
                          [(-.006,.355,2.045),(.006,.355,2.045),
                           (.006,.313,2.061),(-.006,.313,2.061)]],(0,0,1))

    panel(satin, .551, .423, .282, .141, 2.052, .065, .042)
    panel(black, .551, .423, .266, .127, 2.057, .013, .038)
    panel(ink, -.37, .426, .119, .096, 2.056, .038, .024)

    # Rivulets fan rearwards from the tyre. Use independent runs for each
    # corner so the spots don't form a line or repeat across the bumper.
    rng = Random(407)
    for _ in range(330):
        z = rng.uniform(-.81, .8)
        y = .452 + .25*rng.random()**3
        r = rng.uniform(.0013,.0058)
        side(rng.choice(mud), [(z-r,y-r),(z+3*r,y+.7*r),(z,y+r)], .005)
    for d in (-1,1):
        for _ in range(175):
            z = rng.uniform(-.8,.83)
            y = rng.uniform(.383,.417)
            r = rng.uniform(.001,.005)
            polygon(rng.choice(mud), [(d*.907,q,p) for p,q in
                    [(z-r,y-r),(z+4*r,y+r),(z,y+r)]], (d,0,0))
        for _ in range(170):
            x = d*rng.uniform(.075,.706)
            y = .375+.15*rng.random()
            if (.401<x<.7 or -.45<x<-.3) and y<.498:
                continue
            r = rng.uniform(.001,.005)
            z = 2.061 + next(dz+(y-q)*(dz2-dz)/(q2-q)
                             for (q,dz),(q2,dz2) in zip(bands,bands[1:]) if q2<=y<=q)
            z -= max(0,abs(x)-.64)*.047
            polygon(rng.choice(mud),[(x-r,y-r,z+.002),(x+2*r,y,z+.004),
                                    (x,y+r,z+.005)],(0,0,1))
