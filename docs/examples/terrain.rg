// The scene of Three.js's webgl_geometry_terrain example: land raised from noise, flown past in sand-colored haze.
input rock: Texture = noise(512, 2, 7, "#4a1808", "#f0a070", 6, true)
// Rock grain: a normal map of fine ridged noise, laid 48 times across the land.
input grain: Texture = relief(noise(512, 8, 11, "#000000", "#ffffff", 6, true), 40)

// The same cells, seed, layers and ridges as the image, so the land is darkest in its valleys.
const land = sheet(1000m, 1000m, 256, 256).raised(400m, 2, 7, 6, true).withTexture(rock).withNormalMap(grain, 0.6, 48).smoothTextures()
const peak = point3(190m, 62m, 140m)
const stage = scene3d([object3d("land", land, at = point3(0m, 0m, 0m))], perspective(point3(275m, 96m, 148m), peak, 60deg), "#efd1b5")
    .lit(point3(-1m, 0.7m, 0.6m), "#ffd8b8", 3.2, "#b05838", 0.12)
    .withShadows()
    .withHaze("#efd1b5", 0.011)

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
