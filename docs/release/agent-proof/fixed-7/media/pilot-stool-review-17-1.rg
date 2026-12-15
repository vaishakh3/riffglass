const color_seat: String = control("#e7ad37")
const part_seat = box(12m, 1m, 5m).at(0m, 0m, 0m)
    .paint(color_seat).material(0, 0.36).namedPart("seat")

const color_supports: String = control("#203d73")
const part_supports = box(2m, 5m, 3m)
    .paint(color_supports).material(0, 0.36).namedPart("supports")
    .row(2, 6.56m).place(part_seat, "below")

const Model = merge([part_seat, part_supports]).fitSize(0.7m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
