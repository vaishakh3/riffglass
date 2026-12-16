"""Synthesize a timed SLT take, then direct emphasis and punctuation pauses."""

import argparse
from array import array
from hashlib import sha256
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path
import wave

import speech
from speech import LINE, RATE, SAMPLES, interval

MS = RATE // 1000
VOWELS = set("aa ae ah ao aw ax ay eh er ey ih iy ow oy uh uw".split())
SONORANTS = set("l m n ng r w y".split())


def _select(words, token):
    """Accept a unique spelling or a one-based position. Return a zero-based index."""
    if isinstance(token, str) and 0 < len(token) <= 30:
        if re.fullmatch("[1-9][0-9]?", token) and int(token) <= len(words):
            return int(token) - 1

        def key(s):
            return s.lower().replace("’", "'")

        hits = [i for i, word in enumerate(words) if key(word) == key(token)]
        if len(hits) == 1:
            return hits[0]
    raise ValueError("Choose a unique word or its position counting from 1")


def _plan(line, emphasis, pause_after):
    words = speech._words(line)
    accent = None if emphasis is None else _select(words, emphasis)
    if pause_after is None:
        return accent, None
    spec = (
        re.fullmatch(r"([^=]{1,30})=([1-9][0-9]{0,2})", pause_after)
        if isinstance(pause_after, str)
        else None
    )
    if not spec or int(spec[2]) > 400:
        raise ValueError("Use WORD=MS to add 1–400 whole milliseconds")
    i = _select(words, spec[1])
    pos = list(re.finditer(speech._WORD, line))[i].end()
    if i + 1 == len(words) or line[pos] not in ",.!?":
        raise ValueError("Choose punctuation between two words for the pause")
    return accent, (i, int(spec[2]) * MS)


def _ease(x):
    return x * x * (3 - 2 * x)


