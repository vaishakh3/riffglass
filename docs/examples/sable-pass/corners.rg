use "blackwater-shot.rg"
const centre = point3(0m, 0m, 0m)

// A body-mounted camera runs outside the rear arch and dips into the spray.
// Follow the unsprung hub while the shell and ground travel around it.
pub video BlackwaterContact {
    let rim = perspective(point3(2.46m, 0.58m, 1.89m), centre, 34deg).rolled(-5deg)
    let low = perspective(point3(1.84m, 0.24m, 2.38m), centre, 39deg).rolled(3deg)
    let track = perspective(point3(1.48m, 0.26m, 3.03m), centre, 35deg).rolled(6deg)
    let plate = runShot(splash = true).trim(1.38s, 1.98s)
        .withViews([viewKey(0s, rim), viewKey(0.38s, low, "linear"), viewKey(0.6s, track, "linear")], "curved")
        .mountedOn("bw-driver").aimedAt("bw-wheel-rr", 0.022m, 9ms).focusedOn("bw-wheel-rr", 0m)
        .withPanel(point3(2.8m, 1.9m, -0.69m), centre, 2.84m, 1.68m, "#ffe3c7", 3.4, space = "target")
        .withLens(0.026m, samples = 8, blades = 7, smooth = false, sampling = "joint")
        .withBloom(0.21, 0.88).graded(1.08, "aces").withShutter(164deg)
        .retime(3, 10).shot("contact")
    sequence [plate]
}

// Begin inverted to meet the miniature car in the bead. Unwind the horizon
// as the camera passes the outside of the bend.
pub video BlackwaterRoll {
    let a = perspective(point3(2.68m, 1.66m, 5.15m), centre, 40deg).rolled(177deg)
    let b = perspective(point3(4.31m, 2.59m, 4.15m), centre, 55deg).rolled(132deg)
    let c = perspective(point3(4.52m, 4.73m, 1.54m), centre, 58deg).rolled(58deg)
    let d = perspective(point3(4.52m, 2.65m, 0.81m), centre, 53deg).rolled(12deg)
    let e = perspective(point3(3.63m, 1.14m, 4.27m), centre, 44deg).rolled(-5deg)
    let f = perspective(point3(2.08m, 0.84m, 7.19m), centre, 37deg).rolled(-1deg)
    let bend = runShot().trim(0.74s, 3.24s)
        .withViews([viewKey(0s, a), viewKey(0.37s, b, "linear"), viewKey(0.81s, c, "linear"),
            viewKey(1.21s, d, "linear"), viewKey(1.83s, e, "linear"), viewKey(2.5s, f, "linear")], "curved")
        .mountedOn("bw-camera-rail").aimedAt("bw-car", 0.65m, 9ms).focusedOn("bw-car", 0.58m)
        .withPanel(point3(3.16m, 3.7m, -0.79m), centre, 4.25m, 1.4m, "#c5dffe", 3.6, space = "target")
        .withLens(0.021m, samples = 6, blades = 7, smooth = false, sampling = "joint")
        .withHaze("#91bad9", 0.032, "srgb").withMist(59m, "#94b8da", 0.52, 14, 0.57m, 5.2m)
        .graded(0.90, "aces").withShutter(130deg).shot("inversion")
    sequence [bend]
}
