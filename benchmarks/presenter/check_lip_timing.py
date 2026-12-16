"""Compare lip timing on the posed Riffglass meshes at every display frame.

Run separately from unit tests. Uses Flite, the Riffglass SDK and NumPy.
The depth pass labels visible anatomy at a 1080 x 1920 sampling grid.
It does not shade the result, apply subdivision or simulate motion blur.
"""

import argparse
from contextlib import redirect_stdout
from hashlib import sha256
from io import StringIO
from itertools import combinations, product
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image, ImageDraw

from build import REPO, construct
from cast import INES
from contact import _hits
from cues import LipTiming, MOUTH
from cycles.bridge import Source
from cycles.enamel import _shells
from delivery import generate
from timing import HERE, Mesh, convert, digest, landmark_map, require
from validate_portrait import audit, compare

LINES = {
    "bilabials": dict(line="Maybe Bob prefers blue."),
    "glides": dict(line="We were really early."),
    "pause": dict(line=INES.line, emphasis="keep", pause_after="take=120"),
}
TRIAL = LipTiming(18, 8)
SIZE = (1080, 1920)
SKIN, LINING, GUM, TONGUE, UPPER, LOWER = range(1, 7)


def split_arch(actor, faces):
    """Find the broad gum component and eight disconnected crowns in each arch."""
    shells = list(_shells(faces))
    widths = [np.ptp(actor.vertices[ids, 0]) for ids in shells]
    broad = np.flatnonzero(np.asarray(widths) > 0.03)
    require(len(broad) == 1 and len(shells) == 9, "Expected one gum and eight crowns")
    gum = np.isin(faces[:, 0], shells[broad[0]])
    return faces[gum], faces[~gum]


def triangles(actors):
    for part in actors["face"].parts:
        yield "face", LINING if part.name == "Mouth" else SKIN, part.faces
    oral = actors["oral"]
    for part in oral.parts:
        if part.name == "OralTongue":
            yield "oral", TONGUE, part.faces
        else:
            gum, crowns = split_arch(oral, part.faces)
            yield "oral", GUM, gum
            yield "oral", {"OralUpper": UPPER, "OralLower": LOWER}[part.name], crowns


def project_vertices(vertices, camera, optics):
    """Pixel centres are integers. The ordinate points up to preserve winding."""
    xy_depth = (vertices - camera[:3, 3]) @ camera[:3, :3]
    width, height = SIZE
    require(optics["aspectRatio"] == width / height, "Wrong camera aspect ratio")
    distance = -xy_depth[:, 2]
    require((distance > optics["znear"]).all() and (distance < optics["zfar"]).all(), "Clipped mesh")
    inverse = 1 / distance
    focal = 0.5 * height / np.tan(0.5 * optics["yfov"])
    xy_depth[:, :2] *= (inverse * focal)[:, None]
    xy_depth[:, :2] += [0.5 * (width - 1), 0.5 * (height - 1)]
    # The reciprocal of eye-space distance varies linearly in screen space.
    xy_depth[:, 2] = inverse
    return xy_depth


def depth_pass(objects, width, height):
    depth = np.full(width * height, -np.inf)
    surface = np.zeros(width * height, dtype=np.uint8)
    for tag, vertices, faces in objects:
        for index, z in _hits(vertices, faces, width, height):
            np.maximum.at(depth, index, z)
            surface[index[z >= depth[index]]] = tag
    return surface.reshape(height, width)[::-1]


