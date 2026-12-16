"""Turn five seconds of aligned Flite phones into editable linear animation curves."""

from array import array
from bisect import bisect_right
from dataclasses import dataclass
import heapq
import math
import sys

FPS = 24
DURATION = 5000  # ms internally, seconds in the published curves
LIMIT = 128
ATTITUDES = ("presenting", "curious", "reflective", "warm")
MOUTH = ("open", "wide", "round", "seal", "smile")
RANGES = {name: (0, 1) for name in (*MOUTH, "brow", "blink", "breath")}
RANGES.update(look=(-1, 1), up=(-1, 1), yaw=(-6, 6), pitch=(-4, 4), roll=(-2, 2))

# Articulation targets in neutral rig units. The four columns control jaw
# opening, retraction, pursing and lip pressure. Tongue stops keep a gap.
_TARGETS = {
    "aa": (0.78, 0.13, 0.05, 0),
    "ae": (0.69, 0.45, 0, 0),
    "ah": (0.55, 0.10, 0.04, 0),
    "ao": (0.58, 0.02, 0.57, 0),
    "ax axr": (0.29, 0.09, 0.08, 0),
    "eh": (0.46, 0.39, 0, 0),
    "er": (0.26, 0.03, 0.39, 0),
    "ih ix": (0.31, 0.45, 0, 0),
    "iy": (0.23, 0.69, 0, 0),
    "uh": (0.34, 0.02, 0.47, 0),
    "uw ux": (0.18, 0, 0.86, 0),
    "aw": (0.73, 0.13, 0.05, 0),
    "ay": (0.81, 0.22, 0, 0),
    "ey": (0.48, 0.46, 0, 0),
    "ow": (0.48, 0, 0.62, 0),
    "oy": (0.53, 0.01, 0.61, 0),
    "m b p em": (0, 0, 0, 0),
    "f v": (0.07, 0.18, 0, 0.36),
    "dh th": (0.16, 0.18, 0, 0),
    "s z": (0.10, 0.33, 0, 0),
    "sh zh ch jh": (0.17, 0.04, 0.42, 0),
    "t d n en dx nx": (0.13, 0.15, 0, 0),
    "k g ng eng": (0.21, 0.09, 0.03, 0),
    "l el": (0.25, 0.18, 0, 0),
    "w wh": (0.15, 0, 0.82, 0),
    "y": (0.20, 0.51, 0, 0),
    "r": (0.23, 0.03, 0.42, 0),
    "hh h q": (0.35, 0.11, 0.04, 0),
}
TARGET = {name: values for group, values in _TARGETS.items() for name in group.split()}
GLIDE = {"aw": "uw", "ay": "iy", "ey": "iy", "ow": "uw", "oy": "iy"}
BILABIAL = {"m", "b", "p", "em"}


def _phones(speech):
    rate = speech["sampleRate"]
    if rate <= 0 or speech["samples"] != rate * 5:
        raise ValueError("Expected a five-second alignment")
    active = []
    previous = 0
    for p in speech["phones"]:
        a, b = p["startSample"], p["endSample"]
        if not (type(a) is type(b) is int and previous <= a < b <= speech["samples"]):
            raise ValueError("Phone sample intervals must be ordered and in range")
        previous = b
        name = p["phone"].lower().rstrip("012")
        if name in ("pau", "sil", "sp"):
            continue
        if name not in TARGET:
            raise ValueError(f"Unknown phone {name!r}")
        active.append((name, a * 1000 / rate, b * 1000 / rate, p.get("word")))
    if not active:
        raise ValueError("Expected at least one speech phone")
    return active


def _ease(a, b, t):
    x = min(1, max(0, (t - a) / (b - a)))
    return x * x * (3 - 2 * x)


def _contacts(phones):
    # Round outwards. Leave a complete contact on the nearest picture
    # even if the acoustic interval falls entirely between frame starts.
    spans = []
    for name, a, b, _ in phones:
        if name in BILABIAL:
            frame = min(FPS * 5 - 1, round((a + b) * FPS / 2000)) * 1000 / FPS
            lo = max(0, math.floor(min(a - 12, frame - 2)))
            hi = min(DURATION, math.ceil(max(b + 2, frame + 2)))
            if spans and lo <= spans[-1][1] + 10:
                spans[-1] = (spans[-1][0], max(hi, spans[-1][1]))
            else:
                spans.append((lo, hi))
    return spans


