// After Three.js's webgl_gpgpu_water example: drops spread rings that meet and bounce off the pool's walls, balls ride them, and one crosses the pool leaving a wake.
input sky: Texture = daylight(point3(1m, 0.5m, -1m), 4, 1.5)

// The water is stepped through time on a grid by the "plain" rule, which keeps its rings crisp: they meet, bounce off the walls and pass on what they carry.
// It is clear: the tiled floor 2.5 m down shows through it, fainter where the way through the water is longer.
const water = sheet(24m, 24m, 256, 256).paint("#0b3a5a").material(0.0, 0.06).mirroring(1.5).clear(4m).stepped([
    ripple(point3(-4m, 0m, 2m), 0s, 0.7m, 2.4m),
    ripple(point3(5m, 0m, -3m), 1s, 0.7m, 2.4m),
    ripple(point3(0m, 0m, 6m), 2s, 0.7m, 2.4m),
    ripple(point3(-7m, 0m, -6m), 3s, 0.7m, 2.4m),
    ripple(point3(3m, 0m, 3m), 4s, 0.7m, 2.4m),
    // The wake of the white ball, along the path it is moved on below.
    wake(point3(-10m, 0m, 9m), point3(8m, 0m, 5m), 0.5s, 5.5s, 0.6m, 2m)
], 24m, 24m, 2.4, 6s, 256, "plain")
const pool = object3d("water", water, at = point3(0m, 0m, 0m))
// The pool: a tiled floor, where the ripples gather the sun into bright lines, and four walls that stand 0.6 m over the water.
input tiles: Texture = checker(256, 8, "#e8eef0", "#9fc4cc")
const floor = sheet(24m, 24m, 1, 1).withTexture(tiles).material(0.0, 0.8)
const stone = box(26m, 4m, 1m).paint("#c9c2b4").material(0.0, 0.9)
const side = box(1m, 4m, 24m).paint("#c9c2b4").material(0.0, 0.9)
const ball = sphere(0.9m, 32).smooth().paint("#ffd24a").material(0.0, 0.25)
const view = perspective(point3(0m, 9m, 17m), point3(0m, 0m, 0m), 50deg)
const stage = scene3d([
    pool,
    object3d("floor", floor, at = point3(0m, -2.5m, 0m)),
    object3d("north", stone, at = point3(0m, -1.4m, -12.45m)),
    object3d("south", stone, at = point3(0m, -1.4m, 12.45m)),
    object3d("west", side, at = point3(-12.45m, -1.4m, 0m)),
    object3d("east", side, at = point3(12.45m, -1.4m, 0m)),
    object3d("a", ball, at = point3(-2m, 0.25m, -1m)).floating(pool),
    object3d("b", ball.paint("#ff6a4a"), at = point3(3.5m, 0.25m, 1.5m)).floating(pool),
    object3d("c", ball.paint("#f4f4f4"), at = point3(-10m, 0.25m, 9m)).motion([
        poseKey(0s, at = point3(-10m, 0.25m, 9m)),
        poseKey(0.5s, at = point3(-10m, 0.25m, 9m)),
        poseKey(5.999s, at = point3(8m, 0.25m, 5m))
    ]).floating(pool)
], view)
    .lit(point3(1m, 2m, -1m), "#fff4e0", 2.5, "#ffffff", 0.6)
    .withShadows(1)
    .withSkyImage(sky, 1, true)
    .graded(0.3, "aces")

video Pond { sequence [sceneShot(stage, duration = 6s)] }
export Pond to "pond.mp4" at 30fps
