"""Bind a numerical facial performance to editable five-second presenter curves."""

from copy import deepcopy
from hashlib import sha256
import json
import re

if __package__:
    from .cues import DURATION, FPS, MOUTH, _fit, metrics, sample
    from .expression_track import _bytes, _decode, _number, _text, read_track
else:
    from cues import DURATION, FPS, MOUTH, _fit, metrics, sample
    from expression_track import _bytes, _decode, _number, _text, read_track

FORMAT = "riffglass.expression-map/v1"
MARKER = "// riffglass.expressions/1 "
CONTROLS = ("open", "wide", "round", "smile", "brow")


def _validate(source, calibration, offset, mix):
    if not source.audio_sha256:
        raise ValueError("Bind the expression track to the verified speech WAV digest")
    if not source.source_model:
        raise ValueError("Identify the source model and revision")
    offset, mix = _number(offset, "offset"), _number(mix, "mix")
    if not 0 < mix <= 1:
        raise ValueError("Expected a mix in (0, 1]")
    last_frame = DURATION / 1000 - 1 / FPS
    if source.times[0] + offset > last_frame or source.times[-1] + offset < 0:
        raise ValueError("The expression track misses the displayed shot")
    if not isinstance(calibration, dict) or not calibration:
        raise ValueError("No calibrated mappings")
    if any(key not in CONTROLS for key in calibration):
        raise ValueError("Choose expression controls from " + ", ".join(CONTROLS))
    mapping = {}
    for control, calibration_row in sorted(calibration.items()):
        if not isinstance(calibration_row, (list, tuple)) or len(calibration_row) != 4:
            raise ValueError("Expected source names, neutral, peak and native peak")
        names, neutral, peak, amplitude = calibration_row
        if (
            not isinstance(names, (list, tuple))
            or not names
            or any(k not in source.names for k in names)
            or len(set(names)) != len(names)
        ):
            raise ValueError(f"Unknown or repeated source names for {control}")
        neutral = _number(neutral, "neutral")
        peak = _number(peak, "peak")
        amplitude = _number(amplitude, "native peak")
        span = _number(peak - neutral, "calibration span")
        if not span or not 0 < amplitude <= 1:
            raise ValueError("Expected distinct source endpoints and native peak in (0, 1]")
        mapping[control] = dict(meanOf=list(names), neutral=neutral, peak=peak, nativePeak=amplitude)
    return mapping