def _prosody(phones, pcm, rate):
    """Find the centre of energy of each voiced vowel in the aligned mono PCM16."""
    if pcm is None:
        return {}, []
    if rate != 48000 or len(pcm) != 480000:
        raise ValueError("Expected five seconds of mono PCM16 at 48 kHz")
    samples = array("h")
    samples.frombytes(pcm)
    if sys.byteorder != "little":
        samples.byteswap()
    vowels = {}
    for name, a, b, _ in phones:
        if name[0] not in "aeiou":
            continue
        start, stop = round(a * 48), round(b * 48)
        power, moment = 0, 0
        for i in range(start, stop):
            square = samples[i] ** 2
            power += square
            moment += i * square
        center = (moment / power + 0.5) / 48 if power else (a + b) / 2
        vowels[a] = (center, math.sqrt(power), b - a)
    peak = max((v[1] for v in vowels.values()), default=0)
    if not peak:
        return {}, []
    vowels = {t: (at, level / peak, width) for t, (at, level, width) in vowels.items()}
    # A brief vowel can guide the jaw without adding another head gesture.
    accents = []
    for at, level, width in sorted(vowels.values(), key=lambda row: -row[1]):
        if level >= 0.5 and all(abs(at - other) >= 370 for other, _, _ in accents):
            accents.append((at, level, min(width, 250)))
    return vowels, accents


@dataclass(frozen=True)
class LipTiming:
    """Signed changes to the lead of strongly rounded and spread targets, in ms."""

    round_ms: float = 18
    wide_ms: float = 8

    def __post_init__(self):
        # Even a 58 ms lead stays inside the normal 92 ms neighbourhood.
        for value in (self.round_ms, self.wide_ms):
            if type(value) not in (int, float) or not -30 <= value <= 30:
                raise ValueError("Lip timing offsets must be between -30 and +30 ms")


def _articulate(phones, contacts, t, smile, rest, vowels, lip_timing=None):
    # Anticipate the next phone and carry a little of the one before.
    # A short vowel is reduced by its neighbors. Longer diphthongs glide
    # between two targets without another onset of the jaw.
    sums, total = [0.0] * 4, 0.0
    width_mass = width_value = round_mass = round_value = 0.0
    previous = -100
    for name, a, b, _ in phones:
        pause, previous = a - previous, b
        if not a - 92 < t < b + 26:
            continue
        span = b - a
        lead = 58 if name in ("w", "ow", "uw", "r") else 48
        if pause > 120:
            lead = 92
        peak = a + min(17, 0.25 * span)
        weight = _ease(a - lead, peak, t)
        weight *= 1 - _ease(b - min(28, 0.32 * span), b + 26, t)
        start, end = TARGET[name], TARGET[GLIDE.get(name, name)]
        # Softer, shorter vowels get less jaw excursion. Move a glide
        # toward its recorded energy centre without moving the lip contacts.
        shift = 0
        if a in vowels:
            center, level, _ = vowels[a]
            shift = max(-10, min(10, 0.45 * (center - (a + b) / 2)))
            gain = 0.82 + 0.18 * level
            start = (gain * start[0], *start[1:])
            end = (gain * end[0], *end[1:])
        mix = _ease(0.22, 0.85, (t + 7 - shift - a) / span)
        for i in range(4):
            sums[i] += weight * (start[i] + mix * (end[i] - start[i]))
        total += weight
        if lip_timing and a != phones[0][1] and pause <= 120 and t < peak:
            # Alter the rising influence only. Never prepare a new vowel
            # across a bilabial closure. The first sound keeps its pre-roll.
            if any(t <= hi and lo < a for lo, hi in contacts):
                continue
            spread = start[1] - start[2]
            if spread > 0.20:
                shift = lip_timing.wide_ms * _ease(0.20, 0.55, spread)
                delta = _ease(a - lead - shift, peak, t) - weight
                width_mass += delta
                width_value += delta * (start[1] + mix * (end[1] - start[1]))
            elif spread < -0.20:
                shift = lip_timing.round_ms * _ease(0.20, 0.55, -spread)
                delta = _ease(a - lead - shift, peak, t) - weight
                round_mass += delta
                round_value += delta * (start[2] + mix * (end[2] - start[2]))
    idle = (0.009 + 0.138 * rest, 0.026 + 0.10 * rest, 0, 0)
    jaw, wide, purse, seal = [(s + v * max(0, 1 - total)) / max(1, total) for s, v in zip(sums, idle)]
    # Freeze the original coupling to the smile for a controlled comparison.
    smile_purse = purse
    if lip_timing:
        mass = total + width_mass
        wide = (sums[1] + width_value + idle[1] * max(0, 1 - mass)) / max(1, mass)
        purse = (sums[2] + round_value) / max(1, total + round_mass)
    # Override the overlap on both sides of a true lip closure.
    contact = max((_ease(a - 55, a, t) * (1 - _ease(b, b + 48, t)) for a, b in contacts), default=0)
    free = 1 - contact
    return (
        jaw * free,
        wide * free,
        purse * free,
        contact + seal * free,
        smile * free * (1 - 0.87 * smile_purse) * (1 - 0.40 * seal),
    )


