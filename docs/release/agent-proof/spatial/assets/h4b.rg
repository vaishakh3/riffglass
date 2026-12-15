const color_midnight_box: String = control("#19284d")
const part_midnight_box = box(6m, 4m, 4m).at(0m, 0m, 0m)
    .paint(color_midnight_box).material(0, 0.36).namedPart("midnight_box")

const color_turquoise_cylinder: String = control("#15adab")
const part_turquoise_cylinder = cylinder(3m, 4m).smooth().place(part_midnight_box, "above")
    .paint(color_turquoise_cylinder).material(0, 0.36).namedPart("turquoise_cylinder")

const color_orange_sphere: String = control("#ff872d")
const part_orange_sphere = sphere(1m).smooth().place(part_turquoise_cylinder, "above")
    .paint(color_orange_sphere).material(0, 0.36).namedPart("orange_sphere")

const color_silver_box: String = control("#a6b9d4")
const part_silver_box = box(6m, 4m, 4m).place(part_midnight_box, "right")
    .paint(color_silver_box).material(0, 0.36).namedPart("silver_box")

const color_silver_box_2: String = control("#a6b9d4")
const part_silver_box_2 = box(6m, 4m, 4m).place(part_midnight_box, "left")
    .paint(color_silver_box_2).material(0, 0.36).namedPart("silver_box_2")

const Model = merge([part_midnight_box, part_turquoise_cylinder, part_orange_sphere, part_silver_box, part_silver_box_2]).fitSize(2m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
