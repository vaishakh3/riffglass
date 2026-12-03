const origin = point3(0m, 0m, 0m)
const prop = object3d("signal", box(1m, 1m, 1m), origin)

fn installation(eye: Point3) -> Scene3D {
    return scene3d([prop], perspective(eye, origin))
}

video Broadcast {
    let wide = sceneShot(installation(point3(5m, 3m, 6m)), duration = 3s)
    let detail = sceneShot(installation(point3(2m, 1m, 2m)), duration = 3s)
    let inset = wide.overlay(detail, at = 0s, x = 0.68, y = 0.05, width = 0.29, height = 0.30)
    let picture = dissolve(inset, detail, overlap = 500ms)
    let title = label("KINETIC SIGNAL", duration = 5s, color = "#d7fa86", size = 21px)
    sequence [picture.overlay(title, at = 250ms, x = 0.03, y = 0.06, width = 0.32, height = 0.10)]
}

video Scope {
    let wide = sceneShot(installation(point3(5m, 3m, 6m)), duration = 3s)
    let detail = sceneShot(installation(point3(2m, 1m, 2m)), duration = 3s)
    let aperture = ellipseMask(x = 0.04, y = 0.04, width = 0.92, height = 0.92, feather = 0.035)
    let rim = shape(ellipseMask(), 3s, fill = "#ae8be7")
    let scope = rim.overlay(detail, at = 0s, mask = aperture)
    sequence [wide.overlay(scope, at = 0s, x = 0.57, y = 0.09, width = 0.37, height = 0.65)]
}

export Broadcast to "film/broadcast.mp4" at 30fps
export Scope to "film/scope.mp4" at 30fps
