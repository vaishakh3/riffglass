// South Wind · model, film and product photograph
pub const casing: String = control("#218575", label = "Housing color", format = "hex6",
    aliases = ["motor shell", "fan paint", "fan housing"], choices = [choice("persimmon", "#d94422"), choice("lagoon", "#027f95")])
pub const speed: Int = control(45, min = 0, max = 90, step = 1, label = "Rotor speed",
    aliases = ["blades per minute", "fan speed"], choices = [choice("slow", 20), choice("brisk", 65)])
pub const tilt: Angle = control(0deg, min = -10deg, max = 20deg, step = 1deg, label = "Head tilt",
    aliases = ["fan angle", "cage tilt"])
pub const rise: Length = control(0.242m, min = 0.21m, max = 0.32m, step = 0.001m, label = "Axle height",
    aliases = ["fan height", "spindle height"])
pub const glaze: String = control("#f4d188", label = "Pot color", format = "hex6",
    aliases = ["glaze", "planter color", "ceramic"], choices = [choice("jade", "#187759"), choice("indigo", "#263154")])
pub const surface: String = control("#deaa70", label = "Desk color", format = "hex6",
    aliases = ["table finish", "desk finish"], choices = [choice("oak", "#c38754"), choice("olive", "#a6a255")])
pub const logo: String = control("SOUTH WIND", label = "Title",
    aliases = ["inscription", "headline"])
pub const time: Time = control(4s, min = 2s, max = 10s, step = 0.1s, label = "Duration",
    aliases = ["run time", "film length"])
pub const cast: Bool = control(true, label = "Cast shadows",
    aliases = ["shadows"], choices = [choice("enabled", true), choice("disabled", false)])
pub const fill: Float = control(0.4, min = 0.0, max = 1.0, step = 0.01, label = "Fill intensity",
    aliases = ["fill light", "fill strength"])
