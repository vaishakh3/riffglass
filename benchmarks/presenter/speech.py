"""Generate Mira's five-second line and its phone and word intervals offline."""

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
from pathlib import Path

LINE = "Hi, I'm Mira. Even this smile was made with code."
# Flite normalizes the contraction to 'im'. The default lexicon uses /ih/
# there and in 'mira'. Keep the words intact and specify the two pronunciations.
ADDENDA = "mira : m iy1 r ax0\nim : ay1 m\n"
RATE, SAMPLES, LEAD = 48000, 240000, 19200
NATIVE = 16000


def bind(lib, name, result, *arguments):
    fn = getattr(lib, name)
    fn.restype, fn.argtypes = result, arguments
    return fn


def synthesize(work):
    """Read audio and Segment end times from the very same Flite utterance."""
    ptr, string = c.c_void_p, c.c_char_p
    flite = c.CDLL("libflite.so.1")
    slt = c.CDLL("libflite_cmu_us_slt.so.1")
    bind(flite, "flite_init", None)()
    voice = bind(slt, "register_cmu_us_slt", ptr, string)(b"")
    if not voice:
        raise RuntimeError("CMU US SLT is unavailable")
    utterance = None
    try:
        lex = work / "pronunciation.txt"
        lex.write_bytes(ADDENDA.encode("ascii"))
        bind(flite, "flite_voice_add_lex_addenda", None, ptr, string)(voice, os.fsencode(lex))
        utterance = bind(flite, "flite_synth_text", ptr, string, ptr)(LINE.encode("ascii"), voice)
        if not utterance:
            raise RuntimeError("Flite could not synthesize the line")
        relation = bind(flite, "utt_relation", ptr, ptr, string)(utterance, b"Segment")
        if not relation:
            raise RuntimeError("Flite returned no Segment relation")
        item = bind(flite, "relation_head", ptr, ptr)(relation)
        following = bind(flite, "item_next", ptr, ptr)
        feature = bind(flite, "ffeature_string", string, ptr, string)
        end = bind(flite, "item_feat_float", c.c_float, ptr, string)
        segments = []
        while item:
            phone = feature(item, b"name").decode("ascii")
            word = feature(item, b"R:SylStructure.parent.parent.name").decode("ascii")
            segments.append((phone, word, end(item, b"end")))
            item = following(item)
        audio = bind(flite, "utt_wave", ptr, ptr)(utterance)
        path = work / "native.wav"
        save = bind(flite, "cst_wave_save_riff", c.c_int, ptr, string)
        if not audio or save(audio, os.fsencode(path)) != 0:
            raise RuntimeError("Flite could not write the native utterance")
        with wave.open(str(path), "rb") as src:
            if (src.getnchannels(), src.getsampwidth(), src.getframerate()) != (1, 2, NATIVE):
                raise RuntimeError("Expected 16 kHz mono PCM16 from SLT")
            return segments, src.readframes(src.getnframes())
    finally:
        if utterance:
            bind(flite, "delete_utterance", None, ptr)(utterance)
        bind(slt, "unregister_cmu_us_slt", None, ptr)(voice)


def interval(first, last):
    return dict(startSample=first, endSample=last, start=first / RATE, end=last / RATE)


def timeline(segments, frames):
    # Anchor the first consonant and keep the other native sample positions.
    # Flite quantizes the wave to 5 ms. Absorb that residual in the final pause.
    if segments[0][0] != "pau" or segments[-1][0] != "pau" or abs(segments[-1][2] * NATIVE - frames) > 80:
        raise RuntimeError("Unexpected SLT boundaries")
    offset = LEAD - round(segments[0][2] * RATE)
    names = re.findall("[A-Za-z']+", LINE)
    phones, words = [], []
    first, previous = 0, None
    for i, (phone, key, seconds) in enumerate(segments):
        last = SAMPLES if i == len(segments) - 1 else offset + round(seconds * RATE)
        if not first < last <= SAMPLES:
            raise RuntimeError("Invalid phone timing")
        index = None
        if phone != "pau":
            if key != previous:
                word = names[len(words)]
                if key != word.lower().replace("'", ""):
                    raise RuntimeError("Unexpected word alignment")
                words.append(dict(word=word, **interval(first, last)))
            index = len(words) - 1
            words[index].update(interval(words[index]["startSample"], last))
        phones.append(dict(phone=phone, word=index, **interval(first, last)))
        first, previous = last, key
    if len(words) != len(names) or words[0]["startSample"] != LEAD:
        raise RuntimeError("Unexpected SLT word count or start")
    for index, expected in [(1, "ay m"), (2, "m iy r ax")]:
        if [p["phone"] for p in phones if p["word"] == index] != expected.split():
            raise RuntimeError("Flite did not apply the pronunciation dictionary")
    return offset, phones, words


def resample(raw, offset):
    """Interpolate two samples between native samples without a filter delay."""
    pcm = array("h", raw)
    if sys.byteorder != "little":
        pcm.byteswap()
    stop = offset + 3 * len(pcm)
    if offset < 0 or stop > SAMPLES - 31200:
        raise RuntimeError("The line needs 400 ms of lead and at least 650 ms of tail")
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


def generate(out):
    out.mkdir(mode=0o700)
    with tempfile.TemporaryDirectory(dir=out) as temp:
        segments, native = synthesize(Path(temp))
    offset, phones, words = timeline(segments, len(native) // 2)
    pcm = resample(native, offset)
    path = out / "speech.wav"
    with wave.open(str(path), "wb") as wav:
        wav.setparams((1, 2, RATE, SAMPLES, "NONE", "not compressed"))
        wav.writeframes(pcm)
    data = dict(line=LINE, voice="slt", sampleRate=RATE, samples=SAMPLES,
                sha256=hashlib.sha256(path.read_bytes()).hexdigest(), words=words, phones=phones,
                procedure=dict(engine="CMU Flite", library="libflite_cmu_us_slt.so.1",
                               addenda=ADDENDA, nativeRate=NATIVE, nativeSamples=len(native) // 2,
                               nativePcmSha256=hashlib.sha256(native).hexdigest(),
                               timing="Segment.end seconds anchored to the first non-pause phone",
                               offsetSamples=offset, leadSamples=LEAD,
                               resampling="3x Lanczos-12 at Q20, no time stretch or group delay",
                               fadeInSamples=144, fadeOutSamples=960,
                               tailSamples=SAMPLES - (offset + 3 * (len(native) // 2))))
    (out / "speech.json").write_bytes((json.dumps(data, indent=2) + "\n").encode("utf-8"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path, help="new directory for speech.wav and speech.json")
    generate(parser.parse_args().out)
