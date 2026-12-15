use "lib/book.rg"
use "lib/file.rg"
use "lib/finishes.rg"
use "lib/lamp.rg"
use "lib/pencils.rg"
use "lib/set.rg"

// Present one compact model at a time. Turn about the middle of the
// silhouette, with the plane y = 0 sitting on the turntable.
input arc: Mesh = ArcLamp(fine = false).at(0.118m, 0m, 0m)
input cabinet: Mesh = FlatFile(fine = false).shaped("slide", 0.64).at(0m, 0m, -0.055m)
input vessel: Mesh = PencilCup(fine = false, grouped = true)
input pad: Mesh = Sketchbook(fine = false).at(0m, 0m, -0.009m)
input writer: Mesh = CedarPencil(color = "#dd4227")

const brassFoot = revolve([
    point2(0m, 0m), point2(0.026m, 0m), point2(0.026m, 0.001m),
    point2(0.024m, 0.002m), point2(0.009m, 0.004m), point2(0.007m, 0.011m),
    point2(0.005m, 0.011m), point2(0.005m, 0.001m), point2(0m, 0.001m)
], 32).smooth(46deg)
const support = brass(brassFoot)
const dais = revolve([
    point2(0m, -0.04m), point2(0.294m, -0.04m), point2(0.3m, -0.035m),
    point2(0.3m, -0.007m), point2(0.299m, -0.003m),
    point2(0.296m, 0m), point2(0m, 0m)
], 96).smooth(51deg)
const pedestal = merge([
    dais.paint("#dedcc8").material(0.04, 0.47),
    brass(cylinder(0.292m, 0.011m, 96).smooth().at(0m, -0.0455m, 0m)),
    cylinder(0.285m, 0.25m, 96).smooth().paint("#32656d").at(0m, -0.176m, 0m)
])
const room = [
    object3d("pedestal", pedestal, point3(0m, 0m, 0m)),
    object3d("floor", box(3.2m, 0.02m, 2.8m).paint("#183449"), point3(0m, -0.311m, 0m)),
    object3d("wall", box(3.5m, 2m, 0.04m).paint("#1e3e55"), point3(0m, 0.65m, -0.55m))
]

// The six labeled buttons deliver a press at the top edge. A gesture
// started elsewhere keeps dragging when it crosses that edge.
pub record Visit(item: Int = 0, turn: Angle = 0deg, spinning: Bool = false,
    held: Bool = false, action: Bool = false, dragging: Bool = false, last: Float = 0.0)

pub system browse(s: Visit, input: WorldInput) -> Visit {
    let button = input.pointerPressed && input.pointerY == 0
    let pick = button && input.pointerX < 0.83
    let move = abs(input.axisY) > 0.55
    if pick || move && !s.held {
        var index = (s.item + 1) % 5
        if input.axisY > 0 { index = (s.item + 4) % 5 }
        if pick { index = round(clamp(input.pointerX * 6 - 0.5, 0, 4)) }
        return Visit(index, held = move, action = input.action)
    }
    var spinning = s.spinning
    if button || input.action && !s.action { spinning = !spinning }
    var angle = s.turn
    let drag = input.pointerDown && !button && (input.pointerPressed || s.dragging)
    if drag {
        spinning = false
        if !input.pointerPressed { angle = angle + (input.pointerX - s.last) * 420deg }
    }
    if abs(input.axisX) > 0.08 {
        angle = angle + 3.5deg * input.axisX
        spinning = false
    }
    if spinning { angle = angle + 1.25deg }
    return Visit(s.item, angleDelta(0deg, angle), spinning, move, input.action, drag, input.pointerX)
}

