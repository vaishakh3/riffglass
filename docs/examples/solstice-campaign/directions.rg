// Les Heures • one bottle study for three editions
pub const perfume: String = control("NÉROLI", label = "Perfume",
    aliases = ["product name", "fragrance name", "inscription"],
    description = "Five to twelve capitals. Sets the inscription and the campaign lettering.")
pub const enamel: String = control("#0c3932", label = "Enamel", format = "hex6",
    aliases = ["bottle color", "lacquer color", "body paint"],
    choices = [choice("plum", "#52213c"), choice("lagoon", "#07505a")],
    description = "Body color in #RRGGBB.")
pub const pearl: Bool = control(false, label = "Mother of pearl",
    aliases = ["iridescence", "pearl finish"], choices = [choice("interference", true), choice("clear lacquer", false)],
    description = "Replace the clear lacquer with interference enamel.")
pub const profile: Int = control(1, min = 1, max = 3, step = 1, label = "Silhouette",
    aliases = ["bottle shape", "profile"],
    choices = [choice("straight", 1), choice("bell", 2), choice("hourglass", 3)],
    description = "1 straight, 2 bell, 3 hourglass.")
pub const dusk: Bool = control(false, label = "Eclipse",
    aliases = ["eclipse backdrop", "eclipse scene"], choices = [choice("annular", true), choice("flowers", false)],
    description = "Trade the flower still life for an annular eclipse.")
pub const wall: String = control("#492319", label = "Studio wall", format = "hex6",
    aliases = ["backdrop color", "wall color"], choices = [choice("ink", "#101831"), choice("claret", "#511426")])
pub const rim: String = control("#ffbb76", label = "Rim light", format = "hex6",
    aliases = ["edge light", "rim color"], choices = [choice("ice", "#acddff"), choice("apricot", "#ff9657")])
pub const runtime: Time = control(5s, min = 3s, max = 7.5s, step = 0.5s, label = "Running time",
    aliases = ["duration", "film length"])
pub const aspect: Float = control(1.777778, min = 0.5625, max = 1.78, step = 0.01, label = "Frame ratio",
    aliases = ["aspect ratio", "framing"],
    description = "Set to the delivery width divided by height. 1.777778 wide, 1 square, 0.5625 portrait.")
