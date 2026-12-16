pub const perfume: String = control("NÉROLI", label = "Perfume")
pub const enamel: String = control("#601e37", label = "Enamel", format = "hex6")
pub const pearl: Bool = control(false, label = "Mother of pearl")
pub const profile: Int = control(1, min = 1, max = 3, step = 1, label = "Silhouette")
