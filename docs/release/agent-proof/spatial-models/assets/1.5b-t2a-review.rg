const color_body: String = control("#9851cb")
const part_body = box(12m, 3m, 5m).at(0m, 0m, 0m)
    .paint(color_body).material(0, 0.36).namedPart("body")

const color_feet: String = control("#f6bb32")
const part_feet = box(2m, 2m, 2m)
    .paint(color_feet).material(0, 0.36).namedPart("feet")
    .row(2, 6.56m).place(part_body, "below")

const color_eye: String = control("#fcf8ee")
const part_eye = sphere(1m).smooth().place(part_body, "front")
    .paint(color_eye).material(0, 0.36).namedPart("eye")

const Model = merge([part_body, part_feet, part_eye]).fitSize(0.4m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
