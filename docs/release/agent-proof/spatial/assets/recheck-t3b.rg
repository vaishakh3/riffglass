const color_spout: String = control("#cd704c")
const part_spout = box(12m, 3m, 5m).at(0m, 0m, 0m)
    .paint(color_spout).material(0, 0.36).namedPart("spout")

const color_nozzle: String = control("#ffecaf")
const part_nozzle = cylinder(1m, 2m).smooth().place(part_spout, "below")
    .paint(color_nozzle).material(0, 0.36).namedPart("nozzle")

const color_tank: String = control("#3b5167")
const part_tank = box(6m, 4m, 4m).place(part_spout, "left")
    .paint(color_tank).material(0, 0.36).namedPart("tank")

const Model = merge([part_spout, part_nozzle, part_tank]).fitSize(0.55m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
