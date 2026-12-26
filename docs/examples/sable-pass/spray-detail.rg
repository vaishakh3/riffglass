// Film spray. A soft lobe, a cluster of sharp droplets and individual gravel
// follow separate world-space paths from the recorded or authored wheel poses.
use "spray.rg"

const plumeBands = 12
fn veilBand(i: Int) -> Mesh {
    let outer = (i + 1) / plumeBands
    let inner = i / plumeBands
    let middle = (i + 0.5) / plumeBands
    let edge = 1 - middle * middle
    return disk(outer * 1m, 36, inner = inner * 1m)
        .rotate(90deg, 0deg, 0deg).scale(1.18, 0.34, 1)
        .paint("#998d74").material(0, 1, "#c1b5a0", 0.33)
        .opacity(max(0.001, 0.24 * edge * edge * edge)).doubleSided()
}
const veil = merge(range(plumeBands).map(i => veilBand(i))).castsShadow(false)

fn bead(i: Int, seed: Int) -> Mesh {
    let x = (seeded(seed + 2, i) - 0.5) * 1.24m
    let y = (seeded(seed + 5, i) - 0.38) * 0.88m
    let z = (seeded(seed + 11, i) - 0.5) * 1.72m
    let radius = 0.005m + seeded(seed + 53, i) * 0.015m
    let stretch = 1.2 + seeded(seed + 97, i) * 2.5
    let tilt = 34deg * (seeded(seed + 124, i) - 0.25)
    return sphere(radius, 6, 3).scale(0.76, 1, stretch)
        .rotate(tilt, 13deg * (seeded(seed + 56, i) - 0.5), 0deg).at(x, y, z)
}
fn dropletFan(seed: Int) -> Mesh {
    return merge(range(29).map(i => bead(i, seed))).smooth()
        .paint("#c0c9c2").material(0.46, 0.12, "#f7d5a7", 0.25)
        .clearcoat(0.86, 0.1).castsShadow(false)
}
const fanLeft = dropletFan(272)
const fanRight = dropletFan(1258)
const stone = sphere(0.042m, 7, 3).scale(1.25, 0.84, 1.57)
    .paint("#3e3023").material(0.04, 0.65).clearcoat(0.3, 0.33).castsShadow(false)

record Flight(origin: Point3, velocity: Point3, life: Float, strength: Float)

fn launch(key: TireSprayKey, side: Int, index: Int, seed: Int,
    halfTrack: Length, rearAxle: Length, layer: Int) -> Flight {
    let source = key.source
    let code = index * 11 + (side + 1) * 3 + layer
    let flow = clamp(source.speed / 15, 0.35, 1.35)
    let variation = seeded(seed + 13, code)
    var lift = (1.86 + variation * 1.20) * flow
    var rear = -source.speed * (0.10 + seeded(seed + 41, code) * 0.10)
    var across = (1.43 + seeded(seed + 22, code) * 1.46) * flow * side
    var age = 0.71 + seeded(seed + 70, code) * 0.16
    if layer == 1 {
        lift = (2.72 + variation * 2.31) * flow
        rear = -source.speed * (0.29 + seeded(seed + 41, code) * 0.25)
        across = (1.19 + seeded(seed + 22, code) * 1.70) * flow * side
        age = 0.43 + seeded(seed + 70, code) * 0.20
    }
    if layer == 2 {
        lift = (2.52 + variation * 2.29) * flow
        rear = source.speed * (0.1 + seeded(seed + 41, code) * 0.23)
        across = (1.79 + seeded(seed + 22, code) * 3.13) * flow * side
        age = 0.53 + seeded(seed + 70, code) * 0.23
    }
    let contact = point3(side * halfTrack, 0.12m, rearAxle + 0.01m + 0.13m * variation)
    let origin = source.at.add(contact.rotated(source.heading))
    let velocity = point3(across * 1m, lift * 1m, rear * 1m).rotated(source.heading)
    return Flight(origin, velocity, age, flow * (0.73 + seeded(seed + 71, code) * 0.49))
}

