"""A phone presenter finds the lens and picks up the listener again between beats."""

import numpy as np

from cues import DURATION, _phones


def plan(speech, tracks, seed):
    """Choose targets before fitting local eye rotation. Times are integer ms.

    Millimetres refer to a frontal plane at the moving lens. The display
    stays upright in this approximation even when the phone pitches.
    """
    phones = _phones(speech)
    side = 1 if seed % 2 == 0 else -1
    first_blink = next(t * 1000 for t, weight in tracks["blink"] if weight)
    # Settle before the first sound, and leave both blink strokes intact.
    lead, rise = (138, 70) if side > 0 else (113, 62)
    lock = round(min(phones[0][1] - lead, first_blink - 116, 314))
    screen = None
    if lock >= 200:
        screen = dict(timesMs=[lock - rise, lock], offsetMm=[-side * 15, -53])

    # Find long holds in the original world-space direction. A quick
    # movement, a blink or a directed glance excludes the interval.
    # Never interrupt one saccade with another.
    ms = np.arange(0, DURATION + 1, 5)

    def lane(name):
        return np.interp(ms / 1000, *np.asarray(tracks[name]).T)

    xy = np.column_stack((lane("yaw") + 8 * lane("look"), 6 * lane("up") - lane("pitch")))
    near = np.linalg.norm(xy, axis=1) < 0.59
    quick = np.linalg.norm(xy[8:] - xy[:-8], axis=1) >= 0.19
    near[8:] &= ~quick
    near[:-8] &= ~quick
    active = near & (lane("blink") == 0) & (ms >= (lock if screen else 0))
    runs = np.flatnonzero(np.diff(np.r_[False, active, False])).reshape(-1, 2)
    vowels = [(a + b) / 2 - 81 for p, a, b, _ in phones if p[0] in "aeiou"]
    corrections = []
    for i, j in runs:
        start, stop = int(ms[i]), int(ms[j - 1])
        length = stop - start
        if length < 735:
            continue
        # Lead the next vowel. In silence, pick up a point just below the
        # camera as the head finishes its turn. Follow the horizontal lead
        # of the next head movement without moving the head itself.
        def beat(place):
            at = start + length * place
            nearby = (t for t in vowels if abs(t - at) < 0.065 * length)
            return round(min(nearby, key=lambda t: abs(t - at), default=at))

        leave, back = beat(0.31), beat(0.665)
        yaw = np.interp([leave / 1000, (leave + 210) / 1000], *np.asarray(tracks["yaw"]).T)
        direction = side
        if abs(yaw[1] - yaw[0]) > 0.15:
            direction = 1 if yaw[1] > yaw[0] else -1
        corrections.append(
            dict(
                timesMs=[leave, leave + 42, back, back + 49],
                offsetMm=[direction * (10 if length > 1140 else 7), -6 if side > 0 else -8],
            )
        )
    return dict(screen=screen, corrections=corrections)


def aim(ms, lens, target, direction):
    """Apply the plan to the desired points in metres, before the head transform."""

    def fade(times, values):
        u = np.interp(ms, times, values)[:, None]
        return u * u * (3 - 2 * u)

    for cue in direction["corrections"]:
        weight = fade(cue["timesMs"], [0, 1, 1, 0])
        target[:, :2] += weight * (0.001 * np.array(cue["offsetMm"]))
    screen = direction["screen"]
    if screen:
        weight = fade(screen["timesMs"], [1, 0])
        pixel = lens[:, :2] + 0.001 * np.array(screen["offsetMm"])
        target[:, :2] += weight * (pixel - target[:, :2])
