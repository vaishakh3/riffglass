use "presenter.rg"

const Shot = Reading(
    Presenter.Ines(), "Be honest. Would you keep this take, or try one more?",
    attitude = Attitude.Curious(),
    emphasis = "keep", pauseAfter = "take", extraPause = 120ms,
    pitch = [
        Pitch.Turn("keep", 1, 0.6),
        Pitch.Turn("take", 1, -0.8),
        Pitch.Accent("try", 1, 1.45),
        Pitch.Turn("more", 1, 1.1)
    ]
)