def _beats(speech, phones, *, keyword=True):
    start, end = phones[0][1], phones[-1][2]
    span = end - start
    vowels = [((a + b) / 2, word) for name, a, b, word in phones if name[0] in "aeiou"]
    first = min(start + 0.25 * span, vowels[0][0]) if vowels else start + 0.1 * span
    last = max(end - 0.22 * span, vowels[-1][0]) if vowels else end - 0.1 * span
    words = speech.get("words", [])
    emphasis = [
        t
        for t, i in vowels
        if keyword and i is not None and i < len(words) and words[i]["word"].lower() == "smile"
    ]
    focus = (
        emphasis[0]
        if emphasis
        else min(
            (t for t, _ in vowels), key=lambda t: abs(t - start - 0.63 * span), default=start + 0.63 * span
        )
    )
    focus = min(end - 0.22 * span, max(start + 0.50 * span, focus))
    # Prefer a phrase break for the blink. With no pause, use the lead-in
    # or a nearby consonant. The second blink belongs to the release.
    gaps = [(p[2] + q[1]) / 2 for p, q in zip(phones, phones[1:]) if q[1] - p[2] >= 210]
    pivot = start + 0.40 * span
    turn = min(gaps, key=lambda t: abs(t - pivot), default=pivot)
    pivot = min(start + 0.5 * span, max(start + 0.24 * span, turn))
    muted = [(a + b) / 2 for name, a, b, _ in phones if name[0] not in "aeiou"]
    if gaps:
        blink = turn
    elif start >= 300:
        blink = start / 2
    else:
        blink = min(muted, key=lambda t: abs(t - turn), default=turn)
    second = end + min(390, (DURATION - end) * 0.34)
    # Leave room for both eyelids to reopen on an alternate, longer read.
    return (start, first, pivot, focus, last, end, max(125, min(4000, blink)), min(DURATION - 200, second))


def thought_glance(speech):
    """Plan one fixation from the alignment, independently of the fitted animation."""
    phones = _phones(speech)
    start, end = phones[0][1], phones[-1][2]
    gaps = [
        (left[2], right[1], left[3])
        for left, right in zip(phones, phones[1:])
        if left[3] is not None
        and right[3] is not None
        and left[3] != right[3]
        and right[1] - left[2] >= 80
        and left[2] >= start + 360
        and right[1] <= end - 420
    ]
    if not gaps:
        return None
    focus = start + 0.55 * (end - start)
    a, b, word = min(gaps, key=lambda g: abs((g[0] + g[1]) / 2 - focus))
    middle = (a + b) / 2
    hold = round(min(280, max(135, b - a - 48)))
    at = round(middle - hold / 2)
    return dict(
        afterWord=word,
        timesMs=[at - 55, at, at + hold, at + hold + 70],
        xDegrees=-4.6 if middle < focus else 4.6,
        yDegrees=-1.15,
    )


def _blink_keys(one, two):
    # A quick downstroke, a short closed hold straddling an actual picture,
    # and a slower return. The second blink is a little longer.
    keys = [(0, 0)]
    for center, width in ((one, 1), (two, 1.23)):
        at = round(round(center * FPS / 1000) * 1000 / FPS)
        for offset, weight in (
            (-72, 0),
            (-48, 0.18),
            (-19, 0.79),
            (-6, 1),
            (11, 1),
            (37, 0.66),
            (72, 0.17),
            (108, 0),
        ):
            keys.append((at + round(width * offset), weight))
    return keys + [(DURATION, 0)]


