"""Resolve a 15 s presenter / product / presenter benchmark, without rendering.

All intervals are half-open. Output frame i samples the clock at i * 2000.
Picture cuts can move. Speech, word captions and the second entrance cannot.
"""

import argparse
from copy import deepcopy
import hashlib
import json
from pathlib import Path
import re

if __package__:
    from . import expression_adapter as facial
else:
    import expression_adapter as facial

FPS = 24
RATE = 48_000
STEP = RATE // FPS
TAKE = 120
BLOCK = TAKE * STEP
FRAMES = TAKE * 3
SAMPLES = FRAMES * STEP
VERSION = "presenter.sequence/1"
CARD_VERSION = "presenter.sequence/2"
MODELS = ("face", "eyes", "brows", "hair", "oral", "outfit")
VOICE = re.compile(r'^input voice: Media = mediaFile\("media/objects/([0-9a-f]{64})\.rgmedia"\)$', re.M)
WORD = r"[^\W\d_]+(?:['’][^\W\d_]+)*"


def _require(ok, message):
    if not ok:
        raise ValueError(message)


def _int(value):
    return type(value) is int


def _digest(data):
    return hashlib.sha256(data).hexdigest()


def _hash(value):
    return _digest(json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode())


def _sha(value):
    return isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value)


def _unique(pairs):
    obj = {}
    for key, value in pairs:
        _require(key not in obj, f"Duplicate field or cue ID: {key}")
        obj[key] = value
    return obj


def _bytes(path, limit):
    with path.open("rb") as f:
        data = f.read(limit + 1)
    _require(0 < len(data) <= limit, f"Invalid length for {path.name}")
    return data


