const left = box(0.22m, 0.3m, 0.2m).paint("#ecd695").at(-0.36m, 0.65m, 0m)
const right = sphere(0.17m, 8).paint("#7c4b31").at(0.38m, 0.8m, 0.07m)
const trim = box(0.21m, 0.03m, 0.22m).paint("#5a281a").at(-0.36m, 0.75m, 0m)
const base = merge([
    merge([left, trim]).namedPart("chime/west"),
    right.namedPart("chime/east")
])
const Voice = base.withShape("open", base.scale(1.31, 1.15, 1.21))
    .withShapeClip("ring", "open", [shapeKey(0s, 0), shapeKey(0.5s, 0.8), shapeKey(1s, 0)], "smooth")
const bones = skeleton([
    joint("root", point3(0m, 0m, 0m)),
    joint("hinge", point3(0m, 0.5m, 0m), parent = "root")
])
const ring = jointMotion(1s, [jointKey(0s, "hinge"), jointKey(0.5s, "hinge", roll = 35deg), jointKey(1s, "hinge")])
const Chime = Voice.skinned(bones, 0.25m).withClip("ring", ring).quantized(normalBits = 16)
const Packed = base.vertexColors().quantized(normalBits = 16)
const Narrow = base.vertexColors().quantized(0.00000001m)
export Voice to "voice.glb"
export Chime to "chime.glb"
export Packed to "packed.glb"
export Narrow to "narrow.glb"