def adapt_track(source, speech, tracks, *, rig, calibration, offset=0, mix=0.25):
    """Blend (source names, neutral, peak, native peak) after native articulation.

    Use the authored seal curve, including any changes made for short vowels.
    Never infer closure or gaze from arbitrary external coefficients.
    """
    if not source.audio_sha256 or source.audio_sha256 != speech.get("sha256"):
        raise ValueError("Bind the expression track to the verified speech WAV digest")
    mapping = _validate(source, calibration, offset, mix)
    receipt = dict(
        source.provenance,
        rig=_text(rig),
        offsetSeconds=offset,
        mix=mix,
        mapping=mapping,
        outputFps=FPS,
        version=1,
    )
    metrics(speech, tracks)
    result = deepcopy(tracks)
    # The words editor accepts whole millisecond keys. Fit on that clock,
    # but measure interpolation error at the true displayed instants.
    pictures = [i * 1000 / FPS for i in range(FPS * DURATION // 1000)]
    grid = {round(t) for t in pictures} | {DURATION}
    seal = tracks["seal"]
    pins = {round(t * 1000) for t, value in seal if value == 1}
    for control, spec in mapping.items():
        names = spec["meanOf"]
        span = spec["peak"] - spec["neutral"]

        def value(t):
            seconds = t / 1000
            row = source.at(seconds, offset=offset)
            mean = _number(sum(row[name] / len(names) for name in names), "source mean")
            weight = min(1, max(0, (mean - spec["neutral"]) / span))
            target = spec["nativePeak"] * weight
            if control in MOUTH:
                pressure = sample(seal, seconds)
                if pressure == 1:
                    return 0
                target *= 1 - pressure
            base = sample(tracks[control], seconds)
            return base + mix * (target - base)

        knots = {round(t * 1000) for t, _ in tracks[control]}
        keep = pins if control in MOUTH else set()
        values = {t: value(t) for t in grid | knots | keep}
        tolerance = 0.008 if control == "brow" else 0.016
        # A narrow authored peak can fall between integer milliseconds.
        # Bracket it on the editing clock if rounding would lose a displayed pose.
        for t in pictures:
            lo, hi = int(t), int(t) + 1
            if lo == t or lo in keep or hi in keep:
                continue
            peak = value(t)
            if abs(peak - values[round(t)]) > tolerance:
                values[lo] = values[hi] = peak
        keys = _fit(dict(sorted(values.items())), keep, tolerance)
        result[control] = keys
        spec["keys"] = len(keys)
        spec["maxFitError"] = max(abs(sample(keys, t / 1000) - value(t)) for t in [*pictures, *values])
    metrics(speech, result)
    return result, receipt


def arguments(cli):
    cli.add_argument("--expressions", help="private JSON coefficient source")
    cli.add_argument("--expression-map", help="matching rig calibration JSON")


def target(performer, identity_sha=None):
    return "portrait:" + identity_sha if identity_sha else "stock:" + performer


def prepare(expressions, expression_map, rig, *, audio=None):
    """Resolve calibration before synthesis. No source inference or path lookup via JSON."""
    if expressions is None and expression_map is None:
        return None
    if expressions is None or expression_map is None:
        raise ValueError("Supply --expressions and --expression-map together")
    raw = _bytes(expression_map, 65536)
    spec = _decode(raw)
    required = {"format", "rig", "calibration"}
    optional = {"offsetSeconds", "mix", "sourceSha256", "audioSha256", "sourceModel", "fps"}
    if (
        not isinstance(spec, dict)
        or not required <= spec.keys() <= required | optional
        or spec["format"] != FORMAT
    ):
        raise ValueError("Expected a riffglass.expression-map/v1 object")
    if any(spec[key] is None for key in optional & spec.keys()):
        raise ValueError("Omit missing expression fields instead of using null")
    if spec["rig"] != rig:
        raise ValueError("Wrong expression rig. Expected " + rig)
    source = read_track(
        expressions,
        fps=spec.get("fps"),
        source_model=spec.get("sourceModel"),
        audio_sha256=spec.get("audioSha256"),
    )
    if {"sourceModel", "audioSha256", "fps"} & spec.keys() and "sourceSha256" not in spec:
        raise ValueError("Pin sourceSha256 when supplying track metadata in the expression map")
    if "sourceSha256" in spec and spec["sourceSha256"] != source.provenance["sourceSha256"]:
        raise ValueError("Stale expression source")
    if audio is not None and audio != source.audio_sha256:
        raise ValueError("Expression WAV digest mismatch")
    options = dict(
        rig=rig,
        calibration=spec["calibration"],
        offset=spec.get("offsetSeconds", 0),
        mix=spec.get("mix", 0.25),
    )
    _validate(source, spec["calibration"], options["offset"], options["mix"])
    return source, options, sha256(raw).hexdigest()


def _digest(data):
    return sha256(
        json.dumps(data, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    ).hexdigest()


def _binding(text, receipt, performance, files):
    curves = {}
    if not receipt["mapping"] or any(k not in CONTROLS for k in receipt["mapping"]):
        raise ValueError("Invalid expression control")
    # An imported lip target is meaningful only with its native closure curve.
    for name in (*receipt["mapping"], "seal", "blink", "look", "up"):
        matches = re.findall(r"^const mira" + name.title() + r"Keys = \[[^\]]*\]", text, re.M)
        if len(matches) != 1:
            raise ValueError("Expected one expression curve for " + name)
        curves[name] = matches[0]
    return dict(
        camera=performance["camera"],
        rig=target(performance["performer"], performance.get("identity", {}).get("sha256")),
        models={k: files[k]["sha256"] for k in ("face", "oral", "brows", "eyes")},
        audioSha256=performance["audio"],
        alignmentSha256=performance["alignmentSha256"],
        curvesSha256=_digest(curves),
    )


def bind(program, receipt, performance, files):
    """Bind the generated curves before the word editor attaches optional subtitles."""
    fields = _binding(program, receipt, performance, files)
    if any(receipt[k] != fields[k] for k in ("rig", "audioSha256")):
        raise ValueError("Expression inputs changed during build")
    receipt.update(fields)
    performance["expressions"] = receipt
    return MARKER + _digest(receipt) + "\n" + program


def verify(program, performance, alignment):
    """Reject stale receipt or edits to the imported curves, even without private originals."""
    markers = re.findall("^" + re.escape(MARKER), program, re.M)
    if not markers and "expressions" not in performance:
        return
    receipt = performance.get("expressions")
    if not isinstance(receipt, dict) or not isinstance(receipt.get("mapping"), dict):
        raise ValueError("Missing expression receipt")
    marker = MARKER + _digest(receipt) + "\n"
    if not program.startswith(marker) or len(markers) != 1 or alignment != receipt.get("alignmentSha256"):
        raise ValueError("Stale expression receipt or alignment")
    try:
        fields = _binding(program, receipt, performance, performance["models"])
    except (KeyError, AttributeError, TypeError) as exc:
        raise ValueError("Incomplete expression binding") from exc
    if any(receipt.get(k) != v for k, v in fields.items()):
        raise ValueError("Stale expression rig, speech or mapped curve")
