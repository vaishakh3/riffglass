const post = box(0.4m, 1.6m, 0.4m).paint("#ef652f")
const markers = objectGrid(range(4096).map(i =>
    object3d("post" + text(i), post, point3(2m, 0.8m, (2048 - i) * 2m))), 16m)

record Run(z: Length)
system advance(state: Run, input: WorldInput) -> Run {
    // Loop before the corridor reaches the final row.
    if state.z <= -4000m { return Run(3999.5m) }
    return Run(state.z - 0.5m)
}
fn draw(state: Run) -> Scene3D {
    let eye = point3(0m, 1.4m, state.z)
    let ahead = point3(0m, 1.4m, state.z - 40m)
    let close = markers.along(eye, ahead, 3m)
    return scene3d(close, perspective(eye, ahead), "#132f49")
        .lit(point3(-3m, 4m, 1m)).withHaze("#132f49", 0.055)
}
game Markers {
    initial = Run(0m)
    step = advance
    draw = draw
    tickRate = 30
}
export Markers to "markers.html"
