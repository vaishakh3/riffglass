"""Place small, pitch-synchronous accents on an aligned stock Flite SLT take."""

import argparse
from hashlib import sha256
import io
import json
import math
from pathlib import Path
import re
import tempfile
import wave

import numpy as np

from cues import TARGET
from delivery import VOWELS, _select
from speech import LEAD, RATE, SAMPLES, _words, interval

MS = RATE // 1000


def _pitch(frame):
    """Normalized autocorrelation on the 16 kHz native grid, for SLT only."""
    y = frame[::3]
    y = y - y.mean()
    power = np.r_[0., np.cumsum(y * y)]
    lags = np.arange(54, 147)
    corr = np.correlate(y, y, "full")[len(y)-1 + lags]
    corr /= np.sqrt(np.maximum(1, power[-lags - 1] * (power[-1] - power[lags])))
    peaks = np.flatnonzero((corr[1:-1] > corr[:-2]) & (corr[1:-1] >= corr[2:])) + 1
    if not len(peaks):
        return None
    # Prefer the first strong peak over an almost-equally good double period.
    j = peaks[np.argmax(corr[peaks] - 0.0008 * lags[peaks])]
    if corr[j] < 0.82:
        return None
    a, b, c = corr[j-1:j+2]
    return 3 * (lags[j] + 0.5 * (a - c) / (a - 2*b + c))


