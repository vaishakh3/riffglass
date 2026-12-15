const color_engine: String = control("#c83553")
const part_engine = box(6m, 4m, 4m).at(0m, 0m, 0m)
    .paint(color_engine).material(0, 0.36).namedPart("engine")

const color_wagon: String = control("#3472bd")
const part_wagon = box(6m, 4m, 4m).place(part_engine, "back")
    .paint(color_wagon).material(0, 0.36).namedPart("wagon")

const color_stack: String = control("#252838")
const part_stack = cylinder(1m, 2m).smooth().place(part_engine, "above")
    .paint(color_stack).material(0, 0.36).namedPart("stack")

const color_lamp: String = control("#ff982d")
const part_lamp = sphere(1m).smooth().place(part_wagon, "back")
    .paint(color_lamp).material(0, 0.36).namedPart("lamp")

const Model = merge([part_engine, part_wagon, part_stack, part_lamp]).fitSize(0.8m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
