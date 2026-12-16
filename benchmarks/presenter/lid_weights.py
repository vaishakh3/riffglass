"""Two additive offsets for Mira's upper lids, in donor shape weights."""


def lid_closure(*, blink=False):
    # Reduce the aperture by 1.02 mm on her left and 0.82 mm on her right.
    # The blink target adds only the remainder to the relaxed bind pose.
    return tuple(
        ("eye-" + side + "-closure", 0.965 - rest if blink else rest)
        for side, rest in (("left", 0.10), ("right", 0.08))
    )
