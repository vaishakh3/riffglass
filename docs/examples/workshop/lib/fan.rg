use "finishes.rg"

// One rolled blade based on an airfoil path. Twist relaxes toward the tip.
// The wheel lies in XY and turns about its own +Z axle.
pub asset FanRotor(blades: Int = 4, vane: String = "#ffdc97", fine: Bool = true) -> Mesh {
    let n = round(clamp(blades, 3, 6))
    let r = detail(fine, 48, 16)
    let blade = curve3d([
        point3(0m, 0.019m, 0m), point3(-0.003m, 0.031m, 0m),
        point3(-0.008m, 0.057m, 0m), point3(-0.006m, 0.079m, 0m),
        point3(0.003m, 0.096m, 0m), point3(0.016m, 0.108m, 0m),
        point3(0.026m, 0.114m, 0m), point3(0.032m, 0.116m, 0m)
    ]).sweep([
        point2(0.007m, 0.003m), point2(0.015m, 0.003m),
        point2(0.028m, 0.003m), point2(0.036m, 0.0026m),
        point2(0.035m, 0.0024m), point2(0.022m, 0.002m),
        point2(0.009m, 0.0017m), point2(0.002m, 0.001m)
    ], detail(fine, 16, 8), detail(fine, 3, 2), twist = 21deg, roll = -31deg)
        .smooth(73deg)
    let bush = revolve([
        point2(0m, -0.0095m), point2(0.022m, -0.0095m), point2(0.024m, -0.007m),
        point2(0.024m, 0.006m), point2(0.022m, 0.012m), point2(0.018m, 0.017m),
        point2(0.011m, 0.02m), point2(0m, 0.022m)
    ], r).smooth(54deg).rotate(90deg, 0deg, 0deg)
    return merge([enamel(blade, vane).namedPart("vane").radial(n, 0m, "z"),
        brass(bush).namedPart("boss")])
}

fn fanGuard(color: String, fine: Bool) -> Mesh {
    let r = detail(fine, 72, 32)
    let k = detail(fine, 8, 6)
    let rib = curve3d([
        point3(0.007m, 0.016m, 0.041m), point3(0.015m, 0.049m, 0.04m),
        point3(0.014m, 0.101m, 0.035m), point3(0.004m, 0.128m, 0.029m),
        point3(0m, 0.136m, 0.02m), point3(0m, 0.138m, 0m), point3(0m, 0.136m, -0.02m),
        point3(-0.008m, 0.12m, -0.029m), point3(-0.022m, 0.067m, -0.034m),
        point3(-0.013m, 0.024m, -0.035m)
    ]).tube(0.00125m, detail(fine, 6, 4), detail(fine, 2, 1))
        .smooth(72deg).radial(detail(fine, 12, 8), 0m, "z")
    let rim = torus(0.138m, 0.0045m, r, k).rotate(90deg, 0deg, 0deg).smooth()
    let arc = torus(0.092m, 0.0018m, r, 6).rotate(90deg, 0deg, 0deg).smooth().at(0m, 0m, 0.036m)
    let badge = cylinder(0.024m, 0.009m, r).rotate(90deg, 0deg, 0deg).smooth().at(0m, 0m, 0.042m)
    let face = cylinder(0.022m, 0.002m, r).rotate(90deg, 0deg, 0deg).at(0m, 0m, 0.0475m)
    let icon = extrude([point2(0m, -0.014m), point2(0.004m, -0.003m), point2(0.012m, 0m),
        point2(0.004m, 0.003m), point2(0m, 0.014m), point2(-0.004m, 0.003m),
        point2(-0.012m, 0m), point2(-0.004m, -0.003m)], 0.001m).at(0m, 0m, 0.049m)
    return merge([brass(merge([rib, arc])).namedPart("guard"), enamel(rim, color).namedPart("rim"),
        brass(merge([badge, icon])).namedPart("star"), enamel(face, color).namedPart("badge")])
}

fn fanNacelle(color: String, fine: Bool) -> Mesh {
    let r = detail(fine, 56, 18)
    let shell = revolve([
        point2(0m, -0.071m), point2(0.019m, -0.068m), point2(0.031m, -0.059m),
        point2(0.039m, -0.046m), point2(0.042m, -0.023m), point2(0.042m, 0.012m),
        point2(0.04m, 0.027m), point2(0.035m, 0.04m), point2(0.028m, 0.048m),
        point2(0.026m, 0.051m), point2(0m, 0.051m)
    ], r).smooth(51deg).rotate(90deg, 0deg, 0deg)
    let bands = torus(0.042m, 0.0014m, r, 6).smooth().row(3, 0.0024m, "y")
        .rotate(90deg, 0deg, 0deg).at(0m, 0m, -0.012m)
    let axle = cylinder(0.009m, 0.0205m, r).rotate(90deg, 0deg, 0deg).at(0m, 0m, 0.06125m)
    let end = cylinder(0.012m, 0.004m, detail(fine, 28, 12)).smooth().rotate(0deg, 0deg, 90deg)
    let pin = merge([cylinder(0.008m, 0.12m, r).rotate(0deg, 0deg, 90deg).smooth(), end.row(2, 0.12m)])
    let button = cylinder(0.004m, 0.018m, 12).at(0m, 0.0445m, -0.036m)
    let cap = cylinder(0.009m, 0.005m, 16).at(0m, 0.056m, -0.036m)
    return merge([enamel(shell, color).namedPart("motor"), brass(pin).namedPart("pivot"),
        brass(merge([button, cap])).namedPart("button"), brass(axle).namedPart("shaft"),
        bands.paint("#142536").material(0.44, 0.36).namedPart("vents")])
}