def _marks(x):
    """Find one uninterrupted voiced core, then follow the pulse waveform."""
    edge = 12 * MS
    quiet = max(180, 0.09 * np.sqrt(np.mean(x*x)))
    runs = [[]]
    for t in range(edge, len(x) - edge + 1, 4 * MS):
        centre = x[t-2*MS:t+2*MS]
        p = _pitch(x[t-edge:t+edge]) if centre @ centre >= quiet**2 * len(centre) else None
        if p is None or (runs[-1] and abs(math.log(p / runs[-1][-1][1])) > 0.088):
            runs.append([])
        if p is not None:
            runs[-1].append((t, p))
    run = max(runs, key=len)
    if len(run) < 14:
        raise ValueError("Choose a longer, continuously voiced vowel")
    times, periods = np.array(run).T
    mid, span = run[len(run)//2]
    lo, hi = mid - round(span/2), mid + round(span/2)
    seed = lo + np.argmax(np.abs(x[lo:hi] - 0.96*x[lo-1:hi-1]))

    def follow(sign):
        at = seed
        while True:
            period = np.interp(at, times, periods)
            step = np.interp(at + sign*period/2, times, periods)
            target = at + sign * round(step)
            if target < times[0] or target > times[-1]:
                return
            radius, drift = round(0.5*period), round(0.11*period)
            ref = x[at-radius:at+radius]
            test = x[target-radius-drift:target+radius+drift]
            energy = np.r_[0., np.cumsum(test*test)]
            scale = (ref @ ref) * (energy[len(ref):] - energy[:-len(ref)])
            corr = np.correlate(test, ref, "valid") / np.sqrt(np.maximum(1, scale))
            best = np.argmax(corr)
            if corr[best] < 0.82 or best in (0, 2*drift):
                return
            at = target + best - drift
            if not times[0] <= at <= times[-1]:
                return
            yield at

    marks = np.array([*reversed(list(follow(-1))), seed, *follow(1)])
    if len(marks) < 11 or marks[-1] - marks[0] < 50*MS:
        raise ValueError("Need at least ten reliable pitch periods over 50 ms")
    # Decline edits on a sidelobe of a split or mostly unvoiced vowel.
    power = x*x
    centre = (power @ np.arange(len(power))) / power.sum()
    if not marks[0] < centre < marks[-1]:
        raise ValueError("No stable pulse track across the vowel nucleus")
    return marks


def _mapping(n, semitones, turn):
    """Desired phase as a function of original phase. Lock both ends to whole cycles."""
    delta = 2 ** (semitones / 12) - 1
    u = np.linspace(0, n, 128*n + 1)
    if turn:
        # An early counter-motion, then the requested change at 2/3.
        # The peak slope of sin(pi*x)^4 is 3*sqrt(3)*pi/4.
        shape = np.sin(np.pi * u / n)**4
        q = u - n * delta * shape / (3 * np.sqrt(3) * np.pi / 4)
        extra, peak = 0, 2*n/3
    else:
        # A one-sided accent adds or removes exactly one pulse. Choose the
        # attack and release so the smoothed pitch offset integrates to it.
        area = 1 / abs(delta)
        ramp = min(area, n - area)
        if ramp < 3:
            raise ValueError("Pitch target needs a longer vowel or a larger offset. Try --turn")
        start = max(0, n/2 - area)
        t = np.clip((np.minimum(u, n-u) - start) / ramp, 0, 1)
        weight = t*t*(3 - 2*t)
        integral = np.r_[0., np.cumsum(weight[:-1] + weight[1:])]
        extra, peak = (1 if delta > 0 else -1), n/2
        q = u + extra * integral / integral[-1]
    q[0], q[-1] = 0, n + extra
    return np.interp(np.arange(n + extra + 1), q, u), peak


def _grain(x, a, b, offset):
    """Four-point cubic interpolation for a constant fractional-sample delay."""
    i = math.floor(offset)
    t = offset - i
    p, q, r, s = (x[a+i+j:b+i+j] for j in (-1, 0, 1, 2))
    return q + 0.5*t*(r-p + t*(2*p - 5*q + 4*r - s + t*(3*(q-r) + s-p)))


def _ola(x, marks, source):
    """TD-PSOLA with complementary raised-cosine fades between pitch marks."""
    dest = np.interp(source, np.arange(len(marks)), marks)
    out = np.empty(marks[-1] - marks[0])

    def grain(i, a, b):
        pos = source[i]
        j = min(math.floor(pos), len(marks) - 2)
        left = _grain(x, a, b, marks[j] - dest[i])
        right = _grain(x, a, b, marks[j+1] - dest[i])
        return left + (pos - j) * (right-left)

    for j, (ta, tb) in enumerate(zip(dest, dest[1:])):
        a, b = math.ceil(ta), math.ceil(tb)
        left, right = grain(j, a, b), grain(j+1, a, b)
        # Leave the attack around each mark intact. Only mix the grains
        # over the middle 40% to limit cancellation of upper harmonics.
        t = (np.arange(a, b) - ta) / (tb - ta)
        w = 0.5 - 0.5*np.cos(np.pi * np.clip((t - 0.30) / 0.40, 0, 1))
        out[a-marks[0]:b-marks[0]] = left + w*(right-left)
    return out


def _balance(original, edited):
    """Match the vowel power and first moment used to drive the jaw and gestures."""
    u = np.linspace(-1, 1, len(edited))
    w = np.minimum(1, 6 * (1 - np.abs(u)))
    w = w*w*(3 - 2*w)
    power = edited*edited
    diff = original*original - power
    a, b, c = np.sum(w*power), w @ (power*u), w @ (power*u*u)
    d, e = diff.sum(), diff @ u
    det = a*c - b*b
    if det <= 0:
        raise ValueError("Degenerate vowel power")
    correction = w * ((d*c - e*b) + u*(a*e - b*d)) / det
    if np.max(np.abs(correction)) > 0.40:
        raise ValueError("Unstable energy change. Use a smaller pitch bend")
    result = np.rint(edited * np.sqrt(1 + correction))
    if np.max(np.abs(result)) > 31000:
        raise ValueError("Insufficient headroom for this pitch edit")
    return result.astype("<i2")


def _edit(vowel, semitones, turn):
    if len(vowel) > 800*MS:
        raise ValueError("Vowel exceeds 800 ms")
    x = vowel.astype(float)
    marks = _marks(x)
    if turn and abs(semitones) > 0.075 * (len(marks)-1):
        raise ValueError("Use a smaller turn on this short vowel")
    phase, peak = _mapping(len(marks)-1, semitones, turn)
    if np.diff(np.r_[0, np.flatnonzero(x[marks[0]:marks[-1]]), marks[-1]-marks[0]]).max() >= MS:
        raise ValueError("Unexpected gap in the voiced core")
    a, b = map(int, marks[[0,-1]])
    pcm = _balance(x[a:b], _ola(x, marks, phase))
    return a, b, pcm, dict(
        targetSample=round(np.interp(peak, np.arange(len(marks)), marks)),
        inputPeriods=len(marks)-1, outputPeriods=len(phase)-1,
    )


def _wav(pcm):
    audio = io.BytesIO()
    with wave.open(audio, "wb") as out:
        out.setparams((1, 2, RATE, SAMPLES, "NONE", "not compressed"))
        out.writeframes(pcm.tobytes())
    return audio.getvalue()


def _unique(items):
    result = dict(items)
    if len(result) != len(items):
        raise ValueError("Duplicate speech metadata key")
    return result


def _check_delivery(prior, words, phones, pcm):
    if (prior["method"] != "smoothstep-v1"
            or not re.fullmatch("[0-9a-f]{64}", prior["sourceSha256"])
            or not ({"pause", "emphasis"} & prior.keys())):
        raise ValueError("Invalid delivery provenance")
    if "pause" in prior:
        gap = prior["pause"]
        index, added = gap["afterWord"], gap["addedSamples"]
        if (type(index) is not int or not 0 <= index < len(words)-1
                or type(added) is not int or not MS <= added <= 400*MS or added % MS):
            raise ValueError("Invalid pause specification")
        a, b = words[index]["endSample"], words[index+1]["startSample"]
        mid = (a + b - added) // 2
        if (b-a != gap["finalGapSamples"] or b-a-added != gap["originalGapSamples"]
                or b-a-added < 24*MS or gap["fadeSamples"] != 6*MS
                or mid != gap["startSample"] or pcm[mid:mid+added].any()
                or dict(phone="pau", word=None, **interval(a, b)) not in phones):
            raise ValueError("Pause no longer matches the source audio or alignment")
    if "emphasis" in prior:
        e = prior["emphasis"]
        i, a, b = e["word"], e["startSample"], e["endSample"]
        if (any(type(v) is not int for v in (i, a, b)) or not 0 <= i < len(words)
                or not words[i]["startSample"] <= a < b <= words[i]["endSample"]
                or e["phone"] not in VOWELS or not 1 < e["peakGain"] < 1.68
                or not any(p["word"] == i and p["phone"] == e["phone"]
                           and a <= p["startSample"] < p["endSample"] <= b for p in phones)):
            raise ValueError("Emphasis no longer matches the alignment")


def _load(folder):
    """Accept only a fresh speech.py or delivery.py pair with complete sample alignment."""
    if not all((folder / file).is_file() for file in ("speech.wav", "speech.json")):
        raise ValueError("Expected speech.wav and speech.json")
    with (folder / "speech.wav").open("rb") as f:
        audio = f.read(45 + 2*SAMPLES)
    with (folder / "speech.json").open("rb") as f:
        raw = f.read(524289)
    if len(raw) > 524288 or len(audio) != 44 + 2*SAMPLES:
        raise ValueError("Expected a stock five-second SLT speech pair")
    data = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique)
    json.dumps(data, allow_nan=False)
    pcm = np.frombuffer(audio, "<i2", offset=44)
    if _wav(pcm) != audio or data["sha256"] != sha256(audio).hexdigest():
        raise ValueError("Need the original mono 48 kHz PCM16 WAV and matching SHA-256")
    proc = data["procedure"]
    if (data["voice"] != "slt" or data["samples"] != SAMPLES or data["sampleRate"] != RATE
            or proc["engine"] != "CMU Flite" or proc["library"] != "libflite_cmu_us_slt.so.1"
            or proc["nativeRate"] != 16000 or "phrasing" in proc
            or not re.fullmatch("[0-9a-f]{64}", proc["nativePcmSha256"])):
        raise ValueError("Use an unpitched stock SLT take")
    prior = proc.get("delivery", {})
    extra = prior.get("pause", {}).get("addedSamples", 0)
    tail = proc["tailSamples"]
    values = [tail, proc["nativeSamples"], proc["offsetSamples"], extra, proc["leadSamples"],
              proc["nativeRate"], data["samples"], data["sampleRate"]]
    if (any(type(i) is not int or i < 0 for i in values) or proc["leadSamples"] != LEAD
            or not proc["offsetSamples"] < LEAD or proc["nativeSamples"] == 0
            or proc["offsetSamples"] + 3*proc["nativeSamples"] + extra + tail != SAMPLES
            or tail < 650*MS or pcm[:LEAD].any() or pcm[-tail:].any()):
        raise ValueError("Invalid stock duration or silence padding")

    names = _words(data["line"])
    words, last = [], 0
    for p in data["phones"]:
        a, b, index, name = p["startSample"], p["endSample"], p["word"], p["phone"]
        if (type(a) is not int or type(b) is not int or a != last or not a < b <= SAMPLES
                or p["start"] != a/RATE or p["end"] != b/RATE):
            raise ValueError("Invalid phone intervals")
        last = b
        if name == "pau" and index is None:
            continue
        if (name == "pau" or name not in TARGET or type(index) is not int or not 0 <= index < len(names)
                or index not in (len(words)-1, len(words))):
            raise ValueError("Unexpected phone or word index")
        if index == len(words):
            words.append(dict(word=names[index], **interval(a, b)))
        elif words[index]["endSample"] != a:
            raise ValueError("Pause inside a word")
        words[index].update(interval(words[index]["startSample"], b))
    if (last != SAMPLES or words != data["words"] or len(words) != len(names)
            or words[0]["startSample"] != LEAD or words[-1]["endSample"] > SAMPLES-tail):
        raise ValueError("Transcript, words and phones disagree")
    if "delivery" in proc:
        _check_delivery(prior, words, data["phones"], pcm)
    return data, raw, pcm