fn stage(items: List<Node3D>, camera: View3D) -> Scene3D {
    let focus = point3(0m, 0.12m, 0m)
    return scene3d(room.concat(items), camera, "#16283a")
        .lit(point3(-0.6m, 0.92m, 0.31m), "#ffecc9", 0.38, "#daebff", 0.34)
        .withGround("#96685d")
        .withSpot(point3(-0.74m, 1.57m, 0.66m), focus, "#ffecc9", 5.6, 4.8m, 23deg, 0.53, 1)
        .withPanel(point3(-0.52m, 0.56m, 0.48m), focus, 0.24m, 0.59m, "#fff5df", 4.6, -12deg)
        .withPanel(point3(0.48m, 0.51m, -0.11m), focus, 0.17m, 0.52m, "#86e4ff", 6.8)
        .withLamp(point3(0.13m, 0.31m, -0.32m), "#74cceb", 0.05, 0.85m)
        .graded(0.78, "aces")
}

pub fn exhibit(s: Visit) -> Scene3D {
    let base = point3(0m, 0m, 0m)
    let high = catalogueView(point3(-0.129m, 0.172m, 0m), 1.49m, 0deg, 12deg, 24deg)
    let low = catalogueView(point3(-0.132m, 0.05m, 0m), 1.49m, 0deg, 29deg, 24deg)
    if s.item == 1 {
        return stage([object3d("file", cabinet, base, yaw = -24deg + s.turn)], low)
    }
    if s.item == 2 {
        return stage([object3d("cup", vessel, base, yaw = s.turn, scale = 2.25)], high)
    }
    if s.item == 3 {
        return stage([object3d("book", pad, base, yaw = -21deg + s.turn, scale = 1.83)], low)
    }
    if s.item == 4 {
        return stage([
            object3d("holder", support, base, scale = 2.49),
            object3d("pencil", writer, point3(0m, 0.00249m, 0m), yaw = s.turn, scale = 2.49)
        ], high)
    }
    return stage([object3d("lamp", arc, base, yaw = 26deg + s.turn)], high)
}

pub fn caption(s: Visit) -> List<HudItem> {
    var name = "Arc lamp"
    var stock = "Enamel and brass"
    var size = "214 mm reach"
    var ink = "#ff936e"
    if s.item == 1 {
        name = "Flat file"
        stock = "Folded steel"
        size = "348 mm wide"
        ink = "#7fead2"
    }
    if s.item == 2 {
        name = "Pencil cup"
        stock = "Fluted stoneware"
        size = "96 mm tall"
        ink = "#95caff"
    }
    if s.item == 3 {
        name = "Sketchbook"
        stock = "Cloth and paper"
        size = "156 × 214 mm"
        ink = "#ffd27b"
    }
    if s.item == 4 {
        name = "Cedar pencil"
        stock = "Cedar and graphite"
        size = "177 mm long"
    }
    var guide = "Drag to turn"
    if s.spinning { guide = "Spin to pause" }
    return [
        hudBar(1, 0.056, 0.297, 0.084, 0.009, ink, ink),
        hudText("0" + text(s.item + 1) + "   /   05", 0.055, 0.33, 13px, ink),
        hudText(name, 0.053, 0.4, 24px, "#fff4da"),
        hudText(stock, 0.055, 0.506, 14px, "#f1f8ff"),
        hudText(size, 0.055, 0.572, 14px, "#f1f8ff"),
        hudText(guide, 0.055, 0.78, 13px, ink)
    ]
}

const coverView = catalogueView(point3(-0.228m, 0.183m, 0m), 1.65m, 0deg, 11deg, 24deg)
const coverLamp = ArcLamp().at(0.118m, 0m, 0m)
const cover = stage([object3d("lamp", coverLamp, point3(0m, 0m, 0m), yaw = 26deg)], coverView)
pub const entrance = titleScreen("Desk Set", "Workshop   /   Five objects", "#ff915f",
    cover, "Enter gallery", "Spin")
    .withTapButtons([
    tapButton("Lamp", 0.083, 0, "#ff936e"), tapButton("File", 0.25, 0, "#7fead2"),
    tapButton("Cup", 0.417, 0, "#95caff"), tapButton("Book", 0.583, 0, "#ffd27b"),
    tapButton("Pencil", 0.75, 0, "#ff936e"), tapButton("Spin", 0.917, 0, "#fff4da")
])