# Use words only through their alignment. An acoustic emphasis marked by the
# narrator can precede the middle of the line or fall in the last syllable.
def _intention(speech, phones, vowels, beats, attitude):
    if attitude == "presenting":
        return None
    if attitude not in ATTITUDES:
        raise ValueError("Unknown attitude")
    start, _, _, focus, last, end, _, _ = beats
    nuclei = [vowels.get(a, ((a + b) / 2, 0, b - a)) for name, a, b, _ in phones if name[0] in "aeiou"]
    # External narration can omit the synthesis procedure completely.
    mark = speech
    for key in ("procedure", "delivery", "emphasis"):
        mark = mark.get(key) if isinstance(mark, dict) else None
    if isinstance(mark, dict):
        a, b = mark.get("startSample"), mark.get("endSample")
        if type(a) is type(b) is int and 0 <= a < b <= speech["samples"]:
            focus = min(end, max(start, 500 * (a + b) / speech["sampleRate"]))
    elif nuclei:
        # Follow a prominent syllable near the middle, even on a line with
        # no word indices. Neither the text nor a particular keyword is a cue.
        centre, width = start + 0.57 * (end - start), max(420, 0.42 * (end - start))
        focus = max(nuclei, key=lambda n: n[1] - ((n[0] - centre) / width) ** 2)[0]
    if nuclei:
        last = nuclei[-1][0]
    return attitude, focus, last


def _gesture(t, beats, intention, nod, tilt, brow):
    """Direct the face without changing the camera, breath or speech clock."""
    kind, focus, last = intention
    start, first, turn, _, _, end, _, release = beats

    def rise(centre, lead, hold, fall):
        return _ease(centre - lead, centre, t) * (1 - _ease(centre + hold, centre + hold + fall, t))

    accent = rise(focus - 50, 205, 28, 325)
    listen = rise(end + 220, 346, 280, 750)
    settle = _ease(end - 12, end + 290, t)
    # A short greeting, an accent and an intake before the next clause. The
    # slow cheeks keep this intent even when the lips purse or close.
    greeting = rise(first + 30, 365, 51, 411)
    if kind == "curious":
        # A lifted chin on the last vowel. Hold the tilt and raised brows
        # longer than the voice, then bring the lips together to listen.
        inquiry = rise(last - 43, 335, max(0, end - last) + 171, 642)
        nod = 0.71 * nod + 0.56 * accent - 2.18 * inquiry + 0.38 * listen
        tilt = 0.54 * tilt - 0.31 * accent + 1.48 * rise(last + 109, 488, 352, 793)
        brow = 0.57 * brow + 0.08 + 0.16 * accent + 0.49 * inquiry
        smile = 0.064 + 0.19 * greeting + 0.21 * accent + 0.12 * listen
        rest = 0.15 * rise(end + 85, 109, 0, 250)
    elif kind == "reflective":
        # Let the chin drop a little into the break. Finish the second
        # thought with a nearly still, closed mouth and a small nod.
        thought = rise(turn - 30, 428, 66, 493)
        nod = 0.52 * nod + 1.36 * thought + 0.97 * rise(last + 93, 239, 29, 413)
        tilt = 0.62 * tilt - 0.75 * thought - 0.42 * settle
        brow = 0.49 * brow + 0.26 * accent + 0.09 * listen
        smile = 0.024 + 0.07 * greeting + 0.14 * accent + 0.069 * listen
        rest = 0
    else:
        # A smile emerges during the stressed word, then eases back. Let
        # the cheek hold after the lips stop showing the teeth.
        delight = rise(focus + 99, 376, 154, 601)
        nod = 0.70 * nod - 0.61 * delight + 0.69 * rise(end + 88, 240, 0, 318)
        tilt = 0.64 * tilt + 0.78 * delight + 0.47 * listen
        brow = 0.78 * brow + 0.11 * accent - 0.06 * delight
        smile = 0.174 + 0.17 * greeting + 0.49 * delight + 0.26 * listen
        rest = 0.33 * rise(end + 136, 222, 0, 423)
    return (
        min(3.94, max(-3.94, nod)),
        min(1.98, max(-1.98, tilt)),
        max(0, min(1, brow)),
        min(0.81, smile),
        rest,
    )


def _carry_cheeks(values):
    # Follow changes in expression with a short distributed lag. No phone
    # contacts in this signal. Sample only the regular grid, so an extra
    # off-grid closure pin cannot alter an impulse response.
    def held(t):
        return values[max(0, t)]

    return {
        t: round((held(t) + 2 * held(t - 25) + 3 * held(t - 45) + 2 * held(t - 70) + held(t - 115)) / 9, 7)
        for t in range(0, DURATION + 1, 5)
    }