def trace(project, capture):
    """Measure native triangles in world space and image space after SDK playback."""
    sdk = Source(capture.read_bytes())
    # The audit checked every actor. The depth pass isolates the face and
    # oral meshes, without external occluders such as a crossing strand.
    sdk.actors = {name: sdk.actors[name] for name in ("face", "oral")}
    mesh = Mesh(project / "face.glb")
    ids, _ = landmark_map(HERE, mesh)
    # The central seam and two lip-border vertices just inside the corners.
    axes = [ids[i] for i in (521, 524, 502, 7251)]
    # Match neutral skin landmarks despite SDK reindexing and UV duplicates.
    actor = sdk.actors["face"]
    lip = []
    for vertex in mesh.attr("Face")[axes]:
        error = np.linalg.norm(actor.vertices - vertex, axis=1)
        require(error.min() < 1e-8, "Missing SDK landmark")
        lip.append(error.argmin())
    parts = list(triangles(sdk.actors))
    images, fields = [], []
    for i in range(sdk.frames):
        frame = sdk.at(i)
        skin = frame.poses["face"]
        upper, lower, a, b = skin.vertices[lip]
        centre = (upper + lower) / 2
        view = frame.camera[:3, 3] - centre
        up = np.cross(view, np.cross([0, 1, 0], view))
        gap = 1000 * ((upper - lower) @ up) / np.linalg.norm(up)
        width = 1000 * np.linalg.norm(a - b)
        projected = {
            name: project_vertices(obj.vertices, frame.camera, frame.optics)
            for name, obj in frame.poses.items()
        }
        # Crop to the projected lip centre, staying locked to the original
        # pixel centres. Reject a crop that could clip any crown.
        crop = np.array([288, 168])
        origin = np.rint(projected["face"][lip[:2], :2].mean(0)).astype(int) - crop // 2
        require((origin >= 0).all() and (origin + crop <= SIZE).all(), "Mouth outside shot")
        for points in projected.values():
            points[:, :2] -= origin
        layers = []
        for name, tag, faces in parts:
            vertices = projected[name]
            if tag in (UPPER, LOWER):
                xy = vertices[faces, :2]
                require((xy >= 0).all() and (xy < crop).all(), "Cropped dental arch")
            layers.append((tag, vertices, faces))
        image = depth_pass(layers, *crop)
        images.append(image)
        fields.append([skin.weights["round"], skin.weights["wide"], gap, width,
                       np.count_nonzero(image >= UPPER), np.count_nonzero(image == TONGUE)])
    keys = ("round", "wide", "gapMm", "widthMm", "crownsPx", "tonguePx")
    return dict(zip(keys, np.array(fields).T, strict=True)), images


def controls_digest(source, excluded=("round", "wide")):
    """Only the nominated key lists may differ, even between displayed frames."""
    for name in excluded:
        assignment = f"const mira{name.title()}Keys = "
        pattern = "^" + assignment + r"\[[^\[\]]+\]$"
        source, count = re.subn(pattern, assignment + "[]", source, flags=re.MULTILINE)
        require(count == 1, "Ambiguous articulation keys")
    return sha256(source.encode()).hexdigest()


def single_exposure(samples):
    """Display frames with visible crown samples and none at either adjacent time."""
    visible = np.asarray(samples) > 0
    return (1 + np.flatnonzero(visible[1:-1] & ~visible[:-2] & ~visible[2:])).tolist()


def without_editor_id(source):
    """Keep the caption and accent plan but omit the hash of the pre-edit source."""
    return re.sub(r'^// riffglass\.words/1 \{"id":"[a-f0-9]{64}",', '// riffglass.words/1 {"id":"",',
                  source, flags=re.MULTILINE)


def summarize(project, capture, identity=None):
    item = audit(project, capture, identity)
    source = (project / "main.rg").read_text(encoding="utf-8")
    if identity is None:
        require(item["identity"] is None, "Expected stock performer")
    else:
        source = without_editor_id(source)
    meta = json.loads((project / "performance.json").read_bytes())
    fields, images = trace(project, capture)
    seals = item["performance"]["seals"]
    for i in seals:
        require(fields["gapMm"][i] <= 0 and fields["crownsPx"][i] == 0, f"Open seal at {i}")
    flashes = single_exposure(fields["crownsPx"])
    eyes = [meta["eyeGeometry"][eye] for eye in ("EyeL", "EyeR")]
    item.update(
        programSha256=digest(project / "main.rg"),
        fixedProgramSha256=controls_digest(source),
        fixedDirectionSha256=controls_digest(source, MOUTH),
        shortVowels=meta.get("shortVowels", False),
        wavSha256=meta["audio"],
        offsetsMs=meta.get("lipTimingMs"),
        glance=meta["glance"],
        labiodental=meta.get("labiodental"),
        maxTargetErrorDeg=max(e["maxGazeErrorDegrees"] for e in eyes),
        minBlinkReductionPct=min(b["areaReductionPercent"] for e in eyes for b in e["blinks"]),
        peakKeys=max(meta["keys"].values()),
        singleExposure=flashes,
        samples=fields,
    )
    return item, images