fn position(flight: Flight, age: Float, gravity: Float, drag: Float) -> Point3 {
    let travel = age / (1 + drag * age)
    let lift = max(-0.111, flight.velocity.y / 1m * age - 0.5 * gravity * age * age)
    return flight.origin.add(point3(flight.velocity.x * travel, lift * 1m, flight.velocity.z * travel))
}

fn plume(key: TireSprayKey, id: String, side: Int, flight: Flight, camera: Point3, seed: Int) -> Node3D {
    var poses: List<PoseKey> = []
    let turn = key.source.heading
    for i in range(16) {
        let phase = i / 15
        let age = phase * flight.life
        let at = position(flight, age, 4.1, 2.4)
        let chase = key.source.at.add(camera.add(point3(0m, 0m, -key.source.speed * age * 1m)).rotated(turn))
        let fade = smoothstep((1 - phase) * 3.2)
        let size = max(0.001, flight.strength * (0.44 + 0.83 * phase) * smoothstep(phase * 8) * fade)
        poses = poses.append(poseKey(key.time + 1s * age, at, at.yawTo(chase) + 180deg, size,
            pitch = -(at.pitchTo(chase)), roll = side * (9deg + 15deg * seeded(seed, 19)) * (1 - phase * 0.5)))
    }
    return object3d(id, veil, flight.origin).motion(poses)
}

fn sprayFan(key: TireSprayKey, id: String, side: Int, flight: Flight) -> Node3D {
    var poses: List<PoseKey> = []
    var mesh = fanRight
    if side < 0 { mesh = fanLeft }
    for i in range(13) {
        let phase = i / 12
        let age = phase * flight.life
        let at = position(flight, age, 9.81, 1.95)
        let size = max(0.001, flight.strength * (0.42 + 0.93 * phase) *
            smoothstep(phase * 7) * smoothstep((1 - phase) * 3))
        poses = poses.append(poseKey(key.time + 1s * age, at,
            key.source.heading + 24deg * side, size, pitch = 23deg - phase * 32deg))
    }
    return object3d(id, mesh, flight.origin).motion(poses)
}

fn gravel(key: TireSprayKey, id: String, side: Int, flight: Flight, seed: Int, index: Int) -> Node3D {
    var poses: List<PoseKey> = []
    for i in range(17) {
        let phase = i / 16
        let age = phase * flight.life
        let at = position(flight, age, 9.81, 0.18)
        let size = max(0.001, flight.strength * (0.83 + seeded(seed + 14, index) * 0.65) *
            smoothstep(phase * 10) * smoothstep((1 - phase) * 7))
        poses = poses.append(poseKey(key.time + 1s * age, at, key.source.heading + 680deg * age, size,
            pitch = -740deg * age, roll = side * 390deg * age))
    }
    return object3d(id, stone, flight.origin).motion(poses, rotation = "unwrapped")
}

// The eye offset is local to the car, with the positive Z side behind it.
// This makes the graduated cards read as wisps from the authored camera.
pub fn cinematicTireSpray(keys: List<TireSprayKey>, halfTrack: Length = 0.92m, rearAxle: Length = 1.28m,
    seed: Int = 729, cameraOffset: Point3 = point3(2.6m, 1.25m, 4.7m)) -> List<Node3D> {
    var nodes: List<Node3D> = []
    var index = 0
    for key in keys {
        if key.source.speed >= 3 {
            let prefix = "film-spray-" + text(index)
            for side in [-1, 1] {
                let name = prefix + "-" + text(side + 1)
                let mist = launch(key, side, index, seed, halfTrack, rearAxle, 0)
                let beads = launch(key, side, index, seed, halfTrack, rearAxle, 1)
                nodes = nodes.append(plume(key, name + "-veil", side, mist, cameraOffset, seed + index))
                    .append(sprayFan(key, name + "-fan", side, beads))
            }
            if index % 2 == 0 {
                let side = index % 4 - 1
                let chip = launch(key, side, index, seed, halfTrack * 1.06, rearAxle, 2)
                nodes = nodes.append(gravel(key, prefix + "-gravel", side, chip, seed, index))
            }
        }
        index = index + 1
    }
    return nodes
}
