"""Compare neutral upper lip bands to the same portrait under the fitted frontal lens."""

import argparse
from hashlib import sha256
import json
from pathlib import Path

import numpy as np

from portrait import source
from portrait.upper_vermilion import bands


def _front(folder, ann):
    raw = source.read_bytes(folder / "render.json", 262144)
    log = source.decode(raw)
    receipt = source.decode(source.read_bytes(folder / ".frames" / "0000.json", 4096))
    view, settings = log["inspection"], log["settings"]
    identity, photo = view["identity"], ann["image"]
    if (
        log.get("version") != "riffglass.portrait-inspection/v1"
        or identity["id"] != ann["identity"]
        or view["sourceSize"] != [photo["width"], photo["height"]]
        or view["poses"][0] != "neutral" or view["lightYaw"] != 0
        or settings["portrait_light"] != "front" or settings["yaw"] or settings["pitch"]
    ):
        raise ValueError("Expected frame zero of the same neutral portrait under the front key")
    pixels, info = source.image(source.read_bytes(folder / "0000.png", 32 * 1024 * 1024))
    if receipt["render"] != sha256(raw).hexdigest() or receipt["files"]["0000.png"] != info["sha256"]:
        raise ValueError("Frame or render recipe differs from its receipt")
    shape = list(pixels.shape[:2])
    if shape != [log["shot"]["height"], log["shot"]["width"]]:
        raise ValueError("Image dimensions differ from the source-view receipt")
    match = dict(
        lens=view["sourceCamera"], neutral=identity["neutralSha256"], smooth=view["smooth"],
        settings={k: v for k, v in settings.items() if k not in ("threads", "threads_mode")},
        size=shape, blender=log["blender"], scripts=log["scripts"],
    )
    return match, pixels, info["sha256"]


def _read(pixels, ann):
    photo = ann["image"]
    scale = (pixels.shape[1] / photo["width"], pixels.shape[0] / photo["height"])
    domain = bands(ann["contours"], pixels.shape[:2], scale=scale)
    if domain is None:
        raise ValueError("Need a measurable upper lip on both sides of the seam")
    box, _, masks = domain
    values = {}
    for name, mask in masks.items():
        if mask.sum() < 16:
            raise ValueError("Too few pixels for the " + name + " band")
        values[name] = np.median(pixels[box][mask], axis=0)
    return values


def compare(photo, landmarks, baseline, candidate):
    pixels, _, ann = source.load(photo, landmarks)
    target = _read(pixels, ann)
    match, before, a = _front(baseline, ann)
    after_match, after, b = _front(candidate, ann)
    if match != after_match:
        raise ValueError("Keep the same neutral mesh, lens, resolution, scripts and render settings")
    old, new = _read(before, ann), _read(after, ann)
    result = {}
    for name, rgb in target.items():
        result[name] = dict(
            sourceSrgb=rgb.tolist(), beforeSrgb=old[name].tolist(), afterSrgb=new[name].tolist(),
            beforeMAE=float(abs(old[name] - rgb).mean()), afterMAE=float(abs(new[name] - rgb).mean()),
        )
    return dict(
        identity=ann["identity"], beforeSha256=a, afterSha256=b, bands=result,
        measure="Absolute channel errors of band medians in sRGB code values",
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for name in ("photo", "landmarks", "baseline", "candidate"):
        cli.add_argument(name, type=Path)
    try:
        print(json.dumps(compare(**vars(cli.parse_args())), indent=2, allow_nan=False))
    except (OSError, KeyError, IndexError, TypeError, ValueError) as exc:
        cli.error(str(exc))
