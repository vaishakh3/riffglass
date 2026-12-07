// The scene of Three.js's webgl_shaders_ocean example: a box over a moving sea under a low sun.
input sky: Texture = daylight(point3(0m, 0.0349m, -0.9994m), 10, 2, 0.005, 0.4)
input ripples: Texture = relief(noise(256, 8, 3, "#000000", "#ffffff", 4), 6)

const water = sheet(1000m, 1000m, 128, 128).paint("#001e0f").material(0.0, 0.08)
    .withNormalMap(ripples, 0.6).repeatTextures(60, 60).smoothTextures()
const sea = water.mirroring().waving([
    wave(60m, 0.8m, 20deg, 0.6),
    wave(31m, 0.5m, 65deg, 0.6),
    wave(18m, 0.3m, 340deg, 0.5),
    wave(9m, 0.15m, 110deg, 0.5)
])
// Beyond the waves a still sheet twenty times the size carries the sea to the horizon, below the lowest trough.
const far = sheet(1000m, 1000m, 8, 8).paint("#001e0f").material(0.0, 0.08)
const crate = box(30m, 30m, 30m).rotate(28.6deg, 0deg, 29.2deg).paint("#ffffff").material(0.0, 0.05)

const view = perspective(point3(30m, 30m, 100m), point3(0m, 10m, 0m), 55deg)
const stage = scene3d([
    object3d("sea", sea, at = point3(0m, 0m, 0m)),
    object3d("far", far, at = point3(0m, -1.2m, 0m), scale = 20),
    object3d("crate", crate, at = point3(0m, 21.8m, 0m)).motion([
        poseKey(0s, at = point3(0m, 5m, 0m)),
        poseKey(1s, at = point3(0m, 21.8m, 0m)),
        poseKey(2s, at = point3(0m, 23.2m, 0m), yaw = 20deg),
        poseKey(3s, at = point3(0m, 7.8m, 0m), yaw = 40deg),
        poseKey(4s, at = point3(0m, -10.1m, 0m), yaw = 60deg),
        poseKey(5s, at = point3(0m, -14.2m, 0m), yaw = 80deg),
        poseKey(6s, at = point3(0m, -0.6m, 0m), yaw = 100deg)
    ], easing = "smooth")
], view)
    .lit(point3(0m, 0.0349m, -0.9994m), sunStrength = 0, skyStrength = 1)
    .withSkyImage(sky, 1, true)
    .graded(0.5, "aces")

video Ocean { sequence [sceneShot(stage, duration = 6s)] }
export Ocean to "ocean.mp4" at 30fps
