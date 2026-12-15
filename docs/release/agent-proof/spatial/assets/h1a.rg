const color_mint_box: String = control("#34bf98")
const part_mint_box = box(12m, 3m, 5m).at(0m, 0m, 0m)
    .paint(color_mint_box).material(0, 0.36).namedPart("mint_box")

const color_raspberry_sphere: String = control("#d73662")
const part_raspberry_sphere = sphere(1m).smooth().place(part_mint_box, "left")
    .paint(color_raspberry_sphere).material(0, 0.36).namedPart("raspberry_sphere")

const color_lemon_sphere: String = control("#ffd24b")
const part_lemon_sphere = sphere(1m).smooth().place(part_mint_box, "right")
    .paint(color_lemon_sphere).material(0, 0.36).namedPart("lemon_sphere")

const Model = merge([part_mint_box, part_raspberry_sphere, part_lemon_sphere]).fitSize(0.3m)
export Model to "model.glb"

const backdrop: String = control("#182339")
const duration: Time = control(2s, min = 0.1s, max = 60s, step = 0.01s)
const elevation: Angle = control(12deg, min = -89deg, max = 89deg, step = 1deg)
const padding: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const spin = Model.turntable(duration, yaw = 360deg, elevation = elevation,
    padding = padding, background = backdrop)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
