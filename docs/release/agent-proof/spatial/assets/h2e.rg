const color_body: String = control("#582f74")
const part_body = box(6m, 4m, 4m).at(0m, 0m, 0m)
    .paint(color_body).material(0, 0.36).namedPart("body")

const color_lenses_front: String = control("#4ebcff")
const part_lenses_front = sphere(1m).smooth().place(part_body, "front")
    .paint(color_lenses_front).material(0, 0.36).namedPart("lenses_front")

const color_lenses_back: String = control("#ff7555")
const part_lenses_back = sphere(1m).smooth().place(part_body, "back")
    .paint(color_lenses_back).material(0, 0.36).namedPart("lenses_back")

const color_grip: String = control("#ffeac7")
const part_grip = box(6m, 4m, 4m).place(part_body, "right")
    .paint(color_grip).material(0, 0.36).namedPart("grip")

const Model = merge([part_body, part_lenses_front, part_lenses_back, part_grip]).fitSize(1m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
