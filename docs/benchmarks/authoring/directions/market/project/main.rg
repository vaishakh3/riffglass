// The awning hardware is shared by both carts. The film includes only the flower cart.
const canopyColor: String = control("#ae5055", label = "Canopy color", format = "hex6", aliases = ["awning paint"], choices = [choice("Sage", "#71916b"), choice("Storm", "#345067")])
const canopyEdge: String = control("#cf9474", label = "Canopy edge color", format = "hex6", aliases = ["awning trim"], choices = [choice("Sage", "#d2dfba"), choice("Cream", "#f4e7cc")])
const canopyTilt: Angle = control(-6deg, min = -25deg, max = 25deg, step = 1deg, label = "Canopy tilt")
const lanterns: Bool = control(true, label = "Lanterns", aliases = ["lights"])

const counterWidth: Length = control(1.2m, min = 0.8m, max = 2m, step = 0.05m, label = "Counter width", aliases = ["worktop width"])
const counterHeight: Length = control(0.9m, min = 0.6m, max = 1.3m, step = 0.05m, label = "Counter height")
const counterColor: String = control("#434f5b", label = "Counter color", format = "hex6", aliases = ["counter finish"], choices = [choice("Sage", "#697556"), choice("Ochre", "#bc7528")])
const counterRoughness: Float = control(0.4, min = 0.0, max = 1.0, step = 0.05, label = "Counter roughness")
const bucketCount: Int = control(4, min = 1, max = 6, step = 1, label = "Bucket count", aliases = ["buckets"])
const signLight: Bool = control(false, label = "Sign light", aliases = ["lights"])

const cupCount: Int = control(3, min = 1, max = 8, step = 1, label = "Cup count", aliases = ["cups"])
const trayOffset: Length = control(0.1m, min = -0.25m, max = 0.25m, step = 0.01m, label = "Tray offset")
const trayColor: String = control("#835a34", label = "Tray color", format = "hex6")

const title: String = control("SATURDAY", label = "Title")
const endTitle: String = control("SEE YOU SOON", label = "End title")
const duration: Time = control(3000ms, min = 1500ms, max = 10000ms, step = 100ms, label = "Display time", aliases = ["hold time"])

asset shelter(width: Length, height: Length) -> Mesh {
    let poles = box(0.04m, 0.75m, 0.04m).paint("#cec2a5").row(2, width - 0.08m).at(0m, height + 0.375m, -0.21m)
    let roof = box(width + 0.1m, 0.04m, 0.7m).paint(canopyColor)
    let lip = box(width + 0.1m, 0.06m, 0.04m).paint(canopyEdge).place(roof, "below", alignZ = 1)
    let awning = merge([roof, lip]).rotate(canopyTilt, 0deg, 0deg).at(0m, height + 0.75m, 0m)
    var parts = [poles, awning]
    if lanterns { parts = parts.append(box(0.07m, 0.12m, 0.07m).paint("#ffe194").row(2, 0.42m).at(0m, height + 0.59m, 0.2m)) }
    return merge(parts)
}

asset flowerStand() -> Mesh {
    let desk = box(counterWidth, counterHeight, 0.5m).paint(counterColor).material(0, counterRoughness).at(0m, counterHeight / 2, 0m)
    let pots = box(0.1m, 0.18m, 0.1m).paint("#f1a762").row(bucketCount, 0.03m).place(desk, "above")
    var parts = [desk, pots, shelter(counterWidth, counterHeight)]
    if signLight { parts = parts.append(box(0.4m, 0.06m, 0.03m).paint("#ffd780").place(desk, "front")) }
    return merge(parts)
}

asset coffeeStand() -> Mesh {
    let base = box(1.4m, 1m, 0.5m).paint("#36454b").at(0m, 0.5m, 0m)
    let tray = box(0.85m, 0.04m, 0.34m).paint(trayColor).place(base, "above").at(trayOffset, 0m, 0m)
    let cups = box(0.07m, 0.1m, 0.07m).paint("#e3dccc").row(cupCount, 0.03m).place(tray, "above")
    return merge([base, tray, cups, shelter(1.4m, 1m)])
}

const FlowerCart = flowerStand()
const CoffeeCart = coffeeStand()

video MarketReel {
    sequence [card(title, "", 1s), showcase(FlowerCart, duration), card(endTitle, "", 1s)]
}

export FlowerCart to "models/flowers.glb"
export CoffeeCart to "models/coffee.glb"
export MarketReel to "film/market.mp4" at 30fps
