"""Cut a short Cycles sample from two aligned readings of one fitted actor.

Use A_PROJECT B_PROJECT A_FRAMES B_FRAMES OUTPUT. Add --verify to check
the same sources and delivery again. Each contributes [0, N) at 24 fps.
"""

import argparse
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import wave

import assemble as edit
from filmcheck import _pipe, require
import sequence as seq
import sequence_check as qa


DEFAULT = seq.TAKE // 2
OUTPUTS = ("sample.mp4", "narration.wav", "input.sha256")


def _rows(count):
    return [dict(shot=shot, localFrame=i) for shot in ("a", "b") for i in range(count)]


def _reading(project, count):
    end_sample = count * seq.STEP
    proof, meta, speech, _, pcm = seq._project(project)
    require(isinstance(meta.get("identity"), dict) and meta.get("alignmentSha256") == proof["alignmentSha256"]
            and meta.get("mediaSha256") == proof["mediaSha256"], "Use an aligned portrait reading")
    start, end = speech["words"][0]["startSample"], speech["words"][-1]["endSample"]
    phones = speech.get("phones")
    require(end <= end_sample and phones and all(
        p["endSample"] <= end_sample or (p.get("word") is None and p.get("phone") == "pau")
        for p in phones
    ), "Speech extends past the cut or lacks phone alignment")
    require(not any(pcm[4 * end_sample:]), "The cut would discard non-silent audio")
    source = dict(**proof, line=speech["line"], words=[start, end], neutral=meta["identity"]["neutralSha256"],
                  guides=meta["identity"]["guidesSha256"])
    return source, pcm[:4 * end_sample], meta["identity"]["id"]


def _inputs(a, b, a_frames, b_frames, frames_per_take):
    # The lag check needs more than its two 200 ms margins.
    require(type(frames_per_take) is int and 10 <= frames_per_take <= DEFAULT,
            "Choose 10–60 frames per take")
    first, left, left_id = _reading(a, frames_per_take)
    second, right, right_id = _reading(b, frames_per_take)
    # The v1 receipt already binds the IDs through the performance digests.
    # Keep that layout so older cuts still verify with their original inputs.
    require(left_id == right_id, "Both takes must share the same fitted portrait ID")
    require(all(first[k] == second[k] for k in ("identitySha256", "performer", "neutral", "guides", "geometry")),
            "Both takes must share the same fitted identity and meshes")
    require(first["line"] != second["line"] and left != right, "Use two different performances")
    sources = {"a": first, "b": second}
    files, dims = {}, None
    for name, folder in (("a", a_frames), ("b", b_frames)):
        paths = files[name] = edit.pictures(folder, frames_per_take, subject=name)
        dims, hashes = edit._inspect(paths, dims)
        qa.dimensions(*dims, review=True)
        recipe = edit._cycles(paths, hashes, sources[name]["take"], dims)
        require(recipe, "Each take needs a Cycles render recipe and frame ledger")
        sources[name].update(recipeSha256=recipe, png=hashes)
    edit._distinct_frames(files, _rows(frames_per_take), dims)
    master = left + right
    plan = dict(
        schema="presenter.paired-sample/1", sources=sources, width=dims[0], height=dims[1],
        sourceFrames=[0, frames_per_take], sourceSamples=[0, frames_per_take * seq.STEP],
        hardCutFrame=frames_per_take, frames=2 * frames_per_take,
        fps=seq.FPS, sampleRate=seq.RATE, stereoPcm16=seq._digest(master),
    )
    return plan, files, master


def _decode(movie, plan, master):
    half = plan["hardCutFrame"] * seq.STEP
    source = ["-threads", "1", "-protocol_whitelist", "file", "-f", "mov", "-i", str(movie)]
    clock = qa._streams(source, plan["width"], plan["height"], frames=plan["frames"])
    args = ["ffmpeg", "-v", "error", "-nostdin", "-xerror", "-filter_threads", "1", *source]
    decoded = _pipe([*args, "-map", "0:a:0", "-threads", "1", "-f", "s16le", "pipe:1"],
                    4 * (2 * half + 1024))
    samples, odd = divmod(len(decoded), 4)
    padding = samples - 2 * half
    require(not odd and 0 <= padding < 1024, "Missing audio samples or excessive end padding")
    clips = qa._clips(master, decoded, (("a", 0), ("b", half)), length=half)
    return dict(
        aac=dict(**clock, decodedSamples=samples, endPadding=padding, clips=clips),
        decodedPicturesSha256=qa._decoded(args, frames=plan["frames"]),
    )


def _outputs(root):
    for name in OUTPUTS:
        require((root / name).is_file() and not (root / name).is_symlink(), f"Missing or linked {name}")
    return {name: seq._file(root / name) for name in OUTPUTS}


def verify(a, b, a_frames, b_frames, output, *, frames_per_take=DEFAULT):
    """Recompute both take seals, all selected picture receipts and both audio prefixes."""
    root = Path(output)
    plan, _, master = _inputs(a, b, a_frames, b_frames, frames_per_take)
    info = seq._json(root / "sample.json")[0]
    files = _outputs(root)
    require(seq._hash(info) == seq._hash(dict(plan, files=files)), "Stale sample sources or outputs")
    fed = re.findall(r",\s*([0-9a-f]{64})$", seq._bytes(root / "input.sha256", 131072).decode("ascii"), re.M)
    require(fed == plan["sources"]["a"]["png"] + plan["sources"]["b"]["png"], "Encoder input order changed")
    with wave.open(str(root / "narration.wav"), "rb") as f:
        require((f.getnchannels(), f.getsampwidth(), f.getframerate(), f.getnframes())
                == (2, 2, seq.RATE, len(master) // 4) and f.readframes(len(master) // 4) == master,
                "WAV must match the two source prefixes sample for sample")
    return dict(
        schema="presenter.paired-sample-check/1", movieSha256=files["sample.mp4"],
        frames=plan["frames"], fps=seq.FPS, hardCutFrame=frames_per_take, stereoPcm16=plan["stereoPcm16"],
        **_decode(root / "sample.mp4", plan, master),
    )


def assemble(a, b, a_frames, b_frames, output, *, frames_per_take=DEFAULT):
    dest = Path(output)
    if dest.exists() or dest.is_symlink():
        raise FileExistsError("Use a new output directory")
    plan, files, master = _inputs(a, b, a_frames, b_frames, frames_per_take)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".sample-", dir=dest.parent) as temp:
        root = Path(temp) / "export"
        root.mkdir()
        with wave.open(str(root / "narration.wav"), "wb") as f:
            f.setparams((2, 2, seq.RATE, len(master) // 4, "NONE", "not compressed"))
            f.writeframes(master)
        edit._encode(root, files, {"frames": _rows(frames_per_take)}, False, movie_timescale=seq.RATE)
        (root / "sequence.mp4").rename(root / "sample.mp4")
        edit._write(root / "sample.json", dict(plan, files=_outputs(root)))
        report = verify(a, b, a_frames, b_frames, root, frames_per_take=frames_per_take)
        if dest.exists() or dest.is_symlink():
            raise FileExistsError("Output appeared during encoding")
        root.rename(dest)
    return report


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--verify", action="store_true")
    cli.add_argument("--frames-per-take", type=int, default=DEFAULT, help="keep [0, N) in each take, default 60")
    for arg in ("a", "b", "a_frames", "b_frames", "output"):
        cli.add_argument(arg, type=Path)
    args = vars(cli.parse_args())
    run = verify if args.pop("verify") else assemble
    print(json.dumps(run(**args), indent=2))
