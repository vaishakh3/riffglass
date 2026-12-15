// Les Heures • one bottle study for three editions
pub const perfume: String = control("NÉROLI", label = "Perfume",
    description = "Five to twelve capitals. Sets the inscription and the campaign lettering.")
pub const enamel: String = control("#0c3932", label = "Enamel", description = "Body color in #RRGGBB.")
pub const pearl: Bool = control(false, label = "Mother of pearl", description = "Replace the clear lacquer with interference enamel.")
pub const profile: Int = control(1, min = 1, max = 3, step = 1, label = "Silhouette",
    description = "1 straight, 2 bell, 3 hourglass.")
pub const dusk: Bool = control(false, label = "Eclipse", description = "Trade the flower still life for an annular eclipse.")
pub const wall: String = control("#492319", label = "Studio wall")
pub const rim: String = control("#ffbb76", label = "Rim light")
pub const runtime: Time = control(5s, min = 3s, max = 7.5s, step = 0.5s, label = "Running time")
pub const aspect: Float = control(1.777778, min = 0.5625, max = 1.78, step = 0.01, label = "Frame ratio",
    description = "Set to the delivery width divided by height. 1.777778 wide, 1 square, 0.5625 portrait.")
