// Shared paint and metal finishes. The color is an sRGB hex value.
pub fn enamel(piece: Mesh, color: String = "#df4923") -> Mesh {
    return piece.paint(color).material(0.09, 0.32).clearcoat(0.38, 0.19)
}

pub fn brass(piece: Mesh, color: String = "#e2ad62") -> Mesh {
    return piece.paint(color).material(0.94, 0.25)
}

pub fn stoneware(piece: Mesh, color: String = "#2258a4") -> Mesh {
    return piece.paint(color).material(0, 0.3).clearcoat(0.64, 0.13)
}

// Keep the same part names in the close and distant versions.
pub fn detail(fine: Bool, near: Int, far: Int) -> Int {
    if fine { return near }
    return far
}

// Horizontal ash grain. A low-frequency bend varies the spacing of
// the growth rings. Fine pores follow the same local direction.
const u = fieldInput("u")
const v = fieldInput("v")
const swell = noiseField(u.scale(2.8), v.scale(3), 3)
const rings = v.scale(92).add(swell.scale(5.8)).add(noiseField(u.scale(10), v.scale(14), 11).scale(0.48))
const pores = noiseField(u.scale(79), rings.scale(1.7), 24)
const wood = rings.wave().power(3).scale(0.32).add(pores.scale(0.68))
const grain = surface(colorField("#ffffff").mix(colorField("#dfc6ae"), wood))
input veneer: Texture = bakeSurface(grain, 512)

pub fn ash(piece: Mesh, color: String = "#dca879") -> Mesh {
    return piece.withTexture(veneer).paint(color).material(0, 0.56).smoothTextures()
}
