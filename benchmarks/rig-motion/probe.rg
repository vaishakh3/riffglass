// A synthetic articulated flag. All key times land on 25 Hz frame starts.
const pole = box(0.11m, 0.7m, 0.09m).at(0m, 0.35m, 0m).paint("#174968")
const flag = box(0.38m, 0.16m, 0.04m).at(0.23m, 0.58m, 0m).paint("#fbc54b")
const pieces = merge([pole.namedPart("pole"), flag.namedPart("flag")])
const bones = skeleton([
    joint("base", point3(0m, 0m, 0m)),
    joint("bend", point3(0m, 0.35m, 0m), parent = "base")
])
const wave = jointMotion(1s, [
    jointKey(0s, "bend"), jointKey(400ms, "bend", roll = 18deg),
    jointKey(600ms, "bend", roll = 18deg), jointKey(1s, "bend")
])
const Probe = pieces.withShape("open", pieces.scale(1.25, 1, 1))
    .withShapeClip("probe", "open", [
        shapeKey(0s, 0), shapeKey(400ms, 0.8), shapeKey(600ms, 0.8), shapeKey(1s, 0)
    ], "linear")
    .skinned(bones, 0.12m).withClip("probe", wave)
export Probe to "probe.glb"
