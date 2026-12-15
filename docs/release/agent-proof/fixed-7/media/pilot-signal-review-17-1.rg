const color_base: String = control("#172c4d")
const part_base = box(12m, 3m, 5m).at(0m, 0m, 0m)
    .paint(color_base).material(0, 0.36).namedPart("base")

const color_post: String = control("#bccdd2")
const part_post = box(2m, 12m, 2m).place(part_base, "above")
    .paint(color_post).material(0, 0.36).namedPart("post")

const color_signboard: String = control("#f56b31")
const part_signboard = box(6m, 4m, 4m).place(part_post, "above").at(1.8m, 0m, 0m)
    .paint(color_signboard).material(0, 0.36).namedPart("signboard")

const Model = merge([part_base, part_post, part_signboard]).fitSize(2.25m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
