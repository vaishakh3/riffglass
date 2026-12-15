const a: Length = control(0.09m, min = 0.05m, max = 0.13m, step = 0.01m)
const b: String = control("#36cfa2")
const c: Length = control(0.14m, min = 0.04m, max = 0.22m, step = 0.01m)
const d: Length = control(0.32m, min = 0.16m, max = 0.48m, step = 0.01m)
const e: String = control("#fff1cb")
const f: Length = control(0.09m, min = 0.05m, max = 0.13m, step = 0.01m)
const g: Length = control(0.14m, min = 0.04m, max = 0.22m, step = 0.01m)
const h: String = control("#36cfa2")
const i: Length = control(0.09m, min = 0.05m, max = 0.13m, step = 0.01m)
const j: String = control("#fff1cb")
const k: Length = control(0.32m, min = 0.16m, max = 0.48m, step = 0.01m)
const l: Length = control(0.14m, min = 0.04m, max = 0.22m, step = 0.01m)
const m: String = control("#fff1cb")

const chassis = box(1.20m, 0.20m, 0.72m).at(0m, 0.10m, 0m)
    .paint("#253957").material(0, 0.36).namedPart("chassis")
const pad_left = box(k, 0.05m, 0.14m).at(-0.30m, 0.225m, -0.20m)
    .paint(b).material(0, 0.36).namedPart("pad_left")
const pad_right = box(d, 0.05m, 0.14m).at(0.30m, 0.225m, -0.20m)
    .paint(h).material(0, 0.36).namedPart("pad_right")
const dial_left = cylinder(f, 0.12m).smooth().at(-0.35m, 0.26m, l)
    .paint(j).material(0, 0.36).namedPart("dial_left")
const dial_mid = cylinder(i, 0.12m).smooth().at(0m, 0.26m, c)
    .paint(e).material(0, 0.36).namedPart("dial_mid")
const dial_right = cylinder(a, 0.12m).smooth().at(0.35m, 0.26m, g)
    .paint(m).material(0, 0.36).namedPart("dial_right")

const Model = merge([chassis, pad_left, pad_right, dial_left, dial_mid, dial_right])

// Export
export Model to "model.glb"
const spin = Model.turntable(2s, yaw = 360deg, elevation = 16deg)
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