def _emphasize(sound, data, index):
    """One strong vowel, with a gentle shoulder on a neighboring glide or nasal."""
    phones = [p for p in data["phones"] if p["word"] == index]
    vowels = [j for j, p in enumerate(phones) if p["phone"] in VOWELS]
    if not vowels:
        raise ValueError("Choose a word with a vowel")

    def power(j):
        p = phones[j]
        return sum(x * x for x in sound[p["startSample"] : p["endSample"]])

    j = max(vowels, key=power)
    a, b = phones[j]["startSample"], phones[j]["endSample"]
    if b - a < 16 * MS or power(j) == 0:
        raise ValueError("Choose a longer, audible vowel")
    start, end = a, b
    if j and phones[j - 1]["phone"] in SONORANTS:
        start = max(a - 35 * MS, phones[j - 1]["startSample"])
    if j + 1 < len(phones) and phones[j + 1]["phone"] in SONORANTS:
        end = min(b + 35 * MS, phones[j + 1]["endSample"])
    ramp = min(8 * MS, (b - a) // 4)
    # Reserve at least 0.75 dB of headroom within the edit. Never hard-clip.
    gain = min(10 ** (4.5 / 20), 30000 / max(map(abs, sound[start:end])))
    if gain < 10 ** (1 / 20):
        raise ValueError("Insufficient headroom for emphasis")
    for t in range(start, end):
        x = min(1, (t - start) / (a - start + ramp), (end - 1 - t) / (end - b + ramp))
        sound[t] = round(sound[t] * (1 + (gain - 1) * _ease(x)))
    return dict(
        word=index,
        phone=phones[j]["phone"],
        startSample=start,
        endSample=end,
        attackSamples=a - start + ramp,
        releaseSamples=end - b + ramp,
        peakGain=gain,
    )


def _pause(sound, data, index, extra):
    """Insert zeros only in a quiet internal SLT pause. Preserve every speech sample."""
    a = data["words"][index]["endSample"]
    b = data["words"][index + 1]["startSample"]
    proc = data["procedure"]
    if proc["tailSamples"] - extra < 650 * MS or any(sound[-extra:]):
        raise ValueError("Shorten the pause or line to keep 650 ms of tail")
    gap = dict(phone="pau", word=None, **interval(a, b))
    if b - a < 24 * MS or gap not in data["phones"]:
        raise ValueError("SLT did not leave a usable pause at this punctuation")
    at, fade = (a + b) // 2, 6 * MS
    if max(map(abs, sound[at - fade : at + fade])) > 480:
        raise ValueError("SLT pause is not quiet enough for a clean insert")
    for i in range(fade):
        weight = _ease(i / (fade - 1))
        for t in (at - 1 - i, at + i):
            sound[t] = round(sound[t] * weight)
    sound[at:at] = array("h", [0]) * extra
    del sound[SAMPLES:]
    for p in data["phones"] + data["words"]:
        left, right = p["startSample"], p["endSample"]
        if left >= at:
            left += extra
        if at < right < SAMPLES:
            right += extra
        p.update(interval(left, right))
    proc["tailSamples"] -= extra
    return dict(
        afterWord=index,
        startSample=at,
        addedSamples=extra,
        fadeSamples=fade,
        originalGapSamples=b - a,
        finalGapSamples=b - a + extra,
    )


def generate(out, line=LINE, *, emphasis=None, pause_after=None, duration_percent=100):
    """Publish one fresh speech.wav + speech.json pair, leaving stock takes intact."""
    out = Path(out)
    if out.exists() or out.is_symlink():
        raise FileExistsError(f"Choose an unused destination: {out}")
    accent, gap = _plan(line, emphasis, pause_after)
    with tempfile.TemporaryDirectory(dir=out.parent) as work:
        base = Path(work) / "stock"
        # Flite advances its noise generator across utterances in one process.
        # A fresh process gives the same baseline as invoking speech.py directly.
        cmd = [sys.executable, speech.__file__, str(base), "--line", line]
        if speech.check_duration(duration_percent) != 100:
            cmd.extend(["--duration-percent", str(duration_percent)])
        result = subprocess.run(cmd, capture_output=True, text=True)
        if result.returncode:
            raise ValueError(result.stderr.strip() or "SLT synthesis failed")
        path, meta = base / "speech.wav", base / "speech.json"
        data = json.loads(meta.read_text("utf-8"))
        if gap is not None or accent is not None:
            with wave.open(str(path), "rb") as src:
                params = src.getparams()
                sound = array("h", src.readframes(SAMPLES))
            if params[:4] != (1, 2, RATE, SAMPLES) or len(sound) != SAMPLES:
                raise ValueError("Expected a complete stock PCM16 take")
            if sys.byteorder != "little":
                sound.byteswap()
            edits = dict(method="smoothstep-v1", sourceSha256=data["sha256"])
            if gap is not None:
                edits["pause"] = _pause(sound, data, *gap)
            if accent is not None:
                edits["emphasis"] = _emphasize(sound, data, accent)
            if sys.byteorder != "little":
                sound.byteswap()
            with wave.open(str(path), "wb") as dst:
                dst.setparams(params)
                dst.writeframes(sound.tobytes())
            data["procedure"]["delivery"] = edits
            data["sha256"] = sha256(path.read_bytes()).hexdigest()
            meta.write_text(json.dumps(data, indent=2, allow_nan=False) + "\n", "utf-8")
        if out.exists() or out.is_symlink():
            raise FileExistsError(f"Choose an unused destination: {out}")
        base.rename(out)
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("out", type=Path)
    parser.add_argument("--line", action="append", help="one short English take")
    parser.add_argument(
        "--emphasis", action="append", metavar="WORD", help="unique word or position starting at 1"
    )
    parser.add_argument(
        "--pause-after",
        action="append",
        metavar="WORD=MS",
        help="add 1–400 ms at existing punctuation after a word or position",
    )
    parser.add_argument("--duration-percent", type=int, action="append", help="SLT state duration, 85–145")
    args = vars(parser.parse_args())
    options = {}
    for name in ("line", "emphasis", "pause_after", "duration_percent"):
        values = args[name]
        if values is not None:
            if len(values) != 1:
                parser.error("Supply each control at most once")
            options[name] = values[0]
    try:
        generate(args["out"], **options)
    except (OSError, ValueError, OverflowError, wave.Error) as error:
        parser.error(str(error))
