const floor = box(60m, 0.2m, 60m).paint("#808080")
const crate = merge([box(0.8m, 0.8m, 0.8m).paint("#ff8040"), box(0.5m, 0.2m, 0.5m).at(0m, 0.5m, 0m).paint("#40302a")])
const post = revolve([point2(0m, 0m), point2(0.35m, 0m), point2(0.4m, 0.3m), point2(0.25m, 0.7m), point2(0.15m, 0.9m), point2(0m, 1m)], 32)
    .paint("#c0a040").material(1, 0.35).smooth(80deg)
const marker = revolve([point2(0m, 0m), point2(0.4m, 0m), point2(0m, 0.9m)], 24).paint("#3060c0").material(0, 0.5, "#102040")
const nodes = [object3d("floor", floor, point3(0m, -0.1m, 0m)), object3d("crate", crate, point3(0m, 0.4m, 0m)),
    object3d("post", post, point3(2m, 0m, 0m)), object3d("cone", marker, point3(4m, 0m, 0m))]
const view = perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)
video Look {
    sequence [sceneShot(scene3d(nodes, view, background = "#203040")
        .lit(point3(1m, 2m, 0.5m), sun = "#fff0e0", sunStrength = 2, sky = "#a0c0ff", skyStrength = 0.4)
        .withShadows().withLamp(point3(0m, 2.5m, 0m), "#ffb060", 8, 14m).graded(1, "aces"), 1s)]
}
export Look to "look.mp4" at 30fps
