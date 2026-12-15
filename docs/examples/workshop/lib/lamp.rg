use "finishes.rg"

// The base has a chamfered skirt, a recessed foot and a rotary switch.
fn stand(color: String, fine: Bool) -> Mesh {
    let sides = detail(fine, 72, 24)
    let base = revolve([
        point2(0m, 0.003m), point2(0.074m, 0.003m), point2(0.078m, 0.004m),
        point2(0.079m, 0.006m), point2(0.079m, 0.012m), point2(0.078m, 0.016m),
        point2(0.075m, 0.019m), point2(0.069m, 0.021m), point2(0.022m, 0.024m),
        point2(0.018m, 0.025m), point2(0.015m, 0.028m), point2(0.014m, 0.032m),
        point2(0m, 0.032m)
    ], sides).smooth(54deg)
    let foot = cylinder(0.071m, 0.003m, sides).smooth().at(0m, 0.0015m, 0m)
    let socket = cylinder(0.013m, 0.016m, sides).smooth().at(0m, 0.04m, 0m)
    let collar = cylinder(0.0105m, 0.004m, sides).smooth().at(0m, 0.05m, 0m)
    let dial = revolve([
        point2(0m, 0.022m), point2(0.011m, 0.022m), point2(0.011m, 0.024m),
        point2(0.013m, 0.025m), point2(0.013m, 0.033m), point2(0.012m, 0.034m),
        point2(0m, 0.034m)
    ], detail(fine, 36, 16)).smooth()
    let setting = box(0.0014m, 0.001m, 0.008m).at(0m, 0.0337m, 0.007m)
        .rotate(0deg, -33deg, 0deg)
    return merge([
        enamel(base, color).namedPart("base"),
        merge([foot, collar]).paint("#191822").namedPart("rubber"),
        brass(socket).namedPart("socket"),
        brass(dial).namedPart("dial").at(-0.021m, 0m, 0.044m),
        setting.paint("#282634").at(-0.021m, 0m, 0.044m).namedPart("indicator")
    ])
}

// The painted shell and the shallow diffuser turn about the brass pin at the origin.
fn bell(color: String, glow: Float, fine: Bool) -> Mesh {
    let sides = detail(fine, 96, 28)
    let shell = revolve([
        point2(0.009m, -0.021m), point2(0.009m, -0.016m),
        point2(0.025m, -0.016m), point2(0.035m, -0.017m),
        point2(0.049m, -0.020m), point2(0.062m, -0.025m),
        point2(0.074m, -0.032m), point2(0.085m, -0.041m),
        point2(0.094m, -0.051m), point2(0.101m, -0.062m),
        point2(0.106m, -0.074m), point2(0.108m, -0.085m),
        point2(0.108m, -0.093m), point2(0.107m, -0.095m),
        point2(0.105m, -0.096m), point2(0.101m, -0.096m),
        point2(0.100m, -0.094m), point2(0.104m, -0.089m),
        point2(0.102m, -0.074m), point2(0.091m, -0.053m),
        point2(0.071m, -0.036m), point2(0.047m, -0.024m),
        point2(0.03m, -0.021m)
    ], sides).smooth(53deg)
    let diffuser = revolve([
        point2(0m, -0.116m), point2(0.030m, -0.115m),
        point2(0.052m, -0.113m), point2(0.072m, -0.109m),
        point2(0.087m, -0.104m), point2(0.096m, -0.099m),
        point2(0.101m, -0.094m), point2(0.101m, -0.091m),
        point2(0m, -0.091m)
    ], sides).smooth(52deg)
    let ferrule = cylinder(0.016m, 0.013m, detail(fine, 40, 16)).smooth()
        .at(0m, -0.0095m, 0m)
    let pin = cylinder(0.011m, 0.039m, detail(fine, 40, 16)).smooth()
        .rotate(90deg, 0deg, 0deg)
    let screw = cylinder(0.006m, 0.042m, detail(fine, 32, 12)).smooth()
        .rotate(90deg, 0deg, 0deg)
    return merge([
        enamel(shell, color).namedPart("shade"),
        diffuser.paint("#ffefc8").material(0, 0.45, "#ffd59a", glow).namedPart("diffuser"),
        brass(merge([ferrule, screw])).namedPart("pivot"),
        pin.paint("#192332").material(0.32, 0.28).namedPart("axle")
    ])
}

fn hingeHeight(height: Length) -> Length {
    return 1m * clamp(height / 1m, 0.19, 0.6)
}
fn armSpan(reach: Length) -> Length {
    return 1m * clamp(reach / 1m, 0.16, 0.36)
}
fn hingeAngle(tilt: Angle) -> Angle {
    return 1deg * clamp(tilt / 1deg, -30, 30)
}

// The origin is under the foot. The lamp reaches toward -X.
// Height specifies the hinge centre. Reach sets both span and bend radius.
pub asset ArcLamp(height: Length = 0.306m, reach: Length = 0.214m, tilt: Angle = -15deg,
    color: String = "#df4923", glow: Float = 3.0, fine: Bool = true) -> Mesh {
    let y = hingeHeight(height)
    let span = armSpan(reach)
    let angle = hingeAngle(tilt)
    let spring = y + 0.026m
    let r = span / 2
    // Short straight knots at the shoulders prevent the spline from bowing the post.
    var bend = [point3(0m, 0.052m, 0m), point3(0m, spring - 0.025m, 0m)]
    for i in range(13) {
        bend = bend.append(point3(r * (cos(15deg * i) - 1), spring + r * sin(15deg * i), 0m))
    }
    let arc = curve3d(bend.append(point3(-span, y, 0m)))
        .tube(0.0065m, detail(fine, 16, 8), detail(fine, 3, 1)).smooth(58deg)
    return merge([
        stand(color, fine),
        brass(arc).namedPart("arm"),
        bell(color, clamp(glow, 0, 65504), fine).rotate(0deg, 0deg, angle).at(-span, y, 0m)
    ])
}

// A raster companion for a unit-scale ArcLamp in a lit scene. Use
// the same base position, yaw and dimensions as the visible lamp.
// The spot begins 4 mm beyond the diffuser, aligned with its axis.
pub fn withArcLight(scene: Scene3D, at: Point3 = point3(0m, 0m, 0m), yaw: Angle = 0deg,
    height: Length = 0.306m, reach: Length = 0.214m, tilt: Angle = -15deg,
    strength: Float = 0.032, color: String = "#ffcf92", shadows: Float = 1.0) -> Scene3D {
    let hinge = at.add(point3(-armSpan(reach), hingeHeight(height), 0m).rotated(yaw))
    let down = point3(0m, -1m, 0m).rotated(yaw, roll = hingeAngle(tilt))
    return scene.withSpot(hinge.add(down.scale(0.12)), hinge.add(down), color,
        strength, 0.85m, 57deg, 0.68, shadows)
}
