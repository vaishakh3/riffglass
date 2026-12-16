"""Small conjugate corrections in sustained phone fixations. Units are degrees and ms."""

import numpy as np

from cues import _phones, sample


def prepare(speech, tracks):
    """Retain the closure frame and ease the return according to the next syllable."""
    phones = _phones(speech)
    vowels = [round((a + b) / 2) for name, a, b, _ in phones if name[0] in "aeiou"]
    keys = [list(row) for row in tracks["blink"]]
    recovery = []
    for i, (start, value) in enumerate(keys):
        if value != 1 or keys[i - 1][1] == 1:
            continue
        # The fields below come from _blink_keys. Keep the downstroke,
        # closed interval and zero endpoints intact, including both eyes.
        at = 1000 * start
        pause = next((a - at for _, a, _, _ in phones if a >= at), 500)
        cheek = sample(tracks.get("cheek", tracks["smile"]), start)
        brow = sample(tracks["brow"], start)
        ease = np.clip((pause - 135) / 250, 0.0, 1.0)
        delay = round(np.clip(16 * (cheek - brow) + 6 * ease, -7, 10))
        # The longer stroke already holds the lids together for much
        # of the next frame. Keep its first partial opening intact.
        long_blink = keys[i + 1][0] - start > 0.019
        for j in (i + 2, i + 3):
            if not long_blink or j == i + 3:
                keys[j][0] = round(keys[j][0] + delay / 1000, 3)
        recovery.append(delay)
    plan = dict(vowelsMs=vowels, recoveryMs=recovery, corrections=[])
    return dict(tracks, blink=keys), plan


def motion(ms, tracks, aim, plan):
    """Offsets after compensation. Do not steer the original lens, screen or glance."""
    # The sampling clock also contains authored head and eye keys.
    # Exclude fast intervals by duration, independent of their key count.
    blink = np.interp(ms / 1000, *np.asarray(tracks["blink"]).T)
    # Leave headroom inside the 2 degree lens gate. A display cue or
    # directed glance is several degrees away and stays untouched.
    still = (np.linalg.norm(aim, axis=1) < 1.25) & (blink == 0)
    for window in (-40, 40):
        near = np.clip(np.searchsorted(ms, ms + window), 0, len(ms) - 1)
        still &= np.linalg.norm(aim[near] - aim, axis=1) <= 0.16
    changes = np.flatnonzero(np.diff(np.r_[False, still, False]))
    tilt = np.column_stack(
        [np.interp(ms / 1000, *np.asarray(tracks[k]).T) for k in ("yaw", "pitch")]
    )
    tilt[:, 1] *= -1
    correction = np.zeros_like(aim)
    events = []

    def ramp(t):
        x = np.clip(t, 0.0, 1.0)
        return x * x * (3 - 2 * x)

    for i, j in changes.reshape(-1, 2):
        a, b = int(ms[i]), int(ms[j - 1])
        if b - a < 390:
            continue
        # A small tracking error accumulates during a turn. Reacquire
        # before the next vowel, or near the centre of the hold in silence.
        mid = (a + b) // 2
        beats = (v - 65 for v in plan["vowelsMs"] if a + 145 <= v - 65 <= b - 145)
        at = min(beats, key=lambda v: abs(v - mid), default=mid)
        turn = tilt[j - 1] - tilt[i]
        distance = np.linalg.norm(turn)
        if distance < 0.2:
            continue
        axis = turn / distance
        extent = min(0.28, 0.17 + 0.045 * distance)
        # Both eyes counter-rotate together, briefly overshoot, then settle
        # back on the original point. Never slip one iris independently.
        drift = ramp((ms - a) / (at - a))
        catch = ramp((ms - at) / 36)
        settle = ramp((ms - at - 36) / (b - at - 36))
        amount = (drift - catch) - 0.22 * (catch - settle)
        correction[i:j] = amount[i:j, None] * (extent * axis)
        events.append(
            dict(timesMs=[a, at, at + 36, b], driftDegrees=np.round(extent * axis, 4).tolist())
        )
    plan["corrections"] = events
    return correction
