record Bridge(span: Length, width: Length, rails: Int)

asset buildBridge(settings: Bridge) -> Mesh {
    let deck = box(settings.width, 0.2m, settings.span).paint("#93ab85")
    let railing = box(0.08m, 0.07m, settings.span).paint("#ecbe79")
    let railX = settings.width / 2 - 0.06m
    let post = box(0.08m, 0.8m, 0.08m).paint("#ecbe79")
    let step = settings.span / (settings.rails + 1)
    var parts = [deck, railing.at(-railX, 0.85m, 0m), railing.at(railX, 0.85m, 0m)]
    for slot in range(settings.rails) {
        let z = step * (slot + 1) - settings.span / 2
        parts = parts.append(post.at(-railX, 0.45m, z)).append(post.at(railX, 0.45m, z))
    }
    return merge(parts)
}

const CreekCrossing = buildBridge(Bridge(span = 5m, width = 2m, rails = 6))
const CanalCrossing = buildBridge(Bridge(span = 8m, width = 2.4m, rails = 10))

export CreekCrossing to "assets/creek-crossing.glb"
export CanalCrossing to "assets/canal-crossing.glb"