// The two yoke bearings touch the motor's hinge pin on its stop faces.
fn fanYoke(color: String, fine: Bool) -> Mesh {
    let arm = curve3d([
        point3(-0.052m, -0.009m, 0m), point3(-0.052m, -0.041m, 0m),
        point3(-0.047m, -0.056m, 0m), point3(-0.032m, -0.065m, 0m),
        point3(0m, -0.069m, 0m), point3(0.032m, -0.065m, 0m),
        point3(0.047m, -0.056m, 0m), point3(0.052m, -0.041m, 0m),
        point3(0.052m, -0.009m, 0m)
    ]).tube(0.007m, detail(fine, 12, 6), detail(fine, 3, 1), flatten = 1.3).smooth(68deg)
    let collars = revolve([point2(0.0083m, -0.008m), point2(0.013m, -0.008m),
        point2(0.015m, -0.006m), point2(0.015m, 0.006m), point2(0.013m, 0.008m),
        point2(0.0083m, 0.008m)], detail(fine, 32, 12)).smooth(46deg)
        .rotate(0deg, 0deg, 90deg).row(2, 0.088m)
    return enamel(merge([arm, collars]), color).namedPart("yoke")
}

fn fanHeight(height: Length) -> Length {
    return 1m * clamp(height / 1m, 0.198, 0.36)
}

fn fanTilt(tilt: Angle) -> Angle {
    return 1deg * clamp(tilt / 1deg, -24, 8)
}

// Height is measured to the center of the horizontal tilt pin.
pub asset FanStand(height: Length = 0.218m, color: String = "#147770", fine: Bool = true) -> Mesh {
    let h = fanHeight(height)
    let r = detail(fine, 56, 20)
    let base = revolve([point2(0m, 0.004m), point2(0.085m, 0.004m), point2(0.086m, 0.006m),
        point2(0.085m, 0.012m), point2(0.082m, 0.017m), point2(0.077m, 0.021m),
        point2(0.069m, 0.024m), point2(0m, 0.024m)], r).smooth(54deg).scale(1, 1, 1.17)
    let foot = cylinder(0.082m, 0.004m, r).smooth().scale(1, 1, 1.17).at(0m, 0.002m, 0m)
    let stalk = loft([
        section(0.024m, 0.082m, 0.094m, y = 0.021m),
        section(0.029m, 0.069m, 0.077m, y = 0.023m),
        section(0.043m, 0.05m, 0.056m, y = 0.026m),
        section(h * 0.39, 0.034m, 0.038m, y = 0.03m),
        section(h - 0.103m, 0.029m, 0.034m, y = 0.018m),
        section(h - 0.082m, 0.027m, 0.024m, y = 0.006m),
        section(h - 0.069m, 0.02m, 0.015m)
    ], detail(fine, 28, 10), detail(fine, 3, 1)).rotate(-90deg, 0deg, 0deg).smooth(55deg)
    var dial = cylinder(0.014m, 0.009m, r).at(0m, 0.0285m, 0.053m).smooth()
    if fine {
        let mark = box(0.0018m, 0.001m, 0.005m).at(0m, 0.0245m, 0.02m)
        let marks = range(7).map(i => mark.rotate(0deg, (i - 3) * 23deg, 0deg))
        dial = merge([dial, merge(marks).at(0m, 0m, 0.053m)])
    }
    let notch = box(0.002m, 0.001m, 0.011m).at(0m, 0.0335m, 0.006m)
        .rotate(0deg, 23deg, 0deg).at(0m, 0m, 0.053m)
    return merge([enamel(merge([base, stalk]), color).namedPart("stand"), fanYoke(color, fine).at(0m, h, 0m),
        brass(dial).namedPart("dial"),
        merge([foot, notch]).paint("#111822").namedPart("rubber")])
}

// Pivots around X at the origin. Add the wheel at +81 mm along Z.
pub asset FanHead(color: String = "#147770", fine: Bool = true) -> Mesh {
    return merge([fanGuard(color, fine).at(0m, 0m, 0.081m), fanNacelle(color, fine)])
}

pub asset DeskFan(height: Length = 0.218m, tilt: Angle = -11deg, phase: Angle = 12deg,
    blades: Int = 4, color: String = "#147770", vane: String = "#ffdc97", fine: Bool = true) -> Mesh {
    let rotor = FanRotor(blades, vane, fine).rotate(0deg, 0deg, phase).at(0m, 0m, 0.081m)
    let head = merge([FanHead(color, fine), rotor]).rotate(fanTilt(tilt), 0deg, 0deg)
    return merge([FanStand(height, color, fine), head.at(0m, fanHeight(height), 0m)])
}

// Cache the three meshes as inputs. Match height to FanStand, then set phase in a game
// or pass spin as the roll per second for a film. Positive tilt points at the desk.
pub fn fanNodes(id: String, stand: Mesh, head: Mesh, rotor: Mesh, at: Point3 = point3(0m, 0m, 0m),
    height: Length = 0.218m, tilt: Angle = -11deg, phase: Angle = 12deg,
    yaw: Angle = 0deg, scale: Float = 1.0, spin: Angle = 0deg) -> List<Node3D> {
    let axle = id + "Head"
    let mount = object3d(id, stand, at, yaw = yaw, scale = scale)
    let motor = object3d(axle, head, point3(0m, fanHeight(height), 0m), id, pitch = fanTilt(tilt))
    let wheel = object3d(id + "Rotor", rotor, point3(0m, 0m, 0.081m), axle, roll = phase)
    if spin == 0deg { return [mount, motor, wheel] }
    return [mount, motor, wheel.tumbling(0deg, spin)]
}
