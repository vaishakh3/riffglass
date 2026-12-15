const color_green_box: String = control("#34bf98")
const part_green_box = box(6m, 4m, 4m).at(0m, 0m, 0m)
    .paint(color_green_box).material(0, 0.36).namedPart("green_box")

const color_yellow_sphere: String = control("#ffd24b")
const part_yellow_sphere = sphere(1m).smooth().place(part_green_box, "right")
    .paint(color_yellow_sphere).material(0, 0.36).namedPart("yellow_sphere")

const color_pink_sphere: String = control("#d73662")
const part_pink_sphere = sphere(1m).smooth().place(part_green_box, "left")
    .paint(color_pink_sphere).material(0, 0.36).namedPart("pink_sphere")

const Model = merge([part_green_box, part_yellow_sphere, part_pink_sphere]).fitSize(0.3m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
