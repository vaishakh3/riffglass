"""Generate a five-second Flite reading and its phone and word intervals offline."""

import argparse
import ctypes as c
import hashlib
import json
import math
import operator
import os
import re
import sys
import tempfile
import wave
from array import array
from io import BytesIO
from pathlib import Path

LINE = "Hi, I'm Mira. Even this smile was made with code."
# Flite normalizes the contraction to 'im'. The default lexicon uses /ih/
# there and in 'mira'. Keep the words intact and specify the two pronunciations.
ADDENDA = "mira : m iy1 r ax0\nim : ay1 m\n"
RATE, SAMPLES, LEAD = 48000, 240000, 19200
NATIVE = 16000
# Only these installed 16 kHz English voices use this synthesis and timing path.
_VOICES = {
    "slt": ("libflite_cmu_us_slt.so.1", "cmu_us_slt"),
    "rms": ("libflite_cmu_us_rms.so.1", "cmu_us_rms"),
}


def _stock(voice):
    if type(voice) is not str or voice not in _VOICES:
        raise ValueError("Choose a stock Flite voice from slt or rms")
    return _VOICES[voice]


# Token text must be comparable to the source after normalizing curly quotes.
# Bound both the number of utterance tokens and the native text length.
_WORD = r"[A-Za-z]+(?:['’][A-Za-z]+)*"
_PHRASE = re.compile(_WORD + r"(?:[,.!?]? +" + _WORD + r")*[.!?]?")


def _words(line):
    if not isinstance(line, str) or not 1 <= len(line) <= 120 or not _PHRASE.fullmatch(line):
        raise ValueError("Use a short English line with letters, spaces, internal apostrophes and simple punctuation")
    words = re.findall(_WORD, line)
    if len(words) > 24 or any(len(word) > 30 for word in words):
        raise ValueError("Use at most 24 words, each at most 30 characters")
    return words


def bind(lib, name, result, *arguments):
    fn = getattr(lib, name)
    fn.restype, fn.argtypes = result, arguments
    return fn


def check_duration(percent):
    if type(percent) is not int or not 85 <= percent <= 145:
        raise ValueError("Use a whole durationPercent from 85 to 145")
    return percent


def _timed_synthesis(flite, voice, text, percent):
    """Ask Flite to predict new state durations and segment boundaries."""
    ptr, string = c.c_void_p, c.c_char_p
    if check_duration(percent) == 100:
        return bind(flite, "flite_synth_text", ptr, string, ptr)(text, voice)

    # Public cst_utterance layout in Flite 2.2, include/cst_utterance.h.
    # Use only the first field. Leave the shared voice features alone.
    class Utterance(c.Structure):
        _fields_ = [("features", ptr)]

    allocate = bind(flite, "new_utterance", c.POINTER(Utterance))
    release = bind(flite, "delete_utterance", None, ptr)
    set_text = bind(flite, "utt_set_input_text", None, ptr, string)
    set_feature = bind(flite, "flite_feat_set_float", None, ptr, string, c.c_float)
    try:
        synth = bind(flite, "flite_do_synth", ptr, ptr, ptr, ptr)
        method = c.cast(flite.utt_synth, ptr)
    except AttributeError as error:
        raise RuntimeError("Non-default duration requires the Flite 2.2 synthesis API") from error
    utterance = allocate()
    if not utterance:
        raise RuntimeError("Cannot allocate a Flite utterance")
    try:
        set_text(utterance, text)
        set_feature(utterance.contents.features, b"duration_stretch", percent / 100)
    except BaseException:
        release(utterance)
        raise
    # flite_do_synth consumes the input even on failure.
    return synth(utterance, voice, method)


