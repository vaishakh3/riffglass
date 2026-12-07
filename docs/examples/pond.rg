// After Three.js's webgl_gpgpu_water example: drops spread rings that bounce off the pool's walls, and balls ride them.
input sky: Texture = daylight(point3(1m, 0.5m, -1m), 4, 1.5)

const water = sheet(24m, 24m, 192, 192).paint("#0b3a5a").material(0.0, 0.06).mirroring(1.5).waving([
    ripple(point3(-4m, 0m, 2m), 0s, 0.25m, 1.2m, 2.2, 4s),
    ripple(point3(5m, 0m, -3m), 1s, 0.3m, 1.2m, 2.2, 4s),
    ripple(point3(0m, 0m, 6m), 2s, 0.22m, 1m, 2.2, 4s),
    ripple(point3(-7m, 0m, -6m), 3s, 0.3m, 1.2m, 2.2, 4s),
    ripple(point3(3m, 0m, 3m), 4s, 0.25m, 1m, 2.2, 4s)
]).walled(24m, 24m)
const pool = object3d("water", water, at = point3(0m, 0m, 0m))
const ball = sphere(0.9m, 32).smooth().paint("#ffd24a").material(0.0, 0.25)
const view = perspective(point3(0m, 9m, 17m), point3(0m, 0m, 0m), 50deg)
const stage = scene3d([
    pool,
    object3d("a", ball, at = point3(-2m, 0.25m, -1m)).floating(pool),
    object3d("b", ball.paint("#ff6a4a"), at = point3(3.5m, 0.25m, 1.5m)).floating(pool),
    object3d("c", ball.paint("#f4f4f4"), at = point3(0.5m, 0.25m, -4.5m)).floating(pool)
], view)
    .lit(point3(1m, 0.5m, -1m), "#fff4e0", 2, "#ffffff", 1)
    .withSkyImage(sky, 1, true)
    .graded(0.35, "aces")

video Pond { sequence [sceneShot(stage, duration = 6s)] }
export Pond to "pond.mp4" at 30fps
