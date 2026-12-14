// A yellowback fusilier. The lateral line narrows into a forked gold tail.
// A five-joint wave passes through the body toward the tail, which turns last.
fn swim() -> JointMotion {
    var bends: List<JointKey> = []
    for i in range(13) {
        let at = 40ms * i
        let phase = 30deg * i
        bends = bends.concat([
            jointKey(at, "gill", yaw = 4deg * sin(phase)),
            jointKey(at, "spine", yaw = 7.7deg * sin(phase - 113deg)),
            jointKey(at, "tail", yaw = 14deg * sin(phase - 175deg)),
            jointKey(at, "fork", yaw = 20deg * sin(phase - 249deg)),
            jointKey(at, "fin", yaw = 8deg * sin(phase - 296deg))
        ])
    }
    return jointMotion(480ms, bends)
}

fn fork(side: Float) -> Mesh {
    return loft([
        section(0.128m, 0.008m, 0.019m),
        section(0.158m, 0.006m, 0.029m, y = side * 0.016m),
        section(0.226m, 0.004m, 0.034m, y = side * 0.049m),
        section(0.246m, 0.002m, 0.004m, y = side * 0.067m)
    ], 4).smooth(61deg)
}

pub asset Fusilier() -> Mesh {
    let silver = loft([
        section(-0.193m, 0.007m, 0.019m),
        section(-0.157m, 0.061m, 0.072m),
        section(-0.084m, 0.094m, 0.132m, y = 0.004m),
        section(-0.017m, 0.078m, 0.119m),
        section(0.078m, 0.043m, 0.067m),
        section(0.14m, 0.014m, 0.027m)
    ], 10, 2).smooth(81deg).paint("#aad9f8").material(0.37, 0.31, "#62dcef", 0.22)
    let stripe = loft([
        section(-0.176m, 0.029m, 0.012m, y = 0.01m),
        section(-0.084m, 0.1m, 0.043m, y = 0.017m),
        section(0.062m, 0.054m, 0.026m, y = 0.009m),
        section(0.148m, 0.021m, 0.018m)
    ], 8, 2).smooth(78deg)
    let gold = merge([stripe, fork(-1), fork(1)]).paint("#ffb818").material(0.26, 0.29, "#ff8e00", 0.93)
    let eyes = sphere(0.0093m, 6).scale(3.97, 1, 1).at(0m, 0.014m, -0.143m).paint("#111b32")
    let bones = skeleton([
        joint("gill", point3(0m, 0m, -0.103m)),
        joint("spine", point3(0m, 0m, -0.028m), "gill"),
        joint("tail", point3(0m, 0m, 0.05m), "spine"),
        joint("fork", point3(0m, 0m, 0.104m), "tail"),
        joint("fin", point3(0m, 0m, 0.145m), "fork")
    ])
    let z = fieldInput("z")
    let a = z.smoothstep(-0.124, -0.003)
    let b = z.smoothstep(-0.012, 0.078)
    let c = z.smoothstep(0.037, 0.13)
    let d = z.smoothstep(0.129, 0.17)
    return merge([silver, gold, eyes]).skinned(bones).withWeights([
        influence("gill", a.oneMinus()), influence("spine", a.subtract(b)),
        influence("tail", b.subtract(c)), influence("fork", c.subtract(d)), influence("fin", d)
    ]).withClip("dart", swim())
}

