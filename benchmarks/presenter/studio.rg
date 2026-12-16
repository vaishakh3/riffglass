// One shot with a three-panel studio rig. Edit the angles and colors here.


// VOICE
const lens = perspective(point3(0.001m, 0.741m, 1.31m), point3(0m, 0.681m, 0.079m), 23.2deg)
const lightAim = point3(0m, 0.709m, 0.115m)
fn portrait(eye: View3D) -> Scene3D {
    return scene3d([
        bodyRoot, presenterOutfit, presenterHair, presenterFace, presenterBrows, presenterEyes, presenterOral
    ], eye, "#817269")
        .lit(point3(-0.36m, 0.44m, 0.65m), "#ffe2d0", 0.04, "#d6e4ff", 0.24)
        .withPanel(point3(-0.53m, 1.072m, 0.596m), lightAim, 0.64m, 0.85m, "#fff2e3", 4.84)
        .withPanel(point3(0.53m, 0.84m, 0.5m), lightAim, 0.32m, 0.72m, "#d5e8ff", 1.27)
        .withPanel(point3(0.26m, 1.18m, -0.17m), lightAim, 0.35m, 0.41m, "#ffcca2", 9.2)
        .graded(0.96, "aces")
}

video Mira { sequence [sceneShot(portrait(lens), 5s).narrate(voice, at = 0s)] }
export Mira to "mira.mp4" at 24fps
