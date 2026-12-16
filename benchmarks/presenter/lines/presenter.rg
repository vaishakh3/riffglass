// One five-second take. Only the program supplies the line.
pub enum Presenter { Mira, Ines, Portrait(id: String) }
pub enum Framing { Studio, Phone, Handheld }
pub enum Delivery { Measured, Casual, Candid }
pub enum Attitude { Presenting, Curious, Reflective, Warm }
pub enum Pitch {
    Accent(word: String, vowel: Int, semitones: Float),
    Turn(word: String, vowel: Int, semitones: Float)
}

pub record Reading(
    actor: Presenter, line: String,
    camera: Framing = Framing.Handheld(),
    delivery: Delivery = Delivery.Casual(),
    emphasis: String = "",
    pauseAfter: String = "",
    extraPause: Time = 0ms,
    captions: Bool = true,
    attitude: Attitude = Attitude.Presenting(),
    pitch: List<Pitch> = [],
    durationPercent: Int = 100
)
