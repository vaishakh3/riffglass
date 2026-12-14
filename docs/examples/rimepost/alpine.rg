// Rimepost. Three layers of mountain ridges under a winter sky.
// The horizon is the middle row of the equirectangular texture.
fn dawn() -> Surface {
    let lon = fieldInput("u")
    let u = lon.wave().scale(-0.349, 0.5)
    let h = fieldInput("v").scale(-1, 0.5)
    let rise = h.smoothstep(-0.036, 0.083)
    let dusk = colorField("#ffb572").mix(colorField("#ec738d"), rise)
    let clear = dusk.mix(colorField("#32548f"), h.smoothstep(0.056, 0.138))
        .mix(colorField("#10264f"), h.smoothstep(0.125, 0.305))
    let edge = noiseField(u.scale(19), h.scale(117), 81)
    let mist = noiseField(u.scale(27), h.scale(74), 935)
    let clouds = edge.multiply(mist).smoothstep(0.34, 0.68).multiply(h.smoothstep(0.054, 0.17).oneMinus())
    let air = clear.mix(colorField("#ffd8a6"), clouds.scale(0.72))
    let radius = lon.scale(2, -0.825).hypot(h.scale(1, -0.054))
    let glow = air.mix(colorField("#ffdf9b"), radius.smoothstep(0, 0.084).oneMinus())
    let sun = glow.mix(colorField("#fffde0"), radius.smoothstep(0.015, 0.016).oneMinus())

    let y = fieldValue(0.1)
    let seam = noiseField(u.scale(78), y, 86).scale(0.014)
    let rock = noiseField(u.scale(26), y, 12).scale(2, -1).abs()
    let alt = rock.scale(-0.083, 0.072).add(seam)
    let deep = alt.subtract(h).smoothstep(-0.001, 0.001)
    let peaks = colorField("#ab7c9b").mix(colorField("#ffccb1"), h.subtract(seam).smoothstep(0.011, 0.054))
    let rangeFar = sun.mix(peaks, deep)
    let high = noiseField(u.scale(31), y, 78).scale(2, -1).abs().scale(-0.087, 0.042)
    let vein = noiseField(u.scale(217), y, 112).scale(0.017, -0.006)
    let cut = h.subtract(high).subtract(seam.scale(0.86)).add(vein)
    let ice = noiseField(u.scale(132), h.scale(40), 13)
    let shoulder = cut.add(ice.scale(0.042)).smoothstep(0.002, 0.005)
    let stone = colorField("#4b617c").mix(colorField("#9da5c2"), shoulder)
    let first = rangeFar.mix(stone, cut.smoothstep(-0.001, 0.001).oneMinus())
    let crest = noiseField(u.scale(35), y, 9).scale(0.045, -0.072).add(seam.scale(0.44))
    let near = first.mix(colorField("#625982"), crest.subtract(h).smoothstep(-0.001, 0.001))
    let horizon = near.mix(colorField("#f0a4a4"), h.scale(-1).smoothstep(0.006, 0.126))
    return surface(horizon.mix(colorField("#abcdf2"), h.scale(-1).smoothstep(0.13, 0.29)))
}

input sky: Texture = bakeSurface(dawn(), 1024)


// 0.875m by 1m cells, full resolution beneath the skis.
// The track remains clear for eleven metres on either side.
const u = fieldInput("u")
const v = fieldInput("v")
const x = fieldInput("x")
const z = fieldInput("z")
const flank = x.abs().smoothstep(10.5, 48)
const crust = noiseField(u.scale(7), v.scale(18), 341)
const peak = noiseField(u.scale(9), v.scale(16), 17).scale(2, -1).abs()
const drift = peak.scale(-0.073, 0.168).add(crust.scale(0.046))
const swell = z.scale(0.029, 0.28).add(x.scale(0.009)).wave()
const hill = v.scale(0.73, 0.014).add(swell.scale(0.011)).add(crust.scale(0.009)).add(drift.multiply(flank))
pub const slope = hill.heightField(112m, 320m, 84m, 129, 321)

pub fn snowLine(x: Length, z: Length) -> Point3 {
    return point3(x, slope.heightAt(x, z), z)
}

fn powder() -> Surface {
    let ridge = peak.smoothstep(0.26, 0.85)
    let frost = noiseField(x.scale(0.167), z.scale(0.14), 534)
    let line = x.scale(0.297).add(frost.scale(0.24)).wave()
    let cut = x.abs().smoothstep(8.5, 11).multiply(line)
    let clean = colorField("#a2cced").mix(colorField("#f7f4ff"), frost.scale(0.95))
    let rocks = colorField("#6376a2").mix(clean, ridge)
    let edges = clean.mix(rocks, x.abs().smoothstep(16, 40))
    return surface(edges.mix(colorField("#a7d8ec"), cut.scale(0.53)))
}
const cover = powder()

fn tile(col: Int, row: Int, skip: Int, pivot: Point3) -> Mesh {
    return slope.patch(col * 32, row * 32, 32, 32, skip)
        .at(-pivot.x, -pivot.y, -pivot.z).withSurface(cover)
}

fn square(i: Int) -> Node3D {
    let col = i % 4
    let row = round((i - col) / 4)
    let pivot = snowLine(col * 28m - 42m, row * 32m - 144m)
    let fine = tile(col, row, 1, pivot)
    let medium = tile(col, row, 2, pivot)
    let far = tile(col, row, 4, pivot)
    return object3d("snow" + text(i), fine, pivot)
        .withDetail(40m, medium).withDetail(76m, far)
}

const tiles = objectGrid(range(40).map(i => square(i)), 32m)
pub fn piste(at: Point3) -> List<Node3D> {
    return tiles.along(at, at.add(point3(0m, 0m, -68m)), 64m)
}

pub fn sunrise(nodes: List<Node3D>, view: View3D) -> Scene3D {
    return scene3d(nodes, view, "#f2b0b5")
        .lit(point3(-3.7m, 4.25m, -4.4m), "#ffe3bf", 1.24, "#bbd9ff", 0.83)
        .withSkyImage(sky, 2.41, true, shownAt = 2.4)
        .withShadows(0.91).withShadowMaps(1024, 2)
        .withHaze("#f5bdc2", 0.021, "srgb").graded(0.83, "aces")
}