def _targets(data, pitches, turns):
    words = [w["word"] for w in data["words"]]
    targets = {}
    for turn, settings in ((False, pitches), (True, turns)):
        for spec in settings:
            if not isinstance(spec, str):
                raise ValueError("Pitch targets must be strings")
            m = re.fullmatch(r"([^.=]{1,30})(?:\.([1-9][0-9]?))?=([+-]?[0-9](?:\.[0-9]{1,2})?)", spec)
            if not m:
                raise ValueError("Use WORD[.VOWEL]=SEMITONES, for example Mira.1=+1.4")
            index, amount = _select(words, m[1]), float(m[3])
            if not 0.1 <= abs(amount) <= (1.2 if turn else 2.2):
                raise ValueError("Use 0.1–1.2 semitones for turns or at most 2.2 for accents, up or down")
            candidates = [p for p in data["phones"] if p["word"] == index and p["phone"] in VOWELS]
            n = int(m[2] or "1") - 1
            if n >= len(candidates) or (not m[2] and len(candidates) != 1):
                raise ValueError("Choose a vowel by position in this word, counting from 1")
            if (index, n) in targets:
                raise ValueError("Choose each vowel once")
            targets[index, n] = candidates[n], amount, turn
    return sorted(targets.items())


def phrase(source, out, *, pitches=(), turns=()):
    """Write a matching pair in a fresh directory. Never synthesize or stretch a phone."""
    source, out = Path(source), Path(out)
    if out.exists() or out.is_symlink() or source.resolve() in out.resolve().parents:
        raise FileExistsError("Choose an unused sibling directory")
    try:
        data, raw, original = _load(source)
    except (KeyError, TypeError, IndexError, AttributeError, OverflowError, RecursionError) as exc:
        raise ValueError("Invalid stock speech metadata") from exc
    result, edits = original.copy(), []
    for (word, vowel), (p, st, turn) in _targets(data, pitches, turns):
        start, end = p["startSample"], p["endSample"]
        try:
            a, b, replacement, info = _edit(original[start:end], st, turn)
        except ValueError as exc:
            raise ValueError(f"Word {word+1}, vowel {vowel+1}: {exc}") from exc
        result[start+a:start+b] = replacement
        info["targetSample"] += start
        edits.append(dict(word=word, vowel=vowel, phone=p["phone"], shape="turn" if turn else "pitch",
                          semitones=st, startSample=start+a, endSample=start+b, **info))
    audio = _wav(result)
    if edits:
        data["procedure"]["phrasing"] = dict(
            method="td-psola-v1", sourceSha256=data["sha256"],
            alignmentSha256=sha256(raw).hexdigest(), targets=edits,
        )
        data["sha256"] = sha256(audio).hexdigest()
        raw = (json.dumps(data, allow_nan=False, indent=2) + "\n").encode()
    with tempfile.TemporaryDirectory(dir=out.parent) as temp:
        pair = Path(temp) / "pair"
        pair.mkdir(mode=0o700)
        (pair / "speech.wav").write_bytes(audio)
        (pair / "speech.json").write_bytes(raw)
        if out.exists() or out.is_symlink():
            raise FileExistsError("Choose an unused destination")
        pair.rename(out)
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("source", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--pitch", action="append", default=[], metavar="WORD[.N]=ST",
                        help="one raised or lowered vowel nucleus, up to 2.2 semitones")
    parser.add_argument("--turn", action="append", default=[], metavar="WORD[.N]=ST",
                        help="pitch turn with a late signed target, up to 1.2 semitones")
    args = parser.parse_args()
    try:
        phrase(args.source, args.out, pitches=args.pitch, turns=args.turn)
    except (OSError, ValueError, wave.Error) as error:
        parser.error(str(error))
