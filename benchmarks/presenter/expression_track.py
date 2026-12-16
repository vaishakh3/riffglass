"""Import named facial coefficients without a model, renderer or playback clock."""

from bisect import bisect_right
from dataclasses import dataclass, field
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import stat


MAX_BYTES = 2 * 1024 * 1024


def _number(value, label):
    if type(value) in (int, float):
        try:
            if math.isfinite(value):
                return float(value)
        except OverflowError:
            pass
    raise ValueError(f"{label} must be a finite number")


def _rate(value):
    value = _number(value, "fps")
    if value <= 0:
        raise ValueError("fps must be positive")
    return value


def _unique(items):
    obj = {}
    for key, value in items:
        if key in obj:
            raise ValueError("Duplicate JSON field")
        obj[key] = value
    return obj


def _text(value):
    if not isinstance(value, str) or not value.strip() or not value.isprintable() or len(value) > 128:
        raise ValueError("Expected a printable name of 1–128 characters")
    if re.search(r"(^|\s)([A-Za-z]:)?[\\/]|(\.{1,2}|~)[\\/]", value):
        raise ValueError("Use public channel and model labels instead of file paths")
    return value


def _declared(obj, meta, name, supplied, validate):
    values = [validate(d[name]) for d in (obj, meta) if name in d]
    if supplied is not None:
        values.append(validate(supplied))
    if len(set(values)) > 1:
        raise ValueError(f"Conflicting {name}")
    return values[0] if values else None


@dataclass(frozen=True)
class ExpressionTrack:
    """Immutable source data. Times and offsets are seconds, including any nonzero origin."""

    names: tuple[str, ...]
    times: tuple[float, ...]
    weights: tuple[tuple[float, ...], ...] = field(repr=False)
    fps: float | None
    timestamped: bool
    source_model: str | None
    audio_sha256: str | None
    raw: bytes = field(repr=False)

    @property
    def provenance(self):
        return dict(
            sourceSha256=sha256(self.raw).hexdigest(),
            audioSha256=self.audio_sha256,
            sourceModel=self.source_model,
            names=list(self.names),
            fps=self.fps,
            timestamped=self.timestamped,
            timesSha256=sha256(json.dumps(self.times, separators=(",", ":")).encode()).hexdigest(),
            frameCount=len(self.times),
            firstTime=self.times[0],
            lastTime=self.times[-1],
        )

    def at(self, seconds, *, offset=0):
        """Evaluate at film time. Positive offset delays the source. Hold outside its extent."""
        t = _number(_number(seconds, "time") - _number(offset, "offset"), "relative time")
        i = bisect_right(self.times, t)
        if i == 0 or i == len(self.times):
            return dict(zip(self.names, self.weights[0 if i == 0 else -1]))
        a, b = self.times[i - 1], self.times[i]
        u = (t - a) / (b - a)
        return {
            name: (1 - u) * left + u * right
            for name, left, right in zip(self.names, self.weights[i - 1], self.weights[i])
        }

    def frames(self, count, *, fps=24, offset=0, contacts=()):
        """Sample frame starts. Pin selected channels from an annotated source instant.

        A contact is (source_time, names). Preserve just these values on the nearest
        visible picture, leaving other channels on the continuous timeline.
        """
        if type(count) is not int or count < 1:
            raise ValueError("Expected a positive frame count")
        fps = _rate(fps)
        offset = _number(offset, "offset")
        pins = {}
        for t, names in contacts:
            t = _number(t, "contact time")
            if not self.times[0] <= t <= self.times[-1]:
                raise ValueError("Contact outside source")
            if not isinstance(names, (tuple, list)) or not names or any(k not in self.names for k in names):
                raise ValueError("Expected source channel names for a contact")
            position = (t + offset) * fps
            if 0 <= position < count:
                picture = min(count - 1, math.floor(position + 0.5))
                values = self.at(t)
                pinned = pins.setdefault(picture, {})
                for name in names:
                    if name in pinned and pinned[name] != values[name]:
                        raise ValueError(f"Conflicting contacts on {name} at frame {picture}")
                    pinned[name] = values[name]
        for i in range(count):
            values = self.at(i / fps, offset=offset)
            values.update(pins.get(i, {}))
            yield values