def _pose(t, beats, accents, *, conversational=False, glance=None, intention=None):
    start, first, turn, focus, last, end, blink, release = beats

    def move(a, b):
        return _ease(a, b, t)

    def pulse(center, rise, fall):
        return move(center - rise, center) * (1 - move(center, center + fall))

    # One greeting, a small head turn at the phrase break, and a nod
    # through the last vowel. Positive pitch lowers the nose.
    yaw = (
        -1.9
        + 3.45 * move(start - 290, first + 198)
        - 3.75 * move(turn - 515, turn + 118)
        + 4.68 * move(turn + 60, focus + 245)
        - 3.75 * move(last - 405, end + 290)
        + 1.66 * move(release, release + 824)
        - 0.19 * pulse(first + 457, 321, 421)
    )
    pitch = (
        0.26
        - 1.62 * pulse(start - 15, 344, 208)
        + 1.32 * pulse(first + 87, 165, 286)
        + 0.69 * pulse(turn - 256, 183, 218)
        - 1.43 * pulse(turn + 118, 240, 316)
        + 0.79 * pulse(focus + 76, 176, 223)
        - 0.84 * pulse(last - 219, 307, 178)
        + 1.80 * pulse(last + 72, 181, 383)
        - 0.95 * pulse(release + 253, 372, 615)
    )
    roll = (
        0.55
        - 1.25 * move(start, first + 352)
        + 1.61 * move(turn - 358, turn + 342)
        - 1.62 * move(focus - 140, last - 66)
        + 1.39 * move(end, release + 560)
    )
    # Compensate head angles while making small independent changes of
    # fixation. Brief downward glances coincide with closing lids.
    x = (
        -0.29
        + 0.61 * move(first + 96, first + 144)
        - 0.49 * move(focus - 96, focus - 38)
        + 0.34 * move(last + 38, last + 86)
        - 1.42 * pulse(blink, 54, 114)
        + 1.16 * pulse(release, 71, 145)
    )
    y = (
        0.11
        - 0.28 * move(turn + 162, turn + 222)
        + 0.30 * move(end - 144, end - 92)
        - 1.11 * pulse(blink, 48, 105)
        - 1.33 * pulse(release, 62, 146)
    )
    breath = (
        0.30
        + 0.38 * pulse(start - 75, 358, 1027)
        + 0.22 * pulse(turn + 33, 236, 810)
        - 0.16 * pulse(end - 38, 1137, 525)
        + 0.41 * pulse(release + 526, 775, 1070)
    )
    brow = (
        0.14
        + 0.40 * pulse(first - 122, 260, 378)
        + 0.23 * pulse(turn + 192, 198, 335)
        + 0.14 * pulse(focus - 32, 205, 248)
        + 0.21 * pulse(last - 58, 301, 335)
        + 0.10 * pulse(release + 300, 306, 635)
    )
    rest = move(end, end + 416) * (1 - 0.26 * move(release + 375, release + 1090))
    smile = (
        0.20
        + 0.21 * pulse(first + 84, 420, 514)
        + 0.12 * pulse(turn - 216, 198, 390)
        + 0.35 * pulse(focus + 74, 266, 512)
        + 0.57 * move(end - 82, release + 411)
        - 0.08 * move(release + 472, release + 1074)
    )
    if accents:
        # The brow leads the stressed sound. A softer nod follows it and
        # settles more slowly over long vowels. Leave the broader phrasing.
        pitch *= 0.72
        roll *= 0.9
        for at, level, width in accents:
            lead = pulse(at - 76, 191 + 0.38 * width, 159 + 0.23 * width)
            nod = pulse(at + 64, 161 + 0.31 * width, 230 + 0.42 * width)
            pitch += level * (0.39 * nod - 0.16 * lead)
            roll -= level * 0.19 * pulse(at + 105, 235, 282)
            brow += level * (0.105 * lead - 0.027 * nod)
            breath += level * 0.047 * (pulse(at - 115, 272, 275) - pulse(at + 154, 219, 352))
    # Keep the torso and face on different axes while meeting the lens.
    if conversational:
        # Address the phone just across the nose. Open out the head turn
        # on the phrase break and come back to the listener on the last word.
        yaw = 1.49 * yaw - 0.87 - 0.91 * pulse(turn + 31, 390, 558) + 0.59 * pulse(release + 280, 457, 683)
        pitch = 1.16 * pitch + 0.66 + 0.71 * pulse(focus + 124, 258, 316)
        roll = 1.29 * roll - 0.62 - 0.40 * pulse(focus - 95, 365, 770) + 0.18 * pulse(release, 278, 604)
        yaw = min(5.72, max(-5.72, yaw))
        pitch = min(3.96, max(-3.96, pitch))
        roll = min(1.98, max(-1.98, roll))
        # Let the smile come and go a little as the speaker listens.
        smile *= 1.0 - 0.23 * move(release + 234, release + 1022)
        brow += 0.112 * pulse(first - 24, 238, 384) + 0.078 * pulse(last - 97, 182, 391)
    else:
        yaw = min(5.99, yaw + 3.2)
        pitch = min(3.99, pitch + 1.35)
        roll = min(1.97, roll + 0.86)
    if intention:
        pitch, roll, brow, smile, rest = _gesture(t, beats, intention, pitch, roll, brow)
    if glance:
        plan, anchor = glance
        leave, arrive, back, lock = plan["timesMs"]
        # The eyes move first, then hold a world-space fixation as the head
        # catches up. Restore lens contact before the slower head settles.
        gaze = move(leave, arrive) * (1 - move(back, lock))
        x += (plan["xDegrees"] - x) * gaze
        y += (plan["yDegrees"] - y) * gaze
        follow = move(arrive + 12, back + 55)
        settle = move(leave - 220, leave - 32) * (1 - move(lock + 35, lock + 430))
        side = math.copysign(1, plan["xDegrees"])
        heading = min(3.45, max(-1.45, side * anchor[0]))
        yaw += (side * (heading + 1.95 * follow) - yaw) * settle
        pitch += (min(anchor[1], 3.1) + 0.64 * follow - pitch) * settle
    return yaw, pitch, roll, (x - yaw) / 8, (y + pitch) / 6, breath, brow, smile, rest


