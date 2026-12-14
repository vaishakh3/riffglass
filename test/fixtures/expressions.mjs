// The lower shape moves entirely into another joint's region.
// Correct playback retains the original jaw weights before rotating.
export const voice = `box(0.42m, 0.18m, 0.32m).at(0m, 1.3m, 0m)
    .withShape("drop", box(0.42m, 0.18m, 0.32m).at(0m, 0.2m, 0m))
    .withShape("wide", box(0.74m, 0.18m, 0.32m).at(0m, 1.3m, 0m))
    .withShapeClip("call", "drop", [shapeKey(0s, 0), shapeKey(500ms, 1), shapeKey(1250ms, 0)], "smooth")
    .withShapeClip("call", "wide", [shapeKey(0s, 0), shapeKey(1s, 1)])
    .withShapeClip("smile", "wide", [shapeKey(0s, 0), shapeKey(1s, 1)])
    .skinned(skeleton([
        joint("base", point3(0m, 0m, 0m)),
        joint("jaw", point3(0m, 1m, 0m), parent = "base"),
        joint("tip", point3(0m, 1.6m, 0m), parent = "jaw")
    ]), blend = 0m)
    .withClip("call", jointMotion(1s, [
        jointKey(0s, "jaw"), jointKey(1s, "jaw", roll = 80deg)
    ]))
    .withClip("rest", jointMotion(1s, [
        jointKey(0s, "jaw"), jointKey(1s, "jaw", roll = -60deg)
    ]))`;

export const performanceSource = `const puppet = ${voice}
const lens = orthographic(point3(0m, 0.75m, 5m), point3(0m, 0.75m, 0m), 2.2m)
fn stage() -> Scene3D {
    return scene3d([
        object3d("lead", puppet, point3(-0.8m, 0m, 0m)).playing("call"),
        object3d("second", puppet, point3(0.55m, 0m, 0m), yaw = 12deg).playing("call", 125ms)
            .shaping("wide", [shapeKey(0s, 0), shapeKey(2s, 1)]).crossfade("rest", 1s, 500ms)
    ], lens, background = "#18325e")
}
record CastState(tick: Int)
system nextFrame(state: CastState, input: WorldInput) -> CastState { return CastState(input.tick) }
fn cast(state: CastState) -> Scene3D { return stage() }
game Cast { initial = CastState(0) step = nextFrame draw = cast tickRate = 12 }
export Cast to "cast.html"
input recorded = takeFile("takes/cast.take")
video Animated { sequence [recorded.window(0s, 2s).interpolated()] }
video Held { sequence [recorded.window(0s, 2s)] }
video Reference { sequence [sceneShot(stage(), 2s)] }
export Animated to "animated.mp4" at 24fps
export Held to "held.mp4" at 24fps
export Reference to "reference.mp4" at 24fps`;
