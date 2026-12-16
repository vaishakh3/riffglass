// One five-second take. Only the program supplies the line.
pub enum Presenter { Mira, Ines }
pub enum Framing { Studio, Phone, Handheld }
pub enum Delivery { Measured, Casual, Candid }
pub enum Attitude { Presenting, Curious, Reflective, Warm }

pub record Reading(
    actor: Presenter, line: String,
    camera: Framing = Framing.Handheld(),
    delivery: Delivery = Delivery.Casual(),
    emphasis: String = "",
    pauseAfter: String = "",
    extraPause: Time = 0ms,
    captions: Bool = true,
    attitude: Attitude = Attitude.Presenting()
)