def _fit(values, pins, error):
    """Subdivide the segment with the largest linear value error first."""
    kept = sorted(pins | {0, DURATION})
    if len(kept) > LIMIT:
        raise ValueError("Too many separate lip contacts for a single shot")
    times = list(values)
    indices = {time: i for i, time in enumerate(times)}
    pending = []

    def split(a, b):
        slope = (values[b] - values[a]) / (b - a)
        peak, index = error, None
        for t in times[indices[a] + 1 : indices[b]]:
            delta = abs(values[t] - (values[a] + (t - a) * slope))
            if delta > peak:
                peak, index = delta, t
        if index is not None:
            heapq.heappush(pending, (-peak, index, a, b))

    for a, b in zip(kept, kept[1:]):
        split(a, b)
    while pending and len(kept) < LIMIT:
        _, t, a, b = heapq.heappop(pending)
        kept.append(t)
        split(a, t)
        split(t, b)
    return [[t / 1000, round(values[t], 4)] for t in sorted(kept)]


def _jaw_path(values, contacts):
    """Damp short jaw impulses on the regular five millisecond clock.

    Use the same amount of anticipation and carry-over. Reflect the open
    curve with a negative sign at each contact to bring the jaw to rest
    without borrowing motion from a vowel on the other side. Hold the
    original end values beyond the shot. The remaining mouth cues, including
    lip pressure, are independent of this filter.
    """
    kernel = [(dt, math.exp(-0.5 * (dt / 34) ** 2)) for dt in range(-100, 101, 5)]
    scale = sum(weight for _, weight in kernel)

    def read(t, left, right):
        if t < left:
            t, sign = 2 * left - t, -1
        elif t > right:
            t, sign = 2 * right - t, -1
        else:
            sign = 1
        if t <= left or t >= right:
            return 0
        # Contact pins need not be multiples of five milliseconds. Resolve
        # the reflected sample against the regular grid, including padding.
        whole, extra = divmod(max(0, min(t, DURATION)), 5)
        base = values[whole * 5]
        if extra:
            base += (values[whole * 5 + 5] - base) * extra / 5
        return sign * base

    result = {}
    upcoming, left = 0, -math.inf
    for t in values:
        while upcoming < len(contacts) and contacts[upcoming][1] < t:
            left = contacts[upcoming][1]
            upcoming += 1
        right = contacts[upcoming][0] if upcoming < len(contacts) else math.inf
        if t >= right:
            result[t] = 0
        else:
            opening = sum(weight * read(t + dt, left, right) for dt, weight in kernel) / scale
            result[t] = max(0.0, min(1.0, opening))
    return result


