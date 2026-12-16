use "presenter.rg"

const Shot = Reading(
    Presenter.Portrait("mara"), "Watch the light move across the glass.",
    camera = Framing.Handheld(), delivery = Delivery.Candid(),
    emphasis = "light", attitude = Attitude.Curious(),
    durationPercent = 125,
    pitch = [Pitch.Accent("light", 1, 1.9), Pitch.Turn("glass", 1, 0.9)]
)
