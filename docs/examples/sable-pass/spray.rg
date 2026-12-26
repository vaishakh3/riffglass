// Each particle retains the wheel pose where it left the road. Forward is -Z
// before yaw, and the source is the point on the road below the car's centre.
pub record TireSpraySource(at: Point3, heading: Angle, speed: Float)
pub record TireSprayKey(time: Time, source: TireSpraySource)

record TireParticle(id: String, mesh: Mesh, at: Point3, velocity: Point3,
    yaw: Angle, pitch: Angle, size: Float, life: Float, gravel: Bool)

const tireDroplets = merge([
    sphere(0.032m, 6).scale(0.55, 0.67, 3.0),
    sphere(0.023m, 6).scale(0.52, 0.68, 2.4).at(0.086m, -0.027m, -0.060m),
    sphere(0.017m, 6).scale(0.67, 0.92, 2.3).at(-0.116m, 0.021m, 0.050m),
    sphere(0.018m, 6).scale(0.54, 0.74, 2.0).at(0.065m, 0.077m, 0.133m),
    sphere(0.013m, 6).scale(0.63, 0.71, 2.6).at(-0.061m, 0.115m, 0.225m),
    sphere(0.012m, 6).scale(0.47, 0.63, 3.2).at(0.163m, 0.048m, 0.235m)
]).smooth().paint("#c8e2e1").material(0.17, 0.19, "#bacfcf", 0.21).clearcoat(0.72, 0.13).castsShadow(false)
const tireGravel = sphere(0.039m, 6).scale(0.84, 0.64, 1.37)
    .paint("#554130").material(0.04, 0.61).clearcoat(0.23, 0.30).castsShadow(false)

fn tireParticle(source: TireSpraySource, birth: Int, lane: Int, halfTrack: Length, rearAxle: Length, seed: Int) -> TireParticle {
    let slot = birth * 3 + lane
    let gravel = lane == 2
    var sign = 1
    if lane == 0 || (gravel && birth % 2 == 0) { sign = -1 }
    let pressure = clamp(source.speed / 16, 0.25, 1.45)
    let lateral = (0.46 + seeded(seed + 27, slot) * 1.69) * sign * pressure
    let lift = (2.55 + seeded(seed + 91, slot) * 2.2) * (0.8 + pressure * 0.22)
    // The droplets retain part of the forward momentum. The vehicle pulls
    // ahead of them while they travel independently and spread sideways.
    let along = -source.speed * (0.12 + seeded(seed + 33, slot) * 0.27)
    let local = point3(halfTrack * sign, 0.075m, rearAxle + seeded(seed + 45, slot) * 0.09m)
    let at = source.at.add(local.rotated(source.heading))
    let velocity = point3(lateral * 1m, lift * 1m, along * 1m).rotated(source.heading)
    let yaw = source.heading + 38deg * sign + 24deg * (seeded(seed + 13, slot) - 0.5)
    let size = (0.68 + seeded(seed + 41, slot) * 0.65) * (0.65 + pressure * 0.38)
    var mesh = tireDroplets
    var life = 0.23 + seeded(seed + 12, slot) * 0.14
    if gravel {
        mesh = tireGravel
        life = 0.21 + seeded(seed + 38, slot) * 0.16
    }
    return TireParticle("tire-spray-" + text(birth) + "-" + text(lane),
        mesh, at, velocity, yaw, 16deg + 29deg * seeded(seed + 67, slot), size, life, gravel)
}

fn tirePoint(particle: TireParticle, age: Float) -> Point3 {
    var travel = age / (1 + age * 1.6)
    if particle.gravel { travel = age }
    let hop = max(-0.067, particle.velocity.y / 1m * age - 4.9 * age * age) * 1m
    return particle.at.add(point3(particle.velocity.x * travel, hop, particle.velocity.z * travel))
}

fn tireScale(particle: TireParticle, age: Float) -> Float {
    let phase = age / particle.life
    let envelope = min(1, phase * 7) * min(1, (1 - phase) * 3)
    return max(0.001, particle.size * envelope)
}

fn tirePitch(particle: TireParticle, age: Float) -> Angle {
    if particle.gravel { return particle.pitch + 950deg * age }
    return particle.pitch - 150deg * age
}

fn tireHits(lane: Int, birth: Int) -> Bool {
    if lane == 2 { return birth % 3 == 0 }
    return (birth + lane) % 2 == 0
}

// Append the new pose once per completed tick. Only the longest particle
// lifetime plus one tick can still contribute to the next frame.
pub fn pushTireSpray(trail: List<TireSpraySource>, source: TireSpraySource, tickRate: Int) -> List<TireSpraySource> {
    let capacity = roundDown(tickRate * 0.38) + 2
    if trail.length() < capacity { return trail.append(source) }
    var next: List<TireSpraySource> = []
    for i in range(capacity - 1) {
        match trail.at(trail.length() - capacity + 1 + i) {
            Some(older) { next = next.append(older) }
            None {}
        }
    }
    return next.append(source)
}

// Stable IDs keep adjacent captured poses interpolable. The oldest pose is
// tick - trail.length() + 1, so later steering never drags old spray with it.
pub fn tireSprayAt(tick: Int, tickRate: Int, trail: List<TireSpraySource>,
    halfTrack: Length = 0.75m, rearAxle: Length = 1.1m, seed: Int = 410) -> List<Node3D> {
    var nodes: List<Node3D> = []
    var birth = tick - trail.length() + 1
    for source in trail {
        let age = (tick - birth) / tickRate
        if source.speed >= 1.2 && age <= 0.37 {
            for lane in range(3) {
                if tireHits(lane, birth) {
                    let particle = tireParticle(source, birth, lane, halfTrack, rearAxle, seed)
                    if age < particle.life {
                        nodes = nodes.append(object3d(particle.id, particle.mesh, tirePoint(particle, age),
                            yaw = particle.yaw, pitch = tirePitch(particle, age), scale = tireScale(particle, age)))
                    }
                }
            }
        }
        birth = birth + 1
    }
    return nodes
}

// For authored shots, a source key starts a burst at its own picture-clock
// time. Sample the same trajectory into a short linear pose track.
pub fn tireSprayTracks(keys: List<TireSprayKey>, halfTrack: Length = 0.75m,
    rearAxle: Length = 1.1m, seed: Int = 410) -> List<Node3D> {
    var nodes: List<Node3D> = []
    var burst = 0
    for key in keys {
        if key.source.speed >= 1.2 {
            for lane in range(3) {
                let particle = tireParticle(key.source, burst, lane, halfTrack, rearAxle, seed)
                var poses: List<PoseKey> = []
                for sample in range(10) {
                    let age = particle.life * sample / 9
                    poses = poses.append(poseKey(key.time + 1s * age, tirePoint(particle, age),
                        yaw = particle.yaw, pitch = tirePitch(particle, age), scale = tireScale(particle, age)))
                }
                nodes = nodes.append(object3d(particle.id, particle.mesh, particle.at).motion(poses))
            }
        }
        burst = burst + 1
    }
    return nodes
}
