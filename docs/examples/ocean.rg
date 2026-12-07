// The scene of Three.js's webgl_shaders_ocean example: a box over a moving sea under a low sun.
input sky: Texture = daylight(point3(0m, 0.0349m, -0.9994m), 10, 2, 0.005, 0.4)
input ripples: Texture = relief(noise(512, 32, 3, "#000000", "#ffffff", 4), 4)

// Fine ripples drift over the swell: the normal image is read four times at different sizes and speeds, as Three.js's Water reads its own.
const water = sheet(1000m, 1000m, 128, 128).paint("#001e0f").material(0.0, 0.08).mirroring().drifting(ripples)
const sea = water.waving([
    wave(60m, 0.8m, 20deg, 0.6),
    wave(31m, 0.5m, 65deg, 0.6),
    wave(18m, 0.3m, 340deg, 0.5),
    wave(9m, 0.15m, 110deg, 0.5)
])
// Beyond the waves a still sheet twenty times the size carries the sea to the horizon, below the lowest trough.
const far = sheet(1000m, 1000m, 8, 8).paint("#001e0f").material(0.0, 0.08).mirroring().drifting(ripples)
const crate = box(30m, 30m, 30m).paint("#ffffff").material(0.0, 0.05)

const view = perspective(point3(30m, 30m, 100m), point3(0m, 10m, 0m), 55deg)
const stage = scene3d([
    object3d("sea", sea, at = point3(0m, 0m, 0m)),
    object3d("far", far, at = point3(0m, -1.2m, 0m), scale = 20),
    // The box rises and falls 20 m about 5 m and turns half a radian a second about two of its axes, as Three.js's does.
    object3d("crate", crate, at = point3(0m, 5m, 0m)).tumbling(28.65deg, 29.22deg).motion([
        poseKey(0s, at = point3(0m, 5m, 0m)),
        poseKey(0.5s, at = point3(0m, 14.6m, 0m)),
        poseKey(1s, at = point3(0m, 21.8m, 0m)),
        poseKey(1.5s, at = point3(0m, 24.9m, 0m)),
        poseKey(2s, at = point3(0m, 23.2m, 0m)),
        poseKey(2.5s, at = point3(0m, 17m, 0m)),
        poseKey(3s, at = point3(0m, 7.8m, 0m)),
        poseKey(3.5s, at = point3(0m, -2m, 0m)),
        poseKey(4s, at = point3(0m, -10.1m, 0m)),
        poseKey(4.5s, at = point3(0m, -14.6m, 0m)),
        poseKey(5s, at = point3(0m, -14.2m, 0m)),
        poseKey(5.5s, at = point3(0m, -9.1m, 0m)),
        poseKey(6s, at = point3(0m, -0.6m, 0m))
    ])
], view)
    .lit(point3(0m, 0.0349m, -0.9994m), sunStrength = 0, skyStrength = 1)
    .withSkyImage(sky, 1, true)
    .graded(0.5, "aces")

video Ocean { sequence [sceneShot(stage, duration = 6s)] }
export Ocean to "ocean.mp4" at 30fps