def _short_vowels(tracks, phones, contacts):
    """Spread a short vowel's opening over both available display instants.

    A strong preparatory seal can obscure the second picture of a vowel
    between two bilabials. Keep the acoustic contacts, existing sealed frames
    and each mouth curve's integral up to four-place key rounding.
    Other channels, longer vowels and intervals too short to open stay put.
    """
    # Keep a diphthong's two distinct targets and all syllabic consonants.
    steady = {"aa", "ae", "ah", "ao", "ax", "axr", "eh", "er", "ih", "ix", "iy", "uh", "uw", "ux"}
    for before, vowel, after in zip(phones, phones[1:], phones[2:]):
        name, a, b, _ = vowel
        if before[0] not in BILABIAL or after[0] not in BILABIAL or name not in steady:
            continue
        if before[2] != a or after[1] != b:
            continue
        # Integer key times are in milliseconds. Only work inside unbroken
        # vowels with room for at least 12 ms to open and close on each side.
        first, stop = math.ceil(a * FPS / 1000), math.ceil(b * FPS / 1000)
        if stop - first != 2:
            continue
        u = math.floor(first * 1000 / FPS)
        v = math.ceil((first + 1) * 1000 / FPS)
        end = math.floor(b - 2)  # Leave two milliseconds of contact before the next consonant.
        left = next(hi for lo, hi in contacts if lo <= a <= hi)
        right = next(lo for lo, hi in contacts if lo <= b <= hi)
        # Never re-open a previously sampled seal. Never change the approach
        # to a consonant unless that approach overlaps this vowel's last frame.
        if not (left + 12 <= u < v < right <= v + 12 and v + 12 <= end):
            continue
        mid = round((u + v) / 2)
        # One small apex between the two frame starts avoids a flat hold.
        # The area of this five-key pulse at unit shoulder height is
        # (end - left + peak * (v - u)) / 2.
        peak = 1.2
        response = {}
        for channel in MOUTH:
            curve = tracks[channel]
            base = int(channel == "seal")
            span = [(round(t * 1000), abs(y - base)) for t, y in curve if left <= round(t * 1000) <= right]
            area = sum((q - p) * (x + y) / 2 for (p, x), (q, y) in zip(span, span[1:]))
            if not area:
                continue
            h = 2 * area / (end - left + peak * (v - u))
            if peak * h > max(y for _, y in span):
                break
            pulse = ((u, h), (mid, h * peak), (v, h), (end, 0))
            changed = [key for key in curve if round(key[0] * 1000) <= left]
            changed.extend([[t / 1000, round(abs(base - y), 4)] for t, y in pulse])
            changed.extend(key for key in curve if round(key[0] * 1000) > end)
            if len(changed) > LIMIT:
                break
            response[channel] = changed
        else:
            tracks.update(response)


def cues(
    speech,
    *,
    pcm=None,
    conversational=False,
    glance=None,
    independent_cheeks=False,
    jaw_inertia=False,
    lip_timing=None,
    short_vowels=False,
    attitude="presenting",
):
    """Return {channel: [[seconds, value], ...]} with linear interpolation."""
    if lip_timing is not None and not isinstance(lip_timing, LipTiming):
        raise ValueError("Expected LipTiming or None")
    phones = _phones(speech)
    vowels, accents = _prosody(phones, pcm, speech["sampleRate"])
    beats = _beats(speech, phones, keyword=attitude == "presenting")
    intention = _intention(speech, phones, vowels, beats, attitude)
    if glance:
        leave, _, _, lock = glance["timesMs"]
        if leave - 140 < beats[-2] < lock + 140:
            # Prefer another phrase boundary. Avoid hiding either saccade.
            earlier = [
                (a[2] + b[1]) / 2
                for a, b in zip(phones, phones[1:])
                if b[1] - a[2] >= 150 and b[1] < leave - 140
            ]
            blink = earlier[-1] if earlier else max(125, beats[0] / 2)
            beats = (*beats[:-2], blink, beats[-1])
        anchor = _pose(leave - 90, beats, accents, conversational=conversational, intention=intention)
        glance = (glance, anchor)
    contacts = _contacts(phones)
    pins = {t for span in contacts for t in span}
    names = (*MOUTH, "yaw", "pitch", "roll", "look", "up", "breath", "brow")
    samples = {name: {} for name in names}
    cheeks = {}
    for t in sorted(set(range(0, DURATION + 1, 5)) | pins):
        *pose, smile, rest = _pose(
            t, beats, accents, conversational=conversational, glance=glance, intention=intention
        )
        if independent_cheeks:
            # Keep the phrase gesture before bilabial closure and lip rounding
            # attenuate the corners. No timing pins from individual phones.
            cheeks[t] = min(1.0, max(0.0, smile))
        if intention:
            # Keep the cheek suspended while the jaw returns to rest. Let
            # the lips meet naturally without inventing a pressure cue.
            finish = _ease(beats[5] + 50, beats[5] + (624 if attitude == "warm" else 307), t)
            smile *= 1 - finish * (0.80 if attitude == "warm" else 0.98)
        mouth = _articulate(phones, contacts, t, smile, rest, vowels, lip_timing)
        for name, value in zip(names, (*mouth, *pose)):
            lo, hi = RANGES[name]
            samples[name][t] = min(hi, max(lo, value))
    if jaw_inertia:
        samples["open"] = _jaw_path(samples["open"], contacts)
    result = {}
    for name, values in samples.items():
        tolerance = 0.016 if name in MOUTH else 0.008
        if name in ("yaw", "pitch", "roll"):
            tolerance = 0.04
        result[name] = _fit(values, pins if name in MOUTH else set(), tolerance)
    result["blink"] = [[t / 1000, value] for t, value in _blink_keys(*beats[-2:])]
    if independent_cheeks:
        if intention:
            cheeks = _carry_cheeks(cheeks)
        result["cheek"] = _fit(cheeks, set(), 0.003)
    if short_vowels:
        _short_vowels(result, phones, contacts)
    return result