def run_take(base, recording, actor, camera, trial=False, *, short_vowels=False):
    with TemporaryDirectory(dir=base) as work:
        project, capture = Path(work) / "project", Path(work) / "motion.bin"
        phone = camera == "phone"
        with redirect_stdout(StringIO()):
            construct(
                project, recording, probe=True, performer=actor, camera=camera, delivery="candid",
                refine=True, mandible=True, nasal_shape=True, smile_shape=True, sockets=True,
                chin_shape=True, incisor_contours=True, native_mouth=True, native_eyes=True,
                native_hair=True, native_window=True, independent_cheeks=True, jaw_inertia=True,
                handheld=phone, refocus=phone, lip_timing=TRIAL if trial else None,
                short_vowels=short_vowels,
            )
        with capture.open("wb") as stream:
            subprocess.run(
                ["node", "--max-old-space-size=1720", str(HERE / "cycles" / "sample.mjs"), str(REPO),
                 str(project), "Mira", "540", "960", "1"],
                check=True, stdout=stream,
            )
        return summarize(project, capture)


def paired_deltas(a, b, fixed):
    for field in (
        "performer", "camera", "guidesSha256", "models", "geometry", "line", "glance",
        "wavSha256", "stereoPcmSha256", "alignmentSha256", fixed,
    ):
        require(a[field] == b[field], "Uncontrolled change to " + field)
    for field in ("bilabials", "seals", "blinks"):
        require(a["performance"][field] == b["performance"][field], "Changed " + field)
    extra = set(b["singleExposure"]) - set(a["singleExposure"])
    require(not extra, f"New one-frame exposure of teeth at {sorted(extra)}")
    delta = {}
    for key, first in a["samples"].items():
        values = b["samples"][key] - first
        require(np.isfinite(values).all() and len(values) == 120, "Invalid " + key)
        require((values[a["performance"]["seals"]] == 0).all(), "Changed full seal")
        frame = int(abs(values).argmax())
        delta[key] = dict(frame=frame, change=values[frame])
    return delta


def compare_motion(a, b):
    shifts = dict(round=TRIAL.round_ms, wide=TRIAL.wide_ms)
    require(a["offsetsMs"] is None and b["offsetsMs"] == shifts, "Wrong timing variants")
    require(not a["shortVowels"] and not b["shortVowels"], "Unexpected short vowel trial")
    delta = paired_deltas(a, b, "fixedProgramSha256")
    require(delta["round"]["change"] and delta["wide"]["change"], "Timing probe has no effect")
    return delta


def compare_vowel(a, b):
    """Control the follow-up separately from the round/wide experiment."""
    require(a["offsetsMs"] is None and b["offsetsMs"] is None, "Unexpected lead adjustment")
    require(not a["shortVowels"] and b["shortVowels"], "Wrong short vowel variants")
    delta = paired_deltas(a, b, "fixedDirectionSha256")
    require(len(a["singleExposure"]) == 1 and not b["singleExposure"], "Expected one exposure to resolve")
    i, = a["singleExposure"]
    before, after = a["samples"], b["samples"]
    visible = after["crownsPx"][i:i + 2]
    require(len(visible) == 2 and 0 < visible.min() <= visible.max() < before["crownsPx"][i],
            "Expected two smaller crown exposures")
    for key, values in before.items():
        changed = set(np.flatnonzero(abs(values - after[key]) > 1e-7))
        require(changed <= {i, i + 1}, f"Changed {key} outside the short vowel")
    return delta


def matrix(rows):
    """Match each actor across recordings, and the identical recordings across actors."""
    keys = list(product(("mira", "ines"), ("studio", "phone"), LINES))
    require(set(rows) == set(keys), "Incomplete timing matrix")
    for (actor, lens, line), row in rows.items():
        require((row["performer"], row["camera"], row["line"]) == (actor, lens, LINES[line]["line"]),
                "Wrong take for the comparison")
        require(bool(row["glance"]) == (line == "pause"), "Unexpected glance")
    for (one, x), (two, y) in combinations(rows.items(), 2):
        if one[0] == two[0]:
            key = "postRigNeutralSha256"
            require(x["geometry"][key] == y["geometry"][key], "Neutral shape changed")
            if one[1] == two[1]:
                compare(x, y)
            else:
                changed = {m for m in x["models"] if x["models"][m] != y["models"][m]}
                require(changed == {"eyes"} and x["guidesSha256"] == y["guidesSha256"],
                        "Camera must refit only the eyes")
        else:
            require(x["models"]["face"] != y["models"]["face"], "Repeated face")
        if one[2] == two[2]:
            require(x["stereoPcmSha256"] == y["stereoPcmSha256"]
                    and x["alignmentSha256"] == y["alignmentSha256"], "Changed recording")


