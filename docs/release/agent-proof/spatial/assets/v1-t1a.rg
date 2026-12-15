const color_shade: String = control("#f09732")
const part_shade = cylinder(1m, 12m).smooth().at(0m, 0m, 0m)
    .paint(color_shade).material(0, 0.36).namedPart("shade")

const color_cap: String = control("#283457")
const part_cap = box(6m, 4m, 4m).place(part_shade, "above")
    .paint(color_cap).material(0, 0.36).namedPart("cap")

const color_pendant: String = control("#39ba95")
const part_pendant = sphere(3m).smooth().place(part_shade, "below")
    .paint(color_pendant).material(0, 0.36).namedPart("pendant")

const Model = merge([part_shade, part_cap, part_pendant]).fitSize(0.65m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