def _file(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        while data := f.read(1 << 18):
            h.update(data)
    return h.hexdigest()


def _json(path):
    raw = _bytes(path, 1 << 20)
    data = json.loads(raw, object_pairs_hook=_unique)
    _require(isinstance(data, dict), f"Expected an object in {path.name}")
    return data, _digest(raw)


def _interval(item, previous):
    _require(isinstance(item, dict), "Invalid speech interval")
    a, b = item.get("startSample"), item.get("endSample")
    _require(_int(a) and _int(b) and previous <= a < b <= BLOCK, "Invalid speech sample range")
    for key, sample in (("start", a), ("end", b)):
        if key in item:
            t = item[key]
            _require(
                type(t) in (int, float) and 0 <= t <= 5 and abs(t * RATE - sample) <= 1,
                "Stale alignment seconds",
            )
    return a, b


def _words(speech):
    words, line = speech.get("words"), speech.get("line")
    _require(isinstance(words, list) and 1 <= len(words) <= 24, "Expected 1–24 aligned words")
    _require(isinstance(line, str) and 1 <= len(line) <= 240, "Invalid transcript")
    tokens = line.split()
    _require(
        len(tokens) == len(words) and re.fullmatch(r"\S+(?: +\S+)*", line),
        "Stale transcript or word count",
    )
    end = 0
    for item, text in zip(words, tokens):
        _, end = _interval(item, end)
        token = re.fullmatch(f"({WORD})[,.!?]?", text)
        _require(token and token[1] == item.get("word"), "Stale word alignment")
    if "phones" in speech:
        phones = speech["phones"]
        _require(isinstance(phones, list) and phones, "Invalid phone alignment")
        end, last = 0, -1
        spans = [[] for _ in words]
        for phone in phones:
            a, end = _interval(phone, end)
            i = phone.get("word")
            if i is not None:
                _require(_int(i) and max(0, last) <= i < len(words), "Invalid phone word index")
                spans[i].extend((a, end))
                last = i
        for item, span in zip(words, spans):
            _require(
                span and (span[0], span[-1]) == (item["startSample"], item["endSample"]),
                "Stale word and phone alignment",
            )
    return tokens


def mesh_bindings(meta):
    return MODELS + (("seat",) if "nativeRoom" in meta else ())


def _source(source, alignment, meta):
    # This benchmark consumes the one shot emitted by build.py / read.py.
    # Check that generated structure before reading the raw PCM.
    program, marker, saved = source.partition("// riffglass.words/1 ")
    bindings = re.findall(r'^input (\w+)Base: Mesh = meshFile\("(\w+)\.glb"\)$', program, re.M)
    _require(
        sorted(bindings) == sorted((k, k) for k in mesh_bindings(meta)),
        "Expected the six presenter mesh bindings and any declared room",
    )
    clips = re.findall(r"^\s*video\b", program, re.M)
    # Accept the generated optional view and caption tracks. Reject a second
    # scene, a mix or an inactive voice hidden inside a comment.
    film = re.search(
        r'^video Mira \{ sequence \[sceneShot\(portrait\(lens\), 5s\)'
        r'(?:\.withViews\(phoneViews, "curved"\))?\.narrate\(voice(?:, at = 0s)?\)'
        r'(?P<titles>\n    \.withSubtitles\(subtitles\(\[\n'
        r'(?:        subtitleCue\(\d+ms, \d+ms, "[^"\\\n]*"\),?\n)+    \]\)\))?'
        r'\] \}\nexport Mira to "[^"\n]+\.mp4" at 24fps\n*\Z',
        program, re.M,
    )
    matches = VOICE.findall(program)
    _require(
        len(matches) == len(clips) == 1 and film and program.count(".narrate(") == 1,
        "Expected one pinned narration from time zero",
    )

    if marker and "alignmentSha256" not in meta:
        # read.py retains the original words.mjs fingerprint. Its zero-accent
        # edit adds only the subtitle attachment and the editor marker.
        plan = json.loads(saved, object_pairs_hook=_unique)
        _require(isinstance(plan, dict) and _sha(plan.get("id")), "Invalid reading marker")
        accents = plan.get("accents")
        _require(isinstance(accents, list) and accents, "Invalid reading accents")
        if all(pair == [0, 0] for pair in accents):
            original = program.removesuffix("\n")
            if film["titles"]:
                original = original[: film.start("titles")] + original[film.end("titles") :]
            _require(
                _hash([_digest(original.encode()), alignment]) == plan["id"],
                "Stale reading source or alignment",
            )
    if "alignmentSha256" in meta:
        _require(meta["alignmentSha256"] == alignment, "Stale performance alignment")
    if "mediaSha256" in meta:
        _require(meta["mediaSha256"] == matches[0], "Stale performance narration")
    return matches[0]


def _project(project):
    root = Path(project)
    speech, alignment = _json(root / "speech.json")
    meta, performance = _json(root / "performance.json")
    for record, key, value in (
        (speech, "samples", BLOCK),
        (speech, "sampleRate", RATE),
        (meta, "frames", TAKE),
        (meta, "fps", FPS),
    ):
        _require(_int(record.get(key)) and record[key] == value, f"Unsupported time base for {key}")
    _require(_sha(speech.get("sha256")) and speech["sha256"] == meta.get("audio"), "Stale speech audio")
    text = _bytes(root / "main.rg", 1 << 20)
    source = text.decode("utf-8")
    media_hash = _source(source, alignment, meta)
    media = _bytes(root / "media" / "objects" / (media_hash + ".rgmedia"), 4 * BLOCK + 2049)
    _require(_digest(media) == media_hash, "Stale media object")
    header, _, pcm = media.partition(b"\n")
    info = json.loads(header, object_pairs_hook=_unique)
    _require(
        isinstance(info, dict)
        and info.get("format") == "riffglass.media/1"
        and info.get("kind") == "audio"
        and all(_int(info.get(k)) and info[k] == 0 for k in ("width", "height", "frames"))
        and info.get("source") == speech["sha256"]
        and _int(info.get("samples"))
        and info["samples"] == BLOCK
        and len(pcm) == 4 * BLOCK,
        "Stale narration or incorrect stereo length",
    )
    _require(pcm.count(0) != len(pcm), "Silent recorded narration")
    models = meta.get("models")
    _require(isinstance(models, dict) and set(models) == set(MODELS), "Expected six presenter meshes")
    if "nativeRoom" in meta:
        room = meta["nativeRoom"]
        path = root / "seat.glb"
        _require(
            meta.get("nativeWindow") is True and isinstance(room, dict)
            and not path.is_symlink() and path.is_file() and _int(room.get("bytes"))
            and 0 < room["bytes"] == path.stat().st_size <= 32 << 20
            and _file(path) == room.get("sha256"),
            "Stale native room",
        )
    geometry = {}
    for name in MODELS:
        entry = models[name]
        actual = _file(root / (name + ".glb"))
        _require(
            isinstance(entry, dict)
            and entry.get("sha256") == actual
            and ("bytes" not in entry or entry["bytes"] == (root / (name + ".glb")).stat().st_size),
            f"Stale {name} geometry",
        )
        geometry[name] = actual
    actor = meta.get("performer")
    _require(isinstance(actor, str) and actor, "Missing performer")
    _require(meta.get("camera") in ("phone", "studio"), "Unknown presenter camera")
    # Follow the source seal used by cycles/take.mjs and timing.py. Native
    # fixtures can omit guides, but a Cycles receipt cannot bind without them.
    seal = None
    if (root / "guides.npz").exists():
        h = hashlib.sha256()
        for file in ("performance.json", "main.rg", "guides.npz"):
            with (root / file).open("rb") as src:
                while chunk := src.read(1 << 18):
                    h.update(chunk)
        seal = h.hexdigest()
    identity = meta.get("identity")
    if identity is not None:
        _require(
            isinstance(identity, dict)
            and identity.get("format") == "riffglass.portrait/v1"
            and identity.get("rig") == "adult-hm08-split/v1"
            and isinstance(identity.get("id"), str)
            and re.fullmatch(r"[a-z][a-z0-9-]{0,31}", identity["id"])
            and _sha(identity.get("neutralSha256"))
            and _sha(identity.get("sha256"))
            and _sha(identity.get("guidesSha256")),
            "Invalid identity binding",
        )
        _require(
            seal and _file(root / "guides.npz") == identity["guidesSha256"],
            "Stale portrait guides",
        )
    facial.verify(source, meta, alignment)
    proof = dict(
        performer=actor,
        sourceSha256=_digest(text),
        alignmentSha256=alignment,
        performanceSha256=performance,
        take=seal,
        geometry=geometry,
        mediaSha256=media_hash,
        audioSha256=speech["sha256"],
    )
    if identity is not None:
        proof["identitySha256"] = identity["sha256"]
    return proof, meta, speech, _words(speech), pcm


def narration(project):
    """Verified interleaved left/right PCM16LE. Five seconds at 48 kHz."""
    return _project(project)[-1]


def soundtrack(hook, close):
    """Hard-cut narration bed. Product footage contributes no audio."""
    return narration(hook) + bytes(4 * BLOCK) + narration(close)


def visual_cut(word, *, occurrence, edge, offset_samples, cue_id=None, closing=False):
    """The occurrence is one-based. Offsets refer to samples on one audio channel."""
    return {
        "id": ("finish-product" if closing else "show-glass") if cue_id is None else cue_id,
        "kind": "visualCut",
        "from": "close" if closing else "hook",
        "to": "card" if closing else "detail",
        "anchor": dict(word=word, occurrence=occurrence, edge=edge),
        "offsetSamples": offset_samples,
    }


def _cut(edit, words, *, closing=False):
    source, target = ("close", "card") if closing else ("hook", "detail")
    start = 2 * BLOCK if closing else 0
    _require(
        isinstance(edit, dict) and set(edit) == {"id", "kind", "from", "to", "anchor", "offsetSamples"},
        "Expected one explicit visual cut",
    )
    _require(
        edit["kind"] == "visualCut" and edit["from"] == source and edit["to"] == target,
        f"Expected a visual cut from {source} to {target}",
    )
    anchor = edit["anchor"]
    _require(
        isinstance(anchor, dict) and set(anchor) == {"word", "occurrence", "edge"}, "Invalid word anchor"
    )
    word, nth, edge = anchor["word"], anchor["occurrence"], anchor["edge"]
    _require(isinstance(word, str) and re.fullmatch(WORD, word), "Invalid word")
    _require(_int(nth) and nth >= 1, "Invalid occurrence")
    _require(edge in ("start", "end"), "Use start or end edge")
    _require(_int(edit["offsetSamples"]), "Use signed integer sample offsets")
    matches = [i for i, item in enumerate(words) if item["word"].casefold() == word.casefold()]
    _require(nth <= len(matches), "Unknown word or occurrence")
    i = matches[nth - 1]
    anchor_sample = start + words[i][edge + "Sample"]
    requested = anchor_sample + edit["offsetSamples"]
    # Round exact half-frame ties to the later frame. Validate the
    # unrounded request first. Never clamp an out-of-range request.
    frame = (requested + STEP // 2) // STEP
    # Both the speaker and the card need at least one displayed frame.
    end = FRAMES - 1 if closing else TAKE
    _require(
        start <= requested <= start + BLOCK and start // STEP < frame <= end,
        f"Cut outside the {source} range",
    )
    return dict(
        id=edit["id"],
        wordIndex=i,
        anchorSample=anchor_sample,
        requestedSample=requested,
        frame=frame,
        resolvedSample=frame * STEP,
        errorSamples=frame * STEP - requested,
    )


def _captions(name, project, start, changes):
    words, tokens = project[2]["words"], project[3]
    cues = []
    first = 0
    for i, token in enumerate(tokens):
        if i < len(tokens) - 1 and token[-1] not in ",.!?" and (i - first < 2 or i == len(tokens) - 2):
            continue
        # Stable even when a picture cut moves or a caption is reworded.
        key = f"{name}.caption.{first + 1}"
        text = changes.pop(key, " ".join(tokens[first : i + 1]))
        _require(
            isinstance(text, str) and text.strip() and text.isprintable() and len(text) <= 120,
            "Expected short plain-text captions",
        )
        _require(
            (words[first]["startSample"] + STEP - 1) // STEP * STEP < words[i]["endSample"],
            "Caption too short to appear on a displayed frame",
        )
        cues.append(
            dict(
                id=key,
                shot=name,
                text=text,
                startSample=start + words[first]["startSample"],
                endSample=start + words[i]["endSample"],
            )
        )
        first = i + 1
    return cues


def _target(meta, local):
    # The visible actor's intended fixation. No stand-in gaze for the product.
    ms = local * 1000
    refocus = meta.get("refocus", {})
    _require(isinstance(refocus, dict), "Invalid refocus data")
    for name, cue, count in (("screen", refocus.get("screen"), 2), ("glance", meta.get("glance"), 4)):
        if cue is None:
            continue
        times = cue.get("timesMs") if isinstance(cue, dict) else None
        _require(
            isinstance(times, list)
            and len(times) == count
            and all(_int(t) for t in times)
            and 0 <= times[0] < times[-1] <= 5000
            and all(a < b for a, b in zip(times, times[1:])),
            "Invalid gaze range",
        )
        if ms < times[-1] * FPS and (name == "screen" or ms >= times[0] * FPS):
            return name
    return "lens"


def _records(picture, projects, cues):
    for i in range(FRAMES):
        sample = i * STEP
        span = next(s for s in picture if s["startFrame"] <= i < s["endFrame"])
        shot = span["shot"]
        local = span.get("sourceStartFrame", 0) + (i - span["startFrame"])
        speaker = "hook" if i < TAKE else ("close" if i >= 2 * TAKE else None)
        caption = next((c for c in cues if c["startSample"] <= sample < c["endSample"]), None)
        yield dict(
            frame=i,
            sample=sample,
            shot=shot,
            localFrame=local,
            caption=caption["text"] if caption else None,
            captionId=caption["id"] if caption else None,
            cameraCue=shot + ".camera",
            gestureCue=shot + ".gesture" if shot in projects else None,
            target=_target(projects[shot][1], local) if shot in projects else None,
            speaker=speaker,
        )


def resolve(
    hook,
    close,
    *,
    detail_frames=TAKE,
    edit=None,
    end_edit=None,
    end_frames=None,
    end_hash=None,
    captions=None,
    detail_hash=None,
    renderer="unbound",
    fps=FPS,
    sample_rate=RATE,
):
    """Read two generated projects. Return a portable, path-free sequence receipt.

    detail_frames counts available RGB frames, with no implied audio or retiming.
    Set detail_hash and renderer to bind the measured product and renderer for export.
    Supply end_edit and end_frames together to finish on the last frame of an
    independent product shot. The closing voice and captions always run in full.
    captions maps stable caption IDs to replacement text. Its times stay aligned.
    """
    _require(
        _int(fps) and fps == FPS and _int(sample_rate) and sample_rate == RATE, "Unsupported time base"
    )
    _require(_int(detail_frames) and 0 < detail_frames < 2**53, "Invalid detail coverage")
    _require(detail_hash is None or _sha(detail_hash), "Invalid detail SHA-256")
    card = end_edit is not None
    if card:
        _require(_int(end_frames) and 0 < end_frames < 2**53, "Invalid end card coverage")
        _require(end_hash is None or _sha(end_hash), "Invalid end card SHA-256")
    else:
        _require(end_hash is None and end_frames is None, "Expected a closing edit for the end card")
    _require(isinstance(renderer, str) and renderer.strip(), "Missing renderer version")
    _require(captions is None or isinstance(captions, dict), "Expected caption IDs")
    projects = {"hook": _project(hook), "close": _project(close)}
    sources = {name: p[0] for name, p in projects.items()}
    a, b = sources.values()
    _require(a["performer"] == b["performer"], "Presenter mismatch")
    left, right = (project[1] for project in projects.values())
    _require(left.get("identity") == right.get("identity"), "Identity mismatch")
    _require(a["geometry"]["outfit"] == b["geometry"]["outfit"], "Wardrobe mismatch")
    # Only the eye mesh is calibrated for a specific camera (portrait/asset.py).
    _require(
        all(a["geometry"][k] == b["geometry"][k] for k in MODELS
            if k != "eyes" or left["camera"] == right["camera"]),
        "Inconsistent portrait geometry",
    )
    cuts = [] if edit is None else [_cut(edit, projects["hook"][2]["words"])]
    first = cuts[0]["frame"] if cuts else TAKE
    last = FRAMES
    if card:
        cuts.append(_cut(end_edit, projects["close"][2]["words"], closing=True))
        last = cuts[-1]["frame"]
        needed = FRAMES - last
        _require(
            end_frames >= needed,
            f"End card needs {needed} frames, has {end_frames}, short by {needed - end_frames} frames",
        )
    required = 2 * TAKE - first
    _require(
        detail_frames >= required,
        f"Detail needs {required} frames, has {detail_frames}, short by {required - detail_frames} frames",
    )
    changes = dict(captions or {})
    cues, audio, tracks = [], [], []
    for name, p in projects.items():
        start = 0 if name == "hook" else 2 * BLOCK
        cues.extend(_captions(name, p, start, changes))
        audio.append(dict(shot=name, startSample=start, endSample=start + BLOCK, sourceStartSample=0))
        meta = p[1]
        tracks.extend(
            [
                dict(
                    id=name + ".camera", kind="camera", camera=meta["camera"], handheld="handheld" in meta
                ),
                dict(id=name + ".gesture", kind="gesture", attitude=meta.get("attitude", "presenting")),
            ]
        )
    tracks.append(dict(id="detail.camera", kind="camera", camera="product"))
    if card:
        tracks.append(dict(id="card.camera", kind="camera", camera="product"))
    _require(not changes, "Unknown caption ID")
    ids = set()
    for item in cues + cuts + tracks:
        key = item["id"]
        _require(
            isinstance(key, str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9_.-]{0,79}", key), "Invalid cue ID"
        )
        _require(key not in ids, "Duplicate cue ID")
        ids.add(key)
    timing = dict(fps=FPS, sampleRate=RATE, samplesPerFrame=STEP, frameCount=FRAMES, samples=SAMPLES)
    picture = [
        dict(shot="hook", startFrame=0, endFrame=first, availableFrames=TAKE),
        dict(shot="detail", startFrame=first, endFrame=2 * TAKE, availableFrames=detail_frames),
        dict(shot="close", startFrame=2 * TAKE, endFrame=last, availableFrames=TAKE),
    ]
    if card:
        picture.append(dict(
            shot="card", startFrame=last, endFrame=FRAMES,
            sourceStartFrame=end_frames - (FRAMES - last), availableFrames=end_frames,
        ))
    # The ending changes the edit, not the clocks or other render layers.
    clocks = [VERSION, timing, 1080, 1920]
    layers = {
        name: _hash([clocks, renderer, s["sourceSha256"], s["performanceSha256"], s["geometry"], s["take"]])
        for name, s in sources.items()
    }
    layers["detail"] = _hash([clocks, renderer, detail_hash, detail_frames]) if detail_hash else None
    if card:
        layers["card"] = _hash([clocks, renderer, end_hash, end_frames]) if end_hash else None
    cache = dict(
        layers=layers,
        picture=_hash([layers, picture]) if all(layers.values()) else None,
        narration=_hash([clocks, audio, [s["mediaSha256"] for s in sources.values()]]),
        captions=_hash([clocks, cues]),
    )
    return dict(
        schema=CARD_VERSION if card else VERSION,
        **(dict(endEdit=deepcopy(end_edit), endSha256=end_hash) if card else {}),
        width=1080,
        height=1920,
        **timing,
        renderer=renderer,
        sources=sources,
        detailSha256=detail_hash,
        cache=cache,
        edit=deepcopy(edit),
        captionEdits=dict(captions or {}),
        cuts=cuts,
        ties="later",
        picture=picture,
        audio=audio,
        silence=[dict(startSample=BLOCK, endSample=2 * BLOCK)],
        tracks=tracks,
        captions=cues,
        frames=list(_records(picture, projects, cues)),
    )


def frame_at(plan, index):
    """Return the resolved RGB and concurrent voice state at a displayed frame start."""
    _require(_int(index) and 0 <= index < FRAMES, "Frame outside sequence")
    row = plan["frames"][index]
    _require(row["frame"] == index and row["sample"] == index * STEP, "Stale frame table")
    return row.copy()


def caption_at(plan, sample):
    """Caption at any audio sample, including times within a displayed frame."""
    _require(_int(sample) and 0 <= sample < SAMPLES, "Sample outside sequence")
    return next((c.copy() for c in plan["captions"] if c["startSample"] <= sample < c["endSample"]), None)


def verify(
    plan, hook, close, *, detail_hash=None, renderer="unbound", detail_frames=None,
    end_hash=None, end_frames=None,
):
    """Rebind all sources and independently resolve the cuts before using a saved plan."""
    _require(
        isinstance(plan, dict) and plan.get("schema") in (VERSION, CARD_VERSION), "Unknown sequence version"
    )
    try:
        if end_frames is None and plan["schema"] == CARD_VERSION:
            end_frames = plan["picture"][3]["availableFrames"]
        current = resolve(
            hook,
            close,
            detail_hash=detail_hash,
            renderer=renderer,
            detail_frames=plan["picture"][1]["availableFrames"] if detail_frames is None else detail_frames,
            edit=plan["edit"],
            end_edit=plan.get("endEdit"),
            end_frames=end_frames,
            end_hash=end_hash,
            captions=plan["captionEdits"],
        )
    except (KeyError, TypeError, IndexError) as exc:
        raise ValueError("Invalid saved sequence") from exc
    _require(_hash(plan) == _hash(current), "Stale sequence, alignment, renderer or source")
    return True


def add_cut_options(parser):
    first = parser.add_mutually_exclusive_group()
    first.add_argument("--glass", action="store_true", help="cut 3840 samples before the first glass")
    first.add_argument("--edit", type=Path, help="hook to detail visualCut JSON object")
    last = parser.add_mutually_exclusive_group()
    last.add_argument("--difference", action="store_true", help="end on product 3840 samples before difference")
    last.add_argument("--end-edit", type=Path, help="close to card visualCut JSON object")


def read_cuts(args):
    edit = _json(args.edit)[0] if args.edit else None
    if args.glass:
        edit = visual_cut("glass", occurrence=1, edge="start", offset_samples=-3840)
    end = _json(args.end_edit)[0] if args.end_edit else None
    if args.difference:
        end = visual_cut("difference", occurrence=1, edge="start", offset_samples=-3840, closing=True)
    return edit, end


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("hook", type=Path)
    parser.add_argument("close", type=Path)
    parser.add_argument("output", type=Path, help="new JSON receipt")
    parser.add_argument("--detail-frames", type=int, default=TAKE)
    parser.add_argument("--detail-sha256")
    parser.add_argument("--renderer", default="unbound")
    parser.add_argument("--end-frames", type=int, help="available closing product frames")
    parser.add_argument("--end-sha256")
    add_cut_options(parser)
    parser.add_argument("--captions", type=Path, help="JSON object mapping caption IDs to replacement text")
    args = parser.parse_args()
    edit, end = read_cuts(args)
    result = resolve(
        args.hook,
        args.close,
        detail_frames=args.detail_frames,
        edit=edit,
        captions=_json(args.captions)[0] if args.captions else None,
        renderer=args.renderer,
        detail_hash=args.detail_sha256,
        end_edit=end,
        end_frames=args.end_frames,
        end_hash=args.end_sha256,
    )
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(result, stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.write("\n")


if __name__ == "__main__":
    main()
