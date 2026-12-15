const color_plum_box: String = control("#582f74")
const part_plum_box = box(6m, 4m, 4m).at(0m, 0m, 0m)
    .paint(color_plum_box).material(0, 0.36).namedPart("plum_box")

const color_handle: String = control("#ffeac7")
const part_handle = box(6m, 4m, 4m).place(part_plum_box, "right")
    .paint(color_handle).material(0, 0.36).namedPart("handle")

const color_coral_sphere: String = control("#ff7555")
const part_coral_sphere = sphere(1m).smooth().place(part_plum_box, "back")
    .paint(color_coral_sphere).material(0, 0.36).namedPart("coral_sphere")

const color_coral_sphere_2: String = control("#ff7555")
const part_coral_sphere_2 = sphere(1m).smooth().place(part_plum_box, "front")
    .paint(color_coral_sphere_2).material(0, 0.36).namedPart("coral_sphere_2")

const Model = merge([part_plum_box, part_handle, part_coral_sphere, part_coral_sphere_2]).fitSize(1m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