def read_track(path, **options):
    """Load a local JSON file. Never fetch an asset or infer a model from its name."""
    return parse_track(_bytes(path, MAX_BYTES), **options)


def _bytes(path, limit):
    file = Path(path)
    info = file.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
        bound = "2 MiB" if limit == MAX_BYTES else f"{limit} bytes"
        raise ValueError(f"Expected a regular file up to {bound}")
    with file.open("rb") as stream:
        raw = stream.read(limit + 1)
    if len(raw) != info.st_size:
        raise ValueError("Expression input changed while reading")
    return raw


def parse_track(raw, *, fps=None, source_model=None, audio_sha256=None):
    """Parse names and frames[].weights. Explicit frame times take precedence over fps."""
    if not isinstance(raw, bytes) or len(raw) > MAX_BYTES:
        raise ValueError("Expected at most 2 MiB of UTF-8 JSON bytes")
    obj = _decode(raw)
    if not isinstance(obj, dict) or not isinstance(obj.get("metadata", {}), dict):
        raise ValueError("Expected an expression track and optional metadata")
    meta = obj.get("metadata", {})
    fps = _declared(obj, meta, "fps", fps, _rate)
    source_model = _declared(obj, meta, "sourceModel", source_model, _text)
    digest = _declared(obj, meta, "audioSha256", audio_sha256, _text)
    if digest is not None and not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError("Expected a lowercase audio SHA-256 digest")
    names, frames = obj.get("names"), obj.get("frames")
    if not isinstance(names, list) or not names or not isinstance(frames, list) or not frames:
        raise ValueError("Expected nonempty names and frames arrays")
    if len(names) > 256 or len(frames) > 65536:
        raise ValueError("Excessive coefficient count or track length")
    if len({_text(name) for name in names}) != len(names):
        raise ValueError("Duplicate coefficient name")
    count = meta.get("frame_count", len(frames))
    if type(count) is not int or count != len(frames) or meta.get("blendshape_names", names) != names:
        raise ValueError("Inconsistent frame or channel metadata")
    if any(k in d for d in (obj, meta) for k in ("times", "timestamps", "timestampsMs")):
        raise ValueError("Use a time in seconds on each frame")
    times, weights = [], []
    timestamped = isinstance(frames[0], dict) and "time" in frames[0]
    if not timestamped and fps is None:
        raise ValueError("Supply fps or a time for each frame")
    for i, row in enumerate(frames):
        if not isinstance(row, dict) or ("time" in row) != timestamped:
            raise ValueError("Expected consistent frame timestamps")
        if any(k in row for k in ("timestamp", "timestampMs", "timeMs", "timeSeconds")):
            raise ValueError("Use frame time in seconds")
        t = _number(row["time"] if timestamped else i / fps, "time")
        if times and (t <= times[-1] or not math.isfinite(t - times[-1])):
            raise ValueError("Frame times must increase strictly")
        values = row.get("weights")
        if not isinstance(values, list) or len(values) != len(names):
            raise ValueError(f"Wrong number of weights in frame {i}")
        times.append(t)
        weights.append(tuple(_number(x, "weight") for x in values))
    return ExpressionTrack(
        tuple(names), tuple(times), tuple(weights), fps, timestamped, source_model, digest, raw
    )


def _decode(raw):
    try:
        return json.loads(raw.decode("utf-8"), object_pairs_hook=_unique, parse_constant=_reject)
    except RecursionError as exc:
        raise ValueError("Too deeply nested JSON") from exc


def _reject(value):
    raise ValueError(f"Invalid JSON number {value}")
