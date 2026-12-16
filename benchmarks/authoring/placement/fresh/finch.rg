const part_body = roundedBox(8m, 5m, 6m, 1.3m, 2).at(0m, 0m, 0m)
    .paint("#2FB099").material(0.02, 0.43).namedPart("body")

const part_head = roundedBox(5.2m, 4.5m, 4.8m, 1.1m, 2).place(part_body, "above")
    .paint("#FFE5B6").material(0.03, 0.46).namedPart("head")

const part_beak = roundedBox(2m, 1m, 2.1m, 0.35m, 1).place(part_head, "front")
    .paint("#FF8C32").material(0.04, 0.28).namedPart("beak")

const part_crest = cone(1.2m, 1.8m, 16).smooth().place(part_head, "above")
    .paint("#EF4F37").material(0.05, 0.4).namedPart("crest")

const part_left_wing = roundedBox(4m, 1m, 4m, 0.45m, 1).place(part_body, "left")
    .paint("#2960A0").material(0.07, 0.31).namedPart("left_wing")

const part_right_wing = roundedBox(4m, 1m, 4m, 0.45m, 1).place(part_body, "right")
    .paint("#2960A0").material(0.07, 0.31).namedPart("right_wing")

const part_tail = roundedBox(4m, 1.5m, 3m, 0.42m, 1).place(part_body, "back")
    .paint("#EF4F37").material(0.03, 0.32).namedPart("tail")

const part_perch = cylinder(2.1m, 1.4m, 16).smooth().place(part_body, "below")
    .paint("#FABB59").material(0.36, 0.35).namedPart("perch")

const Model = merge([part_body, part_head, part_beak, part_crest, part_left_wing, part_right_wing, part_tail, part_perch])
    .fitSize(0.32m, "width")
export Model to "model.glb"

const spin = Model.turntable(2s, yaw = 360deg, elevation = 17deg,
    padding = 0.1, background = "#192B39")
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
