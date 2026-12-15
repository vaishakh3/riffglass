const color_deck: String = control("#2259a3")
const part_deck = box(12m, 3m, 5m).at(0m, 0m, 0m)
    .paint(color_deck).material(0, 0.36).namedPart("deck")

const color_ivory_cylinder: String = control("#fff0c5")
const part_ivory_cylinder = cylinder(1.32m, 4m).smooth()
    .paint(color_ivory_cylinder).material(0, 0.36).namedPart("ivory_cylinder")
    .row(3, 1.32m).place(part_deck, "above")

const Model = merge([part_deck, part_ivory_cylinder]).fitSize(0.45m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
