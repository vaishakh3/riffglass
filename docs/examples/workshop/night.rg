use "lib/book.rg"
use "lib/file.rg"
use "lib/finishes.rg"
use "lib/lamp.rg"
use "lib/pencils.rg"
use "lib/set.rg"

// A blueprint printed on the top stack. The part already rides with
// the drawer and brings the texture along as its shape changes.
fn atlas() -> Surface {
    let u = fieldInput("u")
    let v = fieldInput("v")
    let x = u.scale(1.39, -0.695)
    let z = v.scale(1, -0.697)
    let angle = z.atan2(x).scale(0.15915494)
    let distance = x.hypot(z)
    let frame = u.min(u.oneMinus()).min(v.min(v.oneMinus()).scale(0.72))
    let trim = frame.scale(1, -0.019).abs().smoothstep(0.001, 0.003).oneMinus()
    let grid = x.scale(14).wave().min(v.scale(14).wave()).smoothstep(0.002, 0.021).oneMinus()
    let circle = distance.scale(1, -0.15).abs().smoothstep(0.0018, 0.004).oneMinus()
    let compass = angle.scale(36).wave().smoothstep(0.04, 0.18).oneMinus()
        .multiply(distance.scale(1, -0.165).abs().smoothstep(0.008, 0.012).oneMinus())
    let flower = angle.scale(8).wave().scale(0.07, 0.061).subtract(distance)
        .smoothstep(-0.002, 0.002)
    let pin = distance.smoothstep(0.018, 0.022).oneMinus()
    let orbit = x.scale(0.37).hypot(z.add(x.scale(0.14)))
        .scale(1, -0.18).abs().smoothstep(0.001, 0.003).oneMinus()
    let ink = trim.max(circle).max(compass).max(orbit)
    let sky = colorField("#132f65").mix(colorField("#2d7092"), grid)
    let print = sky.mix(colorField("#ffdda0"), ink).mix(colorField("#ffc55d"), flower)
        .mix(colorField("#fff6d3"), pin)
    return surface(colorField("#ffedd4").mix(print, frame.smoothstep(0.009, 0.012)))
}
input chart: Texture = bakeSurface(atlas(), 512)
input portfolio: Mesh = FlatFile(0.32m, 0.245m, 2, color = "#ac4935", ink = "#2d5275")
    .texturePart("drawer2/sheets", chart).smoothTextures()
input tumbler: Mesh = PencilCup(0.04m, 0.082m, 6, 52, "#4a948e", "#ffe7b3", grouped = true)
input journal: Mesh = Sketchbook(0.138m, 0.18m, 0.023m, "#326398", "#ffe5b3")
input chalk: Mesh = CedarPencil(0.135m, "#f4bc5a", "#fff4ea").rotate(90deg, 0deg, 0deg)
    .at(0m, 0.0045m * cos(30deg), -0.0675m)
const foot = point3(0.19m, 0m, -0.16m)
const yaw = 54deg
const pivot = 0.355m
const span = 0.285m
const angle = -25deg
input taskLight: Mesh = ArcLamp(pivot, span, angle, "#f7dca1", 3.8)

const pull = 1.25s
const stop = 2.25s
const length = 4s
const wide = catalogueView(point3(-0.016m, 0.224m, 0m), 1.52m, 16deg, 16deg, 28deg)
const detailView = catalogueView(point3(-0.09m, 0.083m, 0.207m), 0.574m, -15deg, 51deg, 28deg)
const nightDesk = ash(box(2.95m, 0.068m, 1.2m), "#966042")
const panels = box(0.078m, 1.2m, 0.016m).row(27, 0.003m).paint("#466996")
const furniture = [
    object3d("desk", nightDesk, point3(0m, -0.034m, 0m)),
    object3d("paneling", panels, point3(0m, 0.50m, -0.393m)),
    object3d("wall", box(2.5m, 1.2m, 0.05m).paint("#0a1c38"), point3(0m, 0.5m, -0.44m)),
    object3d("lamp", taskLight, foot, yaw = yaw),
    object3d("cup", tumbler.at(0m, -0.038m, 0m), point3(-0.303m, 0.038m, 0.024m)),
    object3d("book", journal, point3(0.223m, 0m, 0.098m), yaw = -18deg),
    object3d("pencil", chalk, point3(0.264m, 0.023m, 0.112m), yaw = -18deg),
    object3d("file", portfolio.at(0m, -0.057m, 0m), point3(-0.076m, 0.057m, 0m))
        .shaping("slide", [shapeKey(pull, 0), shapeKey(stop, 1)], "smooth")
]