def sample(keys, seconds):
    """Evaluate an exported curve, holding its end values."""
    i = bisect_right(keys, seconds, key=lambda key: key[0])
    if i == 0 or i == len(keys):
        return keys[i - 1 if i else 0][1]
    a, u = keys[i - 1]
    b, v = keys[i]
    return u + (seconds - a) / (b - a) * (v - u)


def metrics(speech, tracks):
    """Check the exported curves and summarize cues at zero-based frame starts."""
    ranges = dict(RANGES, cheek=(0, 1)) if "cheek" in tracks else RANGES
    if tracks.keys() != ranges.keys():
        raise ValueError("Expected the 13 presenter channels with optional cheek motion")
    for channel, (low, high) in ranges.items():
        keys = tracks[channel]
        if not 2 <= len(keys) <= LIMIT or keys[0][0] != 0 or keys[-1][0] != 5:
            raise ValueError(f"{channel} needs 2–{LIMIT} keys from 0s through 5s")
        previous = -1
        for t, value in keys:
            if not (previous < t <= 5 and low <= value <= high):
                raise ValueError(f"{channel} contains invalid keys")
            previous = t
    # Linear segments attain extrema at their endpoints. Also test any
    # interior key, so a brief reopening between pictures cannot escape.
    closed = dict(open=0, wide=0, round=0, seal=1, smile=0)
    phones = _phones(speech)
    count = 0
    for phone, start, end, _ in phones:
        if phone not in BILABIAL:
            continue
        count += 1
        for name, expected in closed.items():
            keys = tracks[name]
            times = [start / 1000, end / 1000]
            times.extend(t for t, _ in keys if start < t * 1000 < end)
            if any(sample(keys, t) != expected for t in times):
                raise ValueError(f"Open {phone} contact at {start} ms on {name}")
    frames = [{name: sample(keys, i / FPS) for name, keys in tracks.items()} for i in range(FPS * 5)]
    contacts = [i for i, f in enumerate(frames) if all(f[k] == v for k, v in closed.items())]
    for a, b in _contacts(phones):
        if not any(a <= i * 1000 / FPS <= b for i in contacts):
            raise ValueError(f"No sampled lip closure near {a} ms")
    blinks = [i for i, f in enumerate(frames) if f["blink"] == 1]
    if len(blinks) != 2 or blinks[1] - blinks[0] < 4:
        raise ValueError("Expected two distinct fully closed blink frames")
    # This angular proxy assumes forward-facing eyes and ignores camera
    # placement, convergence and head roll. It checks the counter-rotation.
    off_axis = max(
        math.hypot(f["yaw"] + 8 * f["look"], -f["pitch"] + 6 * f["up"]) for f in frames if f["blink"] < 0.5
    )
    return dict(
        fps=FPS,
        frames=len(frames),
        keys={k: len(v) for k, v in tracks.items()},
        bilabialPhones=count,
        closedLipFrames=contacts,
        fullBlinkFrames=blinks,
        blinkFramesInSpeech=[i for i in blinks if any(a <= i * 1000 / FPS < b for _, a, b, _ in phones)],
        maxOpenEyeOffsetDegrees=round(off_axis, 3),
        finalPose={k: round(frames[-1][k], 4) for k in MOUTH},
    )
