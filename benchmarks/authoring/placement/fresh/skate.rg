const part_boot = roundedBox(4.6m, 3.4m, 6.8m, 0.8m, 2).at(0m, 0m, 0m)
    .paint("#845BD4").material(0, 0.53).namedPart("boot")

const part_cuff = roundedBox(4.4m, 2.8m, 5m, 0.6m, 1).place(part_boot, "above")
    .paint("#6250B4").material(0, 0.6).namedPart("cuff")

const part_rim = roundedBox(4.9m, 0.75m, 5.5m, 0.3m, 1).place(part_cuff, "above")
    .paint("#B7B0FC").material(0.04, 0.46).namedPart("rim")

const part_toe = roundedBox(4.4m, 2.6m, 3m, 0.75m, 2).place(part_boot, "front")
    .paint("#FFB743").material(0.01, 0.35).namedPart("toe")

const part_lace = box(3m, 0.5m, 0.4m).place(part_toe, "above")
    .paint("#542D64").material(0, 0.55).namedPart("lace")

const part_heel = roundedBox(4.4m, 3.6m, 1.4m, 0.58m, 1).place(part_boot, "back")
    .paint("#ED596E").material(0.03, 0.38).namedPart("heel")

const part_reflector = roundedBox(1m, 1.4m, 0.6m, 0.27m, 1).place(part_heel, "back")
    .paint("#FFECBA").material(0.55, 0.19).namedPart("reflector")

const part_sole = roundedBox(4.1m, 0.65m, 6.2m, 0.25m, 1).place(part_boot, "below")
    .paint("#72E0D5").material(0.09, 0.24).namedPart("sole")

const part_wheel = wheel(1.75m, 3.2m, 20).place(part_sole, "below")
    .paint("#283758").material(0.12, 0.58).namedPart("wheel")

const Model = merge([part_boot, part_cuff, part_rim, part_toe, part_lace, part_heel, part_reflector, part_sole, part_wheel])
    .fitSize(0.236m, "depth")
export Model to "model.glb"

const spin = Model.turntable(2s, yaw = 360deg, elevation = 11deg,
    padding = 0.1, background = "#1B2138")
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