def synthesize(work, line=LINE, *, duration_percent=100, voice="slt"):
    """Read audio and Segment end times from the very same Flite utterance."""
    library, symbol = _stock(voice)
    text = line.replace("’", "'")
    names = _words(text)
    ptr, string = c.c_void_p, c.c_char_p
    flite = c.CDLL("libflite.so.1")
    try:
        module = c.CDLL(library)
        register = bind(module, "register_" + symbol, ptr, string)
        unregister = bind(module, "unregister_" + symbol, None, ptr)
    except (OSError, AttributeError) as error:
        raise RuntimeError(f"Cannot load the CMU US {voice.upper()} voice from {library}") from error
    bind(flite, "flite_init", None)()
    handle = register(b"")
    if not handle:
        raise RuntimeError(f"CMU US {voice.upper()} is unavailable")
    utterance = None
    try:
        lex = work / "pronunciation.txt"
        lex.write_bytes(ADDENDA.encode("ascii"))
        bind(flite, "flite_voice_add_lex_addenda", None, ptr, string)(handle, os.fsencode(lex))
        utterance = _timed_synthesis(flite, handle, text.encode("ascii"), duration_percent)
        if not utterance:
            raise RuntimeError("Flite could not synthesize the line")
        relation = bind(flite, "utt_relation", ptr, ptr, string)
        first_item = bind(flite, "relation_head", ptr, ptr)
        following = bind(flite, "item_next", ptr, ptr)
        feature = bind(flite, "ffeature_string", string, ptr, string)
        end = bind(flite, "item_feat_float", c.c_float, ptr, string)
        parent = bind(flite, "item_parent", ptr, ptr)
        as_item = bind(flite, "item_as", ptr, ptr, string)

        def first(name):
            table = relation(utterance, name)
            if not table:
                raise RuntimeError(f"Missing Flite {name.decode()} relation")
            return first_item(table)

        # Flite may split one written contraction into several spoken words.
        # Map each segment back to its source token by identity while the
        # utterance is alive. Adjacent identical words retain separate indices.
        token = first(b"Token")
        indices = {}
        for i, source in enumerate(names):
            if not token or feature(token, b"name").decode("ascii") != source:
                raise RuntimeError("Flite changed the written token sequence")
            indices[token] = i
            token = following(token)
        if token:
            raise RuntimeError("Unexpected additional Flite tokens")
        segments = []
        item = first(b"Segment")
        while item:
            phone = feature(item, b"name").decode("ascii")
            index = None
            if phone != "pau":
                node = as_item(item, b"SylStructure")
                syllable = parent(node) if node else None
                word = parent(syllable) if syllable else None
                child = as_item(word, b"Token") if word else None
                index = indices.get(parent(child)) if child else None
                if index is None:
                    raise RuntimeError(f"No source token for Flite phone {phone}")
            segments.append((phone, index, end(item, b"end")))
            item = following(item)
        audio = bind(flite, "utt_wave", ptr, ptr)(utterance)
        path = work / "native.wav"
        save = bind(flite, "cst_wave_save_riff", c.c_int, ptr, string)
        if not audio or save(audio, os.fsencode(path)) != 0:
            raise RuntimeError("Flite could not write the native utterance")
        with wave.open(str(path), "rb") as src:
            if (src.getnchannels(), src.getsampwidth(), src.getframerate()) != (1, 2, NATIVE):
                raise RuntimeError(f"Expected 16 kHz mono PCM16 from {voice.upper()}")
            return segments, src.readframes(src.getnframes())
    finally:
        if utterance:
            bind(flite, "delete_utterance", None, ptr)(utterance)
        unregister(handle)


def interval(first, last):
    return dict(startSample=first, endSample=last, start=first / RATE, end=last / RATE)


def timeline(segments, frames, line=LINE):
    # Anchor the first non-pause phone and keep the other native sample positions.
    # Flite quantizes the wave to 5 ms. Absorb that residual in the final pause.
    if (not segments or segments[0][0] != "pau" or segments[-1][0] != "pau"
            or abs(segments[-1][2] * NATIVE - frames) > 80):
        raise RuntimeError("Unexpected Flite boundaries")
    offset = LEAD - round(segments[0][2] * RATE)
    if offset < 0 or offset + 3 * frames > SAMPLES - 31200:
        raise ValueError("Shorten the line to leave 400 ms of lead and 650 ms of tail")
    names = _words(line)
    phones, words = [], []
    first = 0
    for i, (phone, index, seconds) in enumerate(segments):
        last = SAMPLES if i == len(segments) - 1 else offset + round(seconds * RATE)
        if not first < last <= SAMPLES:
            raise RuntimeError("Invalid phone timing")
        if phone != "pau":
            if index == len(words) and index < len(names):
                words.append(dict(word=names[index], **interval(first, last)))
            elif not words or index != len(words) - 1:
                raise RuntimeError("Unexpected source word order")
            words[index].update(interval(words[index]["startSample"], last))
        phones.append(dict(phone=phone, word=index, **interval(first, last)))
        first = last
    if len(words) != len(names) or words[0]["startSample"] != LEAD:
        raise RuntimeError("Unexpected Flite word count or start")
    overrides = {"i'm": "ay m", "mira": "m iy r ax"}
    for index, name in enumerate(names):
        expected = overrides.get(name.lower().replace("’", "'"))
        if expected and [p["phone"] for p in phones if p["word"] == index] != expected.split():
            raise RuntimeError("Flite did not apply the pronunciation dictionary")
    return offset, phones, words


