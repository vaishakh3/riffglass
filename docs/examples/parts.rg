record Bridge(span: Length, width: Length)

asset buildBridge(settings: Bridge) -> Mesh {
    let rail = box(0.08m, 0.07m, settings.span).at(0m, 0.85m, 0m).namedPart("rail")
    let posts = box(0.08m, 0.8m, 0.08m).at(0m, 0.45m, 0m).namedPart("posts")
    let deck = box(settings.width, 0.2m, settings.span).namedPart("deck")
    let side = merge([rail, posts]).namespaceParts("west")
    let bridge = merge([deck, side])
    let finished = bridge.paintPart("deck", "#4da98d")
    return finished
}

const CreekCrossing = buildBridge(Bridge(5m, 2m))

input deckMap: Texture = textureFile("media/objects/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.rgmedia")
const TexturedCreek = CreekCrossing.texturePart("deck", deckMap)
export TexturedCreek to "assets/textured-creek.glb"
