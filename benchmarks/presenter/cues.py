"""Turn five seconds of aligned Flite phones into editable linear animation curves."""

from bisect import bisect_right
import heapq
import math

FPS = 24
DURATION = 5000  # ms internally, seconds in the published curves
LIMIT = 128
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


def _articulate(phones, contacts, t, smile, rest):
    # Anticipate the next phone and carry a little of the one before.
    # A short vowel is reduced by its neighbors. Longer diphthongs glide
    # between two targets without another onset of the jaw.
    sums, total = [0.0] * 4, 0.0
    previous = -100
    for name, a, b, _ in phones:
        pause, previous = a - previous, b
        if not a - 92 < t < b + 26:
            continue
        span = b - a
        lead = 58 if name in ("w", "ow", "uw", "r") else 48
        if pause > 120:
            lead = 92
        weight = _ease(a - lead, a + min(17, 0.25 * span), t)
        weight *= 1 - _ease(b - min(28, 0.32 * span), b + 26, t)
        start, end = TARGET[name], TARGET[GLIDE.get(name, name)]
        mix = _ease(0.22, 0.85, (t + 7 - a) / span)
        for i in range(4):
            sums[i] += weight * (start[i] + mix * (end[i] - start[i]))
        total += weight
    idle = (0.009 + 0.138 * rest, 0.026 + 0.10 * rest, 0, 0)
    jaw, wide, purse, seal = [(s + v * max(0, 1 - total)) / max(1, total) for s, v in zip(sums, idle)]
    # Override the overlap on both sides of a true lip closure.
    contact = max((_ease(a - 55, a, t) * (1 - _ease(b, b + 48, t)) for a, b in contacts), default=0)
    free = 1 - contact
    return (
        jaw * free,
        wide * free,
        purse * free,
        contact + seal * free,
        smile * free * (1 - 0.87 * purse) * (1 - 0.40 * seal),
    )


def _beats(speech, phones):
    start, end = phones[0][1], phones[-1][2]
    span = end - start
    vowels = [((a + b) / 2, word) for name, a, b, word in phones if name[0] in "aeiou"]
    first = min(start + 0.25 * span, vowels[0][0]) if vowels else start + 0.1 * span
    last = max(end - 0.22 * span, vowels[-1][0]) if vowels else end - 0.1 * span
    words = speech.get("words", [])
    emphasis = [
        t for t, i in vowels if i is not None and i < len(words) and words[i]["word"].lower() == "smile"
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


def _pose(t, beats):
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
    # Keep the torso and face on different axes while meeting the lens.
    yaw = min(5.99, yaw + 3.2)
    pitch = min(3.99, pitch + 1.35)
    roll = min(1.97, roll + 0.86)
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


def cues(speech):
    """Return {channel: [[seconds, value], ...]} with linear interpolation."""
    phones = _phones(speech)
    beats = _beats(speech, phones)
    contacts = _contacts(phones)
    pins = {t for span in contacts for t in span}
    names = (*MOUTH, "yaw", "pitch", "roll", "look", "up", "breath", "brow")
    samples = {name: {} for name in names}
    for t in sorted(set(range(0, DURATION + 1, 5)) | pins):
        *pose, smile, rest = _pose(t, beats)
        mouth = _articulate(phones, contacts, t, smile, rest)
        for name, value in zip(names, (*mouth, *pose)):
            lo, hi = RANGES[name]
            samples[name][t] = min(hi, max(lo, value))
    result = {}
    for name, values in samples.items():
        tolerance = 0.016 if name in MOUTH else 0.008
        if name in ("yaw", "pitch", "roll"):
            tolerance = 0.04
        result[name] = _fit(values, pins if name in MOUTH else set(), tolerance)
    result["blink"] = [[t / 1000, value] for t, value in _blink_keys(*beats[-2:])]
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
    if tracks.keys() != RANGES.keys():
        raise ValueError("Expected the 13 presenter channels")
    for channel, (low, high) in RANGES.items():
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