def resample(raw, offset):
    """Interpolate two samples between native samples without a filter delay."""
    pcm = array("h", raw)
    if sys.byteorder != "little":
        pcm.byteswap()
    stop = offset + 3 * len(pcm)
    if offset < 0 or stop > SAMPLES - 31200:
        raise ValueError("Native samples exceed the five-second budget")
    # A symmetric 24-tap Lanczos kernel. The 2/3 phase mirrors the 1/3 phase.
    def tap(x):
        u = math.pi * x
        return (math.sin(u) / u) * (math.sin(u / 12) / (u / 12))

    taps = [tap(i - 1 / 3) for i in range(-11, 13)]
    scale = 1 << 20
    left = [round(t * scale / sum(taps)) for t in taps]
    left[11] += scale - sum(left)
    right = left[::-1]
    source = [0] * 11 + list(pcm) + [0] * 12
    result = array("h", [0]) * SAMPLES
    for i, value in enumerate(pcm):
        pos = offset + 3 * i
        window = source[i:i + 24]
        result[pos] = value
        result[pos + 1] = (sum(map(operator.mul, window, left)) + scale // 2) // scale
        result[pos + 2] = (sum(map(operator.mul, window, right)) + scale // 2) // scale
    result[:LEAD] = array("h", [0]) * LEAD
    for i in range(144):
        result[LEAD + i] = round(result[LEAD + i] * i / 144)
    for i in range(960):
        result[stop - i - 1] = round(result[stop - i - 1] * i / 960)
    if sys.byteorder != "little":
        result.byteswap()
    return result.tobytes()


def generate(out, line=LINE, *, duration_percent=100, voice="slt"):
    library, _ = _stock(voice)
    _words(line)
    if out.exists() or out.is_symlink():
        raise FileExistsError(f"Use a new destination: {out}")
    with tempfile.TemporaryDirectory(dir=out.parent) as temp:
        segments, native = synthesize(Path(temp), line, duration_percent=duration_percent, voice=voice)
    offset, phones, words = timeline(segments, len(native) // 2, line)
    pcm = resample(native, offset)
    stream = BytesIO()
    with wave.open(stream, "wb") as wav:
        wav.setparams((1, 2, RATE, SAMPLES, "NONE", "not compressed"))
        wav.writeframes(pcm)
    audio = stream.getvalue()
    data = dict(line=line, voice=voice, sampleRate=RATE, samples=SAMPLES,
                sha256=hashlib.sha256(audio).hexdigest(), words=words, phones=phones,
                procedure=dict(engine="CMU Flite", library=library,
                               addenda=ADDENDA, nativeRate=NATIVE, nativeSamples=len(native) // 2,
                               nativePcmSha256=hashlib.sha256(native).hexdigest(),
                               timing="Segment.end seconds anchored to the first non-pause phone",
                               offsetSamples=offset, leadSamples=LEAD,
                               resampling="3x Lanczos-12 at Q20, no time stretch or group delay",
                               fadeInSamples=144, fadeOutSamples=960,
                               tailSamples=SAMPLES - (offset + 3 * (len(native) // 2))))
    if duration_percent != 100:
        data["procedure"]["durationPercent"] = duration_percent
    out.mkdir(mode=0o700)
    (out / "speech.wav").write_bytes(audio)
    (out / "speech.json").write_bytes((json.dumps(data, indent=2) + "\n").encode("utf-8"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("out", type=Path, help="new directory for speech.wav and speech.json")
    parser.add_argument("--line", action="append", metavar="TEXT",
                        help="one short English line, typically 6–10 words. "
                             "Try \"Be honest. Would you keep this take, or try one more?\"")
    parser.add_argument("--duration-percent", type=int, action="append", help="Flite state duration, 85 through 145")
    parser.add_argument("--voice", choices=tuple(_VOICES), action="append", help="local CMU voice (default slt)")
    args = parser.parse_args()
    if args.voice and len(args.voice) > 1:
        parser.error("Supply just one --voice")
    if args.duration_percent and len(args.duration_percent) > 1:
        parser.error("Supply just one --duration-percent")
    if args.line and len(args.line) > 1:
        parser.error("Supply just one --line")
    try:
        generate(args.out, args.line[0] if args.line else LINE, voice=(args.voice or ["slt"])[0],
                 duration_percent=(args.duration_percent or [100])[0])
    except (ValueError, RuntimeError, OSError, OverflowError) as error:
        parser.error(str(error))
