// Terrain probe. Walk and jump with the arrows and Space.
// The floating shell follows a Walker. The cyan ring stays on the snow.
input surfaceMap: Texture = noise(32, 4, 109)
const ground = heightField(surfaceMap, 14m, 9m, 1.3m).at(1m, -0.4m, 0m)
// One contour line per 15 cm of altitude.
const line = fieldInput("y").scale(6.666667).wave().smoothstep(0.956, 1)
const tint = fieldInput("y").smoothstep(-0.4, 0.9)
const snow = colorField("#508eae").mix(colorField("#e8f6fd"), tint).mix(colorField("#35748c"), line.scale(0.61))
const fieldMesh = ground.mesh().withSurface(surface(snow))
const shell = roundedBox(0.37m, 0.46m, 0.32m, 0.1m).paint("#ff5727").material(0, 0.28)
const eye = roundedBox(0.33m, 0.21m, 0.1m, 0.04m).paint("#1b2534").material(0.18, 0.4)
const lights = box(0.16m, 0.025m, 0.04m).paint("#ffffff").material(emissive = "#75f7ff")
const block = merge([shell, eye.at(0m, 0.05m, 0.132m), lights.at(0m, 0.05m, 0.18m)])
const ring = torus(0.27m, 0.021m).paint("#054d69").material(emissive = "#0082c4").castsShadow(false)
const walls = collisionWorld([])
const start = point3(-2m, ground.heightAt(-2m, 0m) + 0.4m, 0m)
record Run(hiker: Walker, foot: TerrainHit, sensor: Option<TerrainHit>)

fn place(hiker: Walker) -> Run {
    let x = hiker.at.x
    let z = hiker.at.z
    return Run(hiker, ground.surfaceAt(x, z), ground.raycast(point3(x, 5m, z), point3(x, -5m, z)))
}

system travel(state: Run, input: WorldInput) -> Run {
    let next = walls.walkOn(ground, state.hiker, input.axisX, -input.axisY, input.action, input.dt,
        maxSlope = 75deg, id = "tundra")
    if next.at.y < -2m { return place(next.movedTo(start)) }
    return place(next)
}

fn draw(state: Run) -> Scene3D {
    let focus = state.hiker.at
    var nodes = [
        object3d("field", fieldMesh, point3(0m, 0m, 0m)),
        object3d("walker", block, focus)
    ]
    match state.sensor {
        Some(hit) {
            let heading = atan2(hit.normalX, hit.normalZ)
            nodes = nodes.append(object3d("marker", ring, hit.at.add(point3(0m, 0.038m, 0m)),
                yaw = heading, pitch = hit.slope))
        }
        None {}
    }
    let view = perspective(focus.add(point3(1m, 1.45m, 3m)), focus)
    return scene3d(nodes, view, "#5f9bc5")
        .lit(point3(-3m, 4m, -1m), "#ffdda1", 1.36, "#d4e5ff", 0.58)
        .withShadows().withShadowMaps(512, 1).withHaze("#bcddef", 0.057).graded(0.76, "aces")
}

fn gauge(state: Run) -> List<HudItem> {
    let angle = text(state.foot.slope / 1deg, 1) + "°"
    return [hudText("SLOPE    " + angle, 0.05, 0.06, 19px, "#102843")]
}

game Summit {
    initial = place(walker(start, point3(0.16m, 0.4m, 0.16m)))
    tickRate = 30
    saveVersion = 1
    step = travel
    draw = draw
    hud = gauge
    instructions = "Move with the arrows. Jump with Space. Watch the ring follow the slope."
}
export Summit to "summit.html"
