"""Measure neutral lower-lid colour against the original fitted portrait."""

import argparse
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import map_coordinates

from likeness import MIB, asset, check, digest, filmcheck, frame, source
from meshfile import linear
from portrait.eyelid import _scan


def _lab(rgb):
    # D65 white. Preserve subpixel values through sRGB conversion.
    xyz = linear(rgb) @ np.array([[0.4124564, 0.2126729, 0.0193339],
                                  [0.3575761, 0.7151522, 0.1191920],
                                  [0.1804375, 0.0721750, 0.9503041]])
    xyz /= [0.95047, 1, 1.08883]
    d = 6 / 29
    x, y, z = np.where(xyz > d**3, np.cbrt(xyz), xyz / (3 * d**2) + 4 / 29).T
    return np.stack([116 * y - 16, 500 * (x - y), 200 * (y - z)], axis=1)


def _measure(images, contours, camera):
    h, w = images[1].shape[:2]
    ih, iw = images[0].shape[:2]
    step = ih // h
    check(step and (ih, iw) == (h * step, w * step), "Use an integer reduction of the original")
    reference = images[0].reshape(h, step, w, step, 3).mean((1, 3))
    check(camera["f"] > 0 and camera["t"][2] < 0, "Invalid portrait camera")
    scale = camera["f"] / -camera["t"][2]
    grids = []
    for side, eye in zip((-1, 1), contours, strict=True):
        arc = _scan(eye, scale, side, np.linspace(0.075, 0.925, 69))
        check(arc is not None, "Expected a clear fitted lower contour in each eye")
        x, _, y = arc
        y = y + np.arange(-10, 8)[:, None] * (scale / 8)
        grids.append(np.stack(np.broadcast_arrays(y, x)).reshape(2, -1))
    coords = (np.concatenate(grids, axis=1) + 0.5) / step - 0.5
    check(np.all((coords >= 0) & (coords < [[h - 1], [w - 1]])), "Clipped lower contour")

    def sample(image):
        return np.stack([map_coordinates(c, coords, order=1, output=float)
                         for c in image.transpose(2, 0, 1)], axis=1)

    target = sample(reference)
    target_lab = _lab(target)
    scores = []
    for image in images[1:]:
        rgb = sample(image)
        y = (rgb - target) @ [0.2126, 0.7152, 0.0722]
        error = np.linalg.norm(_lab(rgb) - target_lab, axis=1)
        scores.append(dict(lumaMAE=float(abs(y).mean()), meanDeltaE76=float(error.mean())))
    return scores


def compare(photo, landmarks, identity, control, trial, allow_script=()):
    rgb, meta, ann = source.load(photo, landmarks)
    images = [rgb]
    fit = source.read_bytes(identity / "fit.json", 2 * MIB)
    reports, recipes, scripts = [], [], []
    for folder in (control, trial):
        body = source.read_bytes(folder / "render.json", 2 * MIB)
        recipe = source.decode(body)
        view, options = recipe["inspection"], recipe["settings"]
        ref = view["identity"]
        info = asset.manifest(identity, ref["id"])
        check(recipe["version"] == "riffglass.portrait-inspection/v1"
              and info["sha256"] == ref["sha256"] and info["source"] == meta
              and view["fitSha256"] == digest(fit)
              and source.decode(fit)["sourceCamera"] == info["sourceCamera"]
              and view["sourceCamera"] == info["sourceCamera"]
              and view["sourceSize"] == [meta["width"], meta["height"]]
              and view["smooth"] is True and view["poses"][0] == "neutral" and view["targets"][0] == []
              and options["pitch"] == options["yaw"] == 0
              and options.get("lid_fit") is True and options.get("portrait_surface") is True,
              "Expected a matching, level, smoothed neutral inspection and original annotations")
        pixels, _, checksum = frame(folder, body, recipe, meta)
        images.append(pixels)
        reports.append(dict(recipe=digest(body), frame=checksum))
        scripts.append(recipe.pop("scripts"))
        check(filmcheck.valid_hash(recipe["capture"]) and scripts[-1]
              and all(map(filmcheck.valid_hash, scripts[-1].values())),
              "Invalid capture or script digest")
        recipes.append(recipe)

    a, b = scripts
    changed = sorted(k for k in a.keys() | b.keys() if a.get(k) != b.get(k))
    expected = {"lid_follow.py", "look.py", "orbit.py", "render_log.py", "tear_trough.py"}
    check(a.keys() == b.keys() and changed == sorted(allow_script) and set(changed) <= expected,
          f"Review the changed renderer scripts {changed} before comparing historical runs")
    base, test = recipes
    changes = [k for k in ("round_rim", "waterline_tint") if k not in base["settings"]
               and test["settings"].get(k) is True]
    check(len(changes) == 1, "Enable only --round-rim or --waterline-tint in the trial")
    test["settings"].pop(changes[0])
    check(test == base, "Match the capture, source camera, lighting, settings and filter")
    for report, scores in zip(reports, _measure(images, ann["contours"]["eyes"], info["sourceCamera"])):
        report.update(scores)
    return dict(schema="presenter.margins/1", identity=info["sha256"], source=meta["sha256"],
                change=changes[0], changedScripts=changed, control=reports[0], trial=reports[1])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("photo", "landmarks", "identity", "control", "trial"):
        parser.add_argument(arg, type=Path)
    parser.add_argument("--allow-script", action="append", default=[], help="name each changed script")
    try:
        print(json.dumps(compare(**vars(parser.parse_args())), allow_nan=False, indent=2))
    except (AttributeError, IndexError, KeyError, OSError, TypeError, ValueError) as error:
        parser.error(str(error))
