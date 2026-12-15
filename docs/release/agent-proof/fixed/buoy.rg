const color_teal_cylinder: String = control("#138a88")
const part_teal_cylinder = cylinder(5m, 5m).smooth().at(0m, 0m, 0m)
    .paint(color_teal_cylinder).material(0, 0.36).namedPart("teal_cylinder")

const color_ivory_cylinder: String = control("#f7e7bc")
const part_ivory_cylinder = cylinder(1m, 5m).smooth().place(part_teal_cylinder, "above")
    .paint(color_ivory_cylinder).material(0, 0.36).namedPart("ivory_cylinder")

const color_red_sphere: String = control("#d84336")
const part_red_sphere = sphere(1m).smooth().place(part_ivory_cylinder, "above")
    .paint(color_red_sphere).material(0, 0.36).namedPart("red_sphere")

const color_ivory_box: String = control("#f7e7bc")
const part_ivory_box = box(2m, 2m, 2m).place(part_teal_cylinder, "right")
    .paint(color_ivory_box).material(0, 0.36).namedPart("ivory_box")

const Model = merge([part_teal_cylinder, part_ivory_cylinder, part_red_sphere, part_ivory_box]).fitSize(1.5m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
