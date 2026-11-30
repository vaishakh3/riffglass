record Bridge(span: Length, width: Length, rails: Int)

asset buildBridge(settings: Bridge) -> Mesh {
    let deck = box(settings.width, 0.2m, settings.span).paint("#93ab85").namedPart("deck")
    let railing = box(0.08m, 0.07m, settings.span).at(0m, 0.85m, 0m).namedPart("rail")
    let railX = settings.width / 2 - 0.06m
    let post = box(0.08m, 0.8m, 0.08m).paint("#ecbe79")
    let step = settings.span / (settings.rails + 1)
    var posts: List<Mesh> = []
    var railParts = [railing.paint("#ecbe79")]
    for slot in range(settings.rails) {
        let z = step * (slot + 1) - settings.span / 2
        posts = posts.append(post.at(0m, 0.45m, z))
    }
    if settings.rails > 0 { railParts = railParts.append(merge(posts).namedPart("posts")) }
    let side = merge(railParts)
    return merge([
        deck,
        side.namespaceParts("west").at(-railX, 0m, 0m),
        side.namespaceParts("east").at(railX, 0m, 0m)
    ])
}

const creekSpan: Length = control(5m, min = 3m, max = 16m, step = 0.25m, label = "Creek span")
const creekWidth: Length = control(2m, min = 1m, max = 4m, step = 0.1m, label = "Creek width")
const creekPosts: Int = control(6, min = 0, max = 24, step = 1, label = "Creek posts per side")
const canalSpan: Length = control(8m, min = 3m, max = 16m, step = 0.25m, label = "Canal span")
const canalWidth: Length = control(2.4m, min = 1m, max = 4m, step = 0.1m, label = "Canal width")
const canalPosts: Int = control(10, min = 0, max = 24, step = 1, label = "Canal posts per side")
const deckFinish: String = control("#4da98d", label = "Deck finish", description = "Six-digit sRGB hex for the deck on both bridges.")

const CreekCrossing = buildBridge(Bridge(creekSpan, creekWidth, creekPosts)).paintPart("deck", deckFinish)
const CanalCrossing = buildBridge(Bridge(canalSpan, canalWidth, canalPosts)).paintPart("deck", deckFinish)

export CreekCrossing to "assets/creek-crossing.glb"
export CanalCrossing to "assets/canal-crossing.glb"
