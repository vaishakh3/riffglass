const part_cake = cylinder(5m, 3m, 20).smooth().at(0m, 0m, 0m)
    .paint("#B75848").material(0, 0.64).namedPart("cake")

const part_icing = cylinder(5.4m, 1m, 20).smooth().place(part_cake, "above")
    .paint("#FFDFAB").material(0, 0.41).namedPart("icing")

const part_tier = cylinder(3.5m, 1.8m, 20).smooth().place(part_icing, "above")
    .paint("#F28C9A").material(0, 0.58).namedPart("tier")

const part_cherry = sphere(1.15m, 16).smooth().place(part_tier, "above")
    .paint("#CB1744").material(0.07, 0.18).namedPart("cherry")

const part_stem = cylinder(0.16m, 0.9m, 12).smooth().place(part_cherry, "above")
    .paint("#5DA65D").material(0, 0.55).namedPart("stem")

const part_plate = cylinder(6m, 0.6m, 20).smooth().place(part_cake, "below")
    .paint("#6CD5C2").material(0.08, 0.28).namedPart("plate")

const part_foot = cylinder(2.6m, 0.9m, 16).smooth().place(part_plate, "below")
    .paint("#1E827D").material(0.12, 0.26).namedPart("foot")

const part_plaque = roundedBox(3.2m, 1.3m, 0.5m, 0.2m, 1).place(part_cake, "front")
    .paint("#FFD36B").material(0.6, 0.31).namedPart("plaque")

const Model = merge([part_cake, part_icing, part_tier, part_cherry, part_stem, part_plate, part_foot, part_plaque])
    .fitSize(0.21m, "height")
export Model to "model.glb"

const spin = Model.turntable(2s, yaw = 360deg, elevation = 19deg,
    padding = 0.1, background = "#27213E")
video Film { sequence [spin] }
export Film to "film.mp4" at 24fps
