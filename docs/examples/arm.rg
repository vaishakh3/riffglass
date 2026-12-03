// A tapered two-bone arm bent by keyed joint rotations. The same motion drives a film frame at any time.
const armBones = skeleton([
    joint("shoulder", point3(0m, 0m, 0m)),
    joint("elbow", point3(0m, 1m, 0m), parent = "shoulder"),
    joint("wrist", point3(0m, 2m, 0m), parent = "elbow")
])

const wave = jointMotion(2s, [
    jointKey(0s, "elbow"),
    jointKey(1s, "elbow", roll = 90deg),
    jointKey(2s, "elbow")
])

// A mesh bends only where it has points, so the profile has a ring every half metre.
const sleeve = revolve([
    point2(0m, 0m), point2(0.2m, 0m), point2(0.19m, 0.5m), point2(0.18m, 1m),
    point2(0.17m, 1.5m), point2(0.16m, 2m), point2(0m, 2m)
], 12).paint("#58e5d0")

asset arm(at: Time) -> Mesh {
    return sleeve.posed(armBones, wave, at)
}

const BentArm = arm(1s)

// The same sleeve with its joints, weights and motion written into the file for other tools to play.
const Arm = sleeve.skinned(armBones).withClip("wave", wave)

export BentArm to "assets/bent-arm.glb"
export Arm to "assets/arm.glb"
