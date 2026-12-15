const color_hub: String = control("#19284d")
const part_hub = box(6m, 4m, 4m).at(0m, 0m, 0m)
    .paint(color_hub).material(0, 0.36).namedPart("hub")

const color_panels_left: String = control("#a6b9d4")
const part_panels_left = box(12m, 3m, 5m).place(part_hub, "left")
    .paint(color_panels_left).material(0, 0.36).namedPart("panels_left")

const color_panels_right: String = control("#a6b9d4")
const part_panels_right = box(12m, 3m, 5m).place(part_hub, "right")
    .paint(color_panels_right).material(0, 0.36).namedPart("panels_right")

const color_turquoise_cylinder: String = control("#15adab")
const part_turquoise_cylinder = cylinder(3m, 4m).smooth().place(part_hub, "above")
    .paint(color_turquoise_cylinder).material(0, 0.36).namedPart("turquoise_cylinder")

const color_orange_sphere: String = control("#ff872d")
const part_orange_sphere = sphere(1m).smooth().place(part_turquoise_cylinder, "above")
    .paint(color_orange_sphere).material(0, 0.36).namedPart("orange_sphere")

const Model = merge([part_hub, part_panels_left, part_panels_right, part_turquoise_cylinder, part_orange_sphere]).fitSize(2m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
