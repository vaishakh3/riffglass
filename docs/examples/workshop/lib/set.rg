// A studio with a north-facing softbox and a narrow vertical strip for brass.
pub fn workshopLight(items: List<Node3D>, camera: View3D, focus: Point3 = point3(0m, 0.12m, 0m),
    intensity: Float = 1.0, sky: String = "#c4e2ff") -> Scene3D {
    let gain = clamp(intensity, 0.0, 8.0)
    return scene3d(items, camera, "#818e93")
        .lit(point3(-0.9m, 0.74m, 0.41m), "#ffedcc", gain * 2.7, sky, gain * 0.28)
        .withPanel(point3(-0.75m, 0.78m, 0.52m), focus, 0.78m, 0.85m, "#fffffe", gain * 2.5)
        .withPanel(point3(0.68m, 0.6m, 0.32m), focus, 0.26m, 0.76m, "#daf1ff", gain * 3.6, -9deg)
        .graded(0.67, "aces")
}

// Aim a camera around a target measured in scene coordinates. Zero
// azimuth looks straight along -Z. Positive moves the eye toward +X.
pub fn catalogueView(target: Point3 = point3(0m, 0.16m, 0m), distance: Length = 1.29m,
    azimuth: Angle = 12deg, elevation: Angle = 20deg, fov: Angle = 26deg) -> View3D {
    let r = distance * cos(elevation)
    let eye = point3(target.x + r * sin(azimuth), target.y + distance * sin(elevation),
        target.z + r * cos(azimuth))
    return perspective(eye, target, fov)
}
