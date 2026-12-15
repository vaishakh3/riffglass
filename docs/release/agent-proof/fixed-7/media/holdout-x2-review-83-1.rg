const color_a: String = control("#FFD700")
const part_a = sphere(3m).smooth().at(0m, 0m, 0m)
    .paint(color_a).material(0, 0.36).namedPart("a")

const color_b: String = control("#FF6347")
const part_b = cylinder(1m, 2m).smooth().place(part_a, "front")
    .paint(color_b).material(0, 0.36).namedPart("b")

const color_c: String = control("#87CEEB")
const part_c = box(1m, 1m, 1m).place(part_b, "above")
    .paint(color_c).material(0, 0.36).namedPart("c")

const Model = merge([part_a, part_b, part_c]).fitSize(0.5m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
