const floor = box(12m, 0.2m, 12m).paint("#7a8a70")
const block = box(1m, 1m, 1m).paint("#ff8040")
const post = wheel(0.25m, 2.4m, sides = 32).paint("#d8d8e0").material(1, 0.25).smooth(60deg)
const dome = revolve([point2(0m, 0m), point2(0.9m, 0m), point2(0.85m, 0.35m), point2(0.6m, 0.7m), point2(0.3m, 0.88m), point2(0m, 0.95m)], 40).paint("#c03030").material(0, 0.3).smooth(70deg)
const gold = revolve([point2(0m, 0m), point2(0.5m, 0m), point2(0.55m, 0.3m), point2(0.4m, 0.7m), point2(0.2m, 0.9m), point2(0m, 1m)], 40).paint("#ffc040").material(1, 0.35).smooth(70deg)
const lamp = box(0.3m, 0.3m, 0.3m).paint("#ffffff").material(0, 1, "#fff0a0")
const view = perspective(point3(5m, 3.2m, 6m), point3(0m, 0.5m, 0m), 40deg)
const nodes = [
    object3d("floor", floor, point3(0m, -0.1m, 0m)),
    object3d("block", block, point3(-1.5m, 0.5m, 0m), yaw = 20deg),
    object3d("post", post, point3(0m, 1.2m, -1.5m)),
    object3d("dome", dome, point3(1.2m, 0m, 0.8m)),
    object3d("gold", gold, point3(-0.3m, 0m, 1.6m)),
    object3d("lamp", lamp, point3(2.6m, 0.15m, -0.8m))
]
video Look { sequence [
    sceneShot(scene3d(nodes, view, background = "#a8c4e0").lit(point3(-2m, 3m, 1.5m), sun = "#fff2dc", sunStrength = 2.2, sky = "#a8c4e0", skyStrength = 0.5).withShadows().withFog("#a8c4e0", 8m, 30m).graded(1, "aces"), 1s),
    sceneShot(scene3d(nodes, view, background = "#0a1020").lit(point3(-2m, 3m, 1.5m), sun = "#8090c0", sunStrength = 0.15, sky = "#203050", skyStrength = 0.2)
            .withLamp(point3(2.6m, 0.6m, -0.8m), "#ffd080", 4, 6m)
            .withSpot(point3(-0.3m, 4m, 3m), point3(-0.3m, 0.5m, 1.6m), "#ffffff", 30, 10m, 22deg, 0.5)
            .withBloom(0.6, 1).graded(1.2, "aces"), 1s),
    sceneShot(scene3d(nodes, view, background = "#a8c4e0"), 1s)] }
export Look to "lit-yard.mp4" at 30fps