fn musicalBox(note: String) -> Sound {
    return resonate(note, 1180ms, [
        overtone(1, 1, 271ms), overtone(2.005, 0.23, 165ms),
        overtone(4.028, 0.16, 75ms), overtone(6.61, 0.18, 42ms)
    ], attack = 5ms, release = 400ms)
}

fn soundtrack(picture: Clip) -> Clip {
    let tune = audioBus("music")
    let foley = audioBus("drawer")
    let slide = noiseBand(490, stop - pull, 1270, seed = 131, attack = 439ms, release = 446ms)
    let tap = noiseBand(1660, 62ms, 160, 1.7, 103, 1ms, 60ms)
    return picture.score(musicalBox("A3"), 0s, 0.39, -0.15, tune)
        .score(musicalBox("E4"), 45ms, 0.28, 0.12, tune)
        .score(musicalBox("B4"), 500ms, 0.23, 0.34, tune)
        .score(musicalBox("F#4"), 875ms, 0.21, -0.17, tune)
        .score(musicalBox("C#4"), pull, 0.21, 0.18, tune)
        .score(tap, pull, 0.25, -0.39, foley)
        .score(slide, pull, 0.24, -0.25, foley)
        .score(tap, stop, 0.33, -0.18, foley)
        .score(tone(163, 157ms, 59), stop, 0.34, -0.13, foley)
        .score(musicalBox("D3"), stop, 0.38, -0.16, tune)
        .score(musicalBox("A4"), stop + 18ms, 0.28, 0.26, tune)
        .score(musicalBox("C#5"), 2.5s, 0.22, 0.045, tune)
        .score(musicalBox("E5"), 2.75s, 0.19, 0.37, tune)
}

// The same five models in a new room. Slide the top drawer into the
// pool of warm light while the camera arcs over the print.
pub fn night() -> Clip {
    let room = scene3d(furniture, wide, "#102237")
        .lit(point3(-0.74m, 0.58m, 0.18m), "#93d2ff", 0.74, "#9ebaff", 0.204)
        .withShadows().withShadowMaps(1024, 1)
        .withShadowSphere("cup", 0.036m).withShadowSphere("file", 0.056m)
        .withPanel(point3(-0.46m, 0.54m, 0.31m), point3(0m, 0m, 0m), 0.25m, 0.58m, "#c0dfff", 1.7, 17deg)
        .withPanel(point3(0.32m, 0.36m, 0.43m), point3(0m, 0.10m, 0m), 0.48m, 0.29m, "#ffdfa8", 2.8)
        .withLamp(point3(0.12m, 0.45m, -0.22m), "#4f96ff", 0.033, 0.53m)
        .withGround("#936853").withBloom(0.25, 0.79).graded(0.97, "aces")
    let lit = withArcLight(room, foot, yaw, pivot, span, angle, strength = 0.052)
    let move = sceneShot(lit, length).withViews([
        viewKey(0s, wide),
        viewKey(1s, catalogueView(point3(-0.035m, 0.171m, 0.05m), 1.17m, 2deg, 19deg, 28deg), "linear"),
        viewKey(2.25s, catalogueView(point3(-0.083m, 0.098m, 0.167m), 0.728m, -24deg, 31deg, 28deg), "linear"),
        viewKey(3.42s, catalogueView(point3(-0.091m, 0.084m, 0.203m), 0.586m, -16deg, 49deg, 28deg), "linear"),
        viewKey(length, detailView, "linear")
    ], "curved")
    return soundtrack(move)
}
