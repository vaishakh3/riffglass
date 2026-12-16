"""Prepare an authorized local recording and human alignment for build.py --speech."""

import argparse
import hashlib
import io
import json
import math
from pathlib import Path
import re
import struct
import tempfile
import warnings
import wave

import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly

from cues import FPS, TARGET, cues, metrics
from speech import LEAD, RATE, SAMPLES, _words, interval

PAUSES = {"", "pau", "sp", "sil"}
UNSET = object()


def _read(path, limit):
    if not path.is_file() or path.stat().st_size > limit:
        raise ValueError(f"Expected a regular file no larger than {limit} bytes: {path}")
    return path.read_bytes()


def _audio(raw):
    """Decode little-endian WAV to mono. scipy left-justifies packed PCM24."""
    if raw[:4] != b"RIFF" or raw[8:12] != b"WAVE" or int.from_bytes(raw[4:8], "little") + 8 != len(raw):
        raise ValueError("Expected a complete RIFF WAV file")
    # Reject incomplete chunks and concatenated takes. Some decoders will
    # otherwise accept a truncated payload or quietly use just the last one.
    pos = 12
    payload = None
    sample_size = None
    while pos < len(raw):
        if len(raw) - pos < 8:
            raise ValueError("Truncated WAV chunk header")
        kind, size = struct.unpack_from("<4sI", raw, pos)
        if size > len(raw) - pos - 8:
            raise ValueError("Truncated WAV chunk")
        if kind == b"fmt ":
            if size < 16 or sample_size is not None:
                raise ValueError("Use exactly one valid WAV format chunk")
            channels, rate, byte_rate, align, bits = struct.unpack_from("<HIIHH", raw, pos + 10)
            if (
                not 8000 <= rate <= 192000
                or channels not in (1, 2)
                or bits not in (8, 16, 24, 32, 64)
                or align * 8 != channels * bits
                or rate * align != byte_rate
            ):
                raise ValueError("Invalid WAV format, rate, sample width or channel count")
            sample_size = align
        if kind == b"data":
            if sample_size is None or size % sample_size:
                raise ValueError("Missing format or partial WAV frame")
            if payload is not None:
                raise ValueError("Use one WAV data chunk")
            payload = size
        pos += 8 + size + (size & 1)
    if not payload:
        raise ValueError("Empty WAV data")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", wavfile.WavFileWarning)
            warnings.filterwarnings("ignore", "Chunk .*not understood", wavfile.WavFileWarning)
            rate, data = wavfile.read(io.BytesIO(raw))
    except (
        wavfile.WavFileWarning,
        struct.error,
        EOFError,
        ZeroDivisionError,
        UnboundLocalError,
        IndexError,
        ValueError,
    ) as error:
        raise ValueError(f"Invalid or unsupported WAV: {error}") from error
    channels = 1 if data.ndim == 1 else data.shape[1]
    if not data.size or len(data) * sample_size != payload:
        raise ValueError("Partial audio samples")
    if channels not in (1, 2) or not 8000 <= rate <= 192000:
        raise ValueError("Use mono or stereo PCM or float WAV at 8–192 kHz")
    if not 0 < len(data) <= 5 * rate:
        raise ValueError("Use a nonempty WAV of at most five seconds, including pauses")
    if not np.isfinite(data).all():
        raise ValueError("Non-finite audio samples")
    mono = data.astype(np.float64)
    if data.dtype.kind == "u":
        mono -= 128.0
    if data.dtype.kind in "iu":
        mono /= 2 ** (data.dtype.itemsize * 8 - 1)
    if channels == 2:
        mono = mono.mean(axis=1)
    if rate != RATE:
        common = math.gcd(RATE, rate)
        mono = resample_poly(mono, RATE // common, rate // common)
    peak = float(np.max(np.abs(mono)))
    if not math.isfinite(peak) or peak == 0:
        raise ValueError("Silent or invalid audio after downmix")
    # Avoid saturation even if interpolation overshoots full scale.
    gain = min(1.0, (32767.0 / 32768.0) / peak)
    pcm = np.rint(mono * gain * 32768.0).astype("<i2")
    return pcm, dict(nativeRate=rate, nativeSamples=len(data), nativeChannels=channels, gain=gain)


def _seconds(value, rate, length):
    if type(value) not in (int, float) or not 0 <= value <= 5:
        raise ValueError("Times must be finite seconds between zero and five")
    index = round(value * rate)
    if index > length:
        raise ValueError("Alignment extends past the source recording")
    return index


def _grid(text, rate, length):
    """Read the long text format with two named, contiguous interval tiers."""
    lines = iter(s.strip() for s in text.splitlines() if s.strip())

    def expect(label):
        if next(lines, None) != label:
            raise ValueError(f"Expected {label!r} in long Praat TextGrid")

    def read(key):
        parts = next(lines, "").split("=", 1)
        if len(parts) != 2 or parts[0].strip() != key:
            raise ValueError(f"Expected {key!r} in long Praat TextGrid")
        return parts[1].strip()

    def string(key):
        value = read(key)
        if not re.fullmatch(r'"(?:[^"]|"")*"', value):
            raise ValueError(f"Invalid quoted TextGrid {key}")
        return value[1:-1].replace('""', '"')

    def extent():
        return tuple(_seconds(float(read(k)), rate, length) for k in ("xmin", "xmax"))

    if string("File type") != "ooTextFile" or string("Object class") != "TextGrid":
        raise ValueError("Export the long text format from Praat")
    if extent() != (0, length):
        raise ValueError("TextGrid must span the source WAV")
    expect("tiers? <exists>")
    if int(read("size")) != 2:
        raise ValueError("Use exactly two IntervalTiers named words and phones")
    expect("item []:")
    result = {}
    for i in (1, 2):
        expect(f"item [{i}]:")
        if string("class") != "IntervalTier":
            raise ValueError("Use IntervalTiers in the TextGrid")
        key = string("name").lower()
        if key not in ("words", "phones") or key in result or extent() != (0, length):
            raise ValueError("Use words and phones tiers spanning the full WAV")
        result[key] = []
        previous = 0
        for j in range(1, int(read("intervals: size")) + 1):
            expect(f"intervals [{j}]:")
            a, b = extent()
            if a != previous or a >= b:
                raise ValueError(f"Noncontiguous {key} tier at interval {j}")
            previous = b
            result[key].append([a / rate, b / rate, string("text")])
        if previous != length:
            raise ValueError(f"Incomplete {key} tier")
    if next(lines, None) is not None:
        raise ValueError("Unexpected trailing TextGrid data")
    return result


def _unique(items):
    obj = dict(items)
    if len(obj) != len(items):
        raise ValueError("Duplicate alignment key")
    return obj


def _tier(rows, key, rate, length):
    if not isinstance(rows, list) or not 1 <= len(rows) <= 1000:
        raise ValueError(f"Expected a short nonempty {key} timeline")
    previous = 0
    for i, row in enumerate(rows):
        word = UNSET
        if isinstance(row, list) and len(row) == 3:
            start, end, label = row
        elif isinstance(row, dict):
            start, end, label = row.get("start"), row.get("end"), row.get(key)
            if key == "phone":
                word = row.get("word", UNSET)
        else:
            raise ValueError(f"Expected [start, end, label] in {key} timeline")
        a, b = (_seconds(x, rate, length) for x in (start, end))
        if isinstance(row, dict):
            for name, expected in (("startSample", a), ("endSample", b)):
                if name in row and (type(row[name]) is not int or row[name] != expected):
                    raise ValueError(f"Conflicting {key} seconds and sample indices")
        if not previous <= a < b or not isinstance(label, str):
            raise ValueError(f"Invalid or overlapping {key} interval {i}")
        previous = b
        a, b = round(a * RATE / rate), round(b * RATE / rate)
        if a == b:
            raise ValueError(f"{key} interval {i} is shorter than one output sample")
        yield a, b, label.strip(), word


def _align(obj, line, rate, length, digest):
    if not isinstance(obj, dict):
        raise ValueError("Expected an alignment object")
    for key, expected in (("sampleRate", rate), ("samples", length), ("sha256", digest)):
        if key in obj and (type(obj[key]) is not type(expected) or obj[key] != expected):
            raise ValueError(f"{key} differs from the source WAV")
    words = [(a, b, word) for a, b, word, _ in _tier(obj.get("words"), "word", rate, length) if word]
    if line is None:
        line = obj.get("line", " ".join(w[2] for w in words))
    elif "line" in obj and line != obj["line"]:
        raise ValueError("Conflicting transcript and --line")

    def normalize(word):
        return word.lower().replace("’", "'")

    names = _words(line)
    if [normalize(w) for w in names] != [normalize(w[2]) for w in words]:
        raise ValueError("Transcript and aligned words disagree")
    phones = []
    for a, b, label, ref in _tier(obj.get("phones"), "phone", rate, length):
        label = label.lower()
        if label in PAUSES:
            if ref is not UNSET and ref is not None:
                raise ValueError("A pause cannot reference a word")
            continue
        name = re.sub(r"[012]$", "", label)
        if name not in TARGET or (name != label and name[0] not in "aeiou"):
            raise ValueError(f"Unsupported ARPAbet phone {label!r}")
        index = next((i for i, (x, y, _) in enumerate(words) if x <= a < b <= y), None)
        if index is None or (ref is not UNSET and (type(ref) is not int or ref != index)):
            raise ValueError(f"Check word boundaries and index for {label!r} at {a / RATE:.5f}s")
        phones.append((a, b, name, index))
    for i, (a, b, word) in enumerate(words):
        matches = [p for p in phones if p[3] == i]
        if not matches or matches[0][0] != a or matches[-1][1] != b:
            raise ValueError(f"Align the first and last phones to the edges of word {i + 1} ({word})")
    return line, [(a, b, names[i]) for i, (a, b, _) in enumerate(words)], phones


def prepare(wav, alignment, out, *, line=None, offset=None):
    """Write a fresh five-second speech pair after validating the entire take."""
    wav, alignment, out = map(Path, (wav, alignment, out))
    if out.exists() or out.is_symlink():
        raise FileExistsError(f"Use a new destination: {out}")
    original = _read(wav, 16 * 1024**2)
    samples, meta = _audio(original)
    rate, length = meta["nativeRate"], meta["nativeSamples"]
    source_hash = hashlib.sha256(original).hexdigest()
    raw = _read(alignment, 1024**2)
    text = raw.decode("utf-16" if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig")
    if alignment.suffix.lower() == ".textgrid":
        obj = _grid(text, rate, length)
    else:
        obj = json.loads(text, object_pairs_hook=_unique)
    line, words, phones = _align(obj, line, rate, length, source_hash)
    free = SAMPLES - len(samples)
    delay = min(free, max(0, LEAD - phones[0][0])) if offset is None else _seconds(offset, RATE, SAMPLES)
    if delay > free:
        raise ValueError("The recording plus offset exceeds five seconds. Shorten the take or offset.")
    pcm = np.zeros(SAMPLES, dtype="<i2")
    pcm[delay : delay + len(samples)] = samples
    active = np.flatnonzero(np.abs(pcm) > 32)
    if len(active) < 2 or abs(int(active[0]) - delay - phones[0][0]) > RATE / FPS:
        raise ValueError("First audible sample and first phone must agree within one picture")
    for a, b, name in words:
        if not np.any(samples[a:b]):
            raise ValueError(f"Word {name!r} is aligned to digital silence")
    wdata = [dict(word=name, **interval(a + delay, b + delay)) for a, b, name in words]
    pdata = []
    last = 0
    for a, b, name, index in phones:
        if a + delay > last:
            pdata.append(dict(phone="pau", word=None, **interval(last, a + delay)))
        last = b + delay
        pdata.append(dict(phone=name, word=index, **interval(a + delay, last)))
    if last < SAMPLES:
        pdata.append(dict(phone="pau", word=None, **interval(last, SAMPLES)))

    stream = io.BytesIO()
    with wave.open(stream, "wb") as target:
        target.setparams((1, 2, RATE, SAMPLES, "NONE", "not compressed"))
        target.writeframes(pcm.tobytes())
    audio = stream.getvalue()
    data = dict(
        line=line,
        voice="supplied",
        sampleRate=RATE,
        samples=SAMPLES,
        sha256=hashlib.sha256(audio).hexdigest(),
        words=wdata,
        phones=pdata,
        procedure=dict(
            engine="local recording",
            **meta,
            sourceSha256=source_hash,
            alignmentSha256=hashlib.sha256(raw).hexdigest(),
            offsetSamples=delay,
            leadSamples=words[0][0] + delay,
            tailSamples=SAMPLES - last,
            resampling="channel mean, polyphase FIR if needed, peak attenuation only",
        ),
    )
    metrics(data, cues(data))
    with tempfile.TemporaryDirectory(dir=out.parent) as temp:
        path = Path(temp) / "pair"
        path.mkdir(mode=0o700)
        (path / "speech.wav").write_bytes(audio)
        (path / "speech.json").write_text(json.dumps(data, indent=2, allow_nan=False) + "\n", "utf-8")
        if out.exists() or out.is_symlink():
            raise FileExistsError(f"Use a new destination: {out}")
        path.rename(out)
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("wav", type=Path, help="authorized mono or stereo recording")
    parser.add_argument("alignment", type=Path, help="word and phone JSON or long .TextGrid")
    parser.add_argument("out", type=Path, help="new directory for speech.wav and speech.json")
    parser.add_argument("--line", help="transcript including optional punctuation")
    parser.add_argument("--offset", type=float, help="seconds of silence before the complete WAV")
    args = parser.parse_args()
    try:
        result = prepare(args.wav, args.alignment, args.out, line=args.line, offset=args.offset)
    except (ValueError, OSError, OverflowError, RecursionError) as error:
        parser.error(str(error))
    print(f"{args.out}  {result['sha256']}")
