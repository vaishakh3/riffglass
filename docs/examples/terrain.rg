// The scene of Three.js's webgl_geometry_terrain example: land raised from noise, flown past in sand-colored haze.
input rock: Texture = noise(512, 2, 7, "#2a0c04", "#e0a078", 6, true)

// The same cells, seed, layers and ridges as the image, so the land is darkest in its valleys.
const land = sheet(1000m, 1000m, 256, 256).raised(400m, 2, 7, 6, true).withTexture(rock).smoothTextures()
const peak = point3(190m, 62m, 140m)
const stage = scene3d([object3d("land", land, at = point3(0m, 0m, 0m))], perspective(point3(275m, 96m, 148m), peak, 60deg), "#efd1b5")
    .lit(point3(1m, 1m, 1m), "#fff0e0", 2.2, "#f0d8c0", 0.35)
    .withShadows()
    .withHaze("#efd1b5", 0.01875)

video Terrain {
    sequence [
        sceneShot(stage, duration = 6s).withViews([
            viewKey(0s, perspective(point3(275m, 96m, 148m), peak, 60deg)),
            viewKey(2s, perspective(point3(250m, 78m, 175m), peak, 60deg)),
            viewKey(4s, perspective(point3(225m, 60m, 202m), peak, 60deg)),
            viewKey(6s, perspective(point3(200m, 50m, 229m), peak, 60deg))
        ], "curved")
    ]
}
export Terrain to "terrain.mp4" at 30fps