def comparison(images, indices, label, *, short_vowels=False):
    palette = np.array([
        [12, 21, 31], [177, 121, 99], [56, 28, 38], [152, 65, 71],
        [215, 100, 107], [248, 239, 219], [205, 191, 172],
    ], np.uint8)
    out = Image.new("RGB", (2 * 288, 30 + 94 * len(indices)), "#111923")
    pen = ImageDraw.Draw(out)
    pen.text((6, 8), label + "  |  original", fill="white")
    heading = f"round +{TRIAL.round_ms} ms, wide +{TRIAL.wide_ms} ms"
    pen.text((294, 8), "two-frame vowel" if short_vowels else heading, fill="white")
    for j, frame in enumerate(indices):
        y = 30 + j * 94
        for k, side in enumerate(images):
            mask = side[frame]
            tile = Image.fromarray(palette[mask[48:122]])
            out.paste(tile, (k * 288, y + 17))
            count = np.count_nonzero(mask >= UPPER)
            pen.text((6 + k * 288, y), f"frame {frame}   |   {count} crown samples", fill="#adc9d1")
    return out


def check_portrait(out, identity, before, after):
    """Compare two existing calibrated readings of the bilabial fixture."""
    a, left = summarize(before / "project", before / "motion.bin", identity)
    b, right = summarize(after / "project", after / "motion.bin", identity)
    require(a["identity"] == b["identity"] and a["line"] == LINES["bilabials"]["line"],
            "Wrong identity or recording")
    require(a["labiodental"] and a["labiodental"] == b["labiodental"], "Unmatched F/V calibration")
    change = compare_vowel(a, b)
    i, = a["singleExposure"]
    holds = a["performance"]["labiodentalFrames"]
    require(holds and holds == b["performance"]["labiodentalFrames"], "Unexpected F/V frames")
    indices = [*range(max(0, i - 1), min(i + 3, 120)), holds[len(holds) // 2]]
    label = f'{a["identity"]["id"]}, {a["camera"]}, calibrated F'
    out.mkdir(parents=True)
    comparison((left, right), indices, label, short_vowels=True).save(out / "vowel.png")
    write(out / "results.json", dict(schema="presenter.short-vowel/1", samplingGrid=SIZE,
                                     original=a, shortTrial=b, shortDelta=change))


def check(out, *, short_vowels=False):
    out.mkdir(parents=True)
    rows, pairs = {}, []
    with TemporaryDirectory(dir=out) as temp:
        base = Path(temp)
        for label, kwargs in LINES.items():
            generate(base / label, **kwargs)
        for actor, camera, line in product(("mira", "ines"), ("studio", "phone"), LINES):
            tag = "-".join((actor, camera, line))
            args = base, base / line, actor, camera
            a, original = run_take(*args)
            b, trial = run_take(*args, trial=True)
            change = compare_motion(a, b)
            rows[actor, camera, line] = a
            peaks = [change[k]["frame"] for k in ("round", "wide", "crownsPx")]
            indices = sorted(set(a["singleExposure"] + peaks))
            comparison((original, trial), indices, tag).save(out / (tag + ".png"))
            pair = dict(id=tag, original=a, trial=b, peakDelta=change)
            summary = dict(id=tag, peakDelta=change, singleExposure=a["singleExposure"])
            if short_vowels and line == "bilabials":
                c, extra = run_take(*args, short_vowels=True)
                delta = compare_vowel(a, c)
                i, = a["singleExposure"]
                around = range(max(0, i - 1), min(i + 3, 120))
                chart = comparison((original, extra), around, tag, short_vowels=True)
                chart.save(out / (tag + "-vowel.png"))
                pair.update(shortTrial=c, shortDelta=delta)
                summary.update(shortDelta=delta)
            write(out / (tag + ".json"), pair)
            pairs.append(summary)
            peak = change["gapMm"]["change"]
            print(tag, f"peak gap change {peak:+.3f} mm", a["singleExposure"], flush=True)
    matrix(rows)
    write(out / "results.json", dict(schema="presenter.lip-timing/1", samplingGrid=SIZE, pairs=pairs))


def write(path, data):
    path.write_text(json.dumps(convert(data), allow_nan=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="New directory for pair reports and visibility charts")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--short-vowels", action="store_true", help="Also compare four two-frame vowels")
    mode.add_argument("--portrait-pair", type=Path, nargs=3, metavar=("IDENTITY", "BEFORE", "AFTER"),
                      help="Compare two read.py takes with motion.bin in place of the stock matrix")
    args = parser.parse_args()
    try:
        if args.portrait_pair:
            check_portrait(args.output, *args.portrait_pair)
        else:
            check(args.output, short_vowels=args.short_vowels)
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        parser.exit(1, f"{error}\n")
