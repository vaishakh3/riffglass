"""A bounded, manually annotated frontal portrait. Coordinates refer to the oriented image."""

from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import stat

import numpy as np
from PIL import Image, ImageCms, ImageOps

from cast import YARNS
from .fit import ANCHORS


def read_bytes(path, limit):
    # Symlinks and named pipes are inappropriate in a transferable cache.
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= limit:
        raise ValueError(f"Expected a regular file of 1 to {limit} bytes at {path}")
    with path.open("rb") as f:
        data = f.read(limit + 1)
    if len(data) != info.st_size:
        raise ValueError(f"File changed while reading {path}")
    return data


def _finite(text):
    number = float(text)
    if not np.isfinite(number):
        raise ValueError("Expected finite JSON numbers")
    return number


def _object(fields):
    out = dict(fields)
    if len(out) != len(fields):
        raise ValueError("Duplicate JSON key")
    return out


def decode(data):
    def reject(value):
        raise ValueError("Expected finite JSON numbers")

    try:
        return json.loads(
            data.decode("utf-8"), object_pairs_hook=_object, parse_constant=reject, parse_float=_finite
        )
    except RecursionError as exc:
        raise ValueError("Excessive JSON nesting") from exc


def check_name(name):
    if not isinstance(name, str) or not re.fullmatch(r"[a-z][a-z0-9-]{0,31}", name):
        raise ValueError("Use a lowercase identity ID of 1–32 ASCII letters, digits or hyphens")
    return name


def image(data):
    try:
        opened = Image.open(BytesIO(data), formats=["JPEG", "PNG", "WEBP"])
    except Image.DecompressionBombError as exc:
        raise ValueError("Use a still portrait up to 8 megapixels") from exc
    with opened as raw:
        if getattr(raw, "is_animated", False) or raw.width * raw.height > 8_000_000 or max(raw.size) > 6000:
            raise ValueError("Use one still portrait up to 8 megapixels, 6000 px per side")
        orientation = raw.getexif().get(274, 1)
        if type(orientation) != int or not 1 <= orientation <= 8:
            raise ValueError("Invalid EXIF orientation")
        profile = raw.info.get("icc_profile")
        if profile is not None and not 0 < len(profile) <= 1048576:
            raise ValueError("Expected a valid, bounded ICC profile")
        im = ImageOps.exif_transpose(raw)
        if "A" in im.getbands() or "transparency" in im.info:
            if im.convert("RGBA").getchannel("A").getextrema() != (255, 255):
                raise ValueError("Flatten the portrait onto an opaque background before fitting")
        if profile:
            try:
                im = ImageCms.profileToProfile(
                    im.convert("RGB"),
                    ImageCms.ImageCmsProfile(BytesIO(profile)),
                    ImageCms.createProfile("sRGB"),
                    outputMode="RGB",
                )
            except (ImageCms.PyCMSError, OSError, ValueError) as exc:
                raise ValueError("Convert this portrait to sRGB before fitting") from exc
        info = dict(
            format=raw.format,
            sourceSize=list(raw.size),
            orientation=orientation,
            width=im.width,
            height=im.height,
            iccSha256=sha256(profile).hexdigest() if profile else None,
            colour="sRGB" if profile else "assumed sRGB",
            sha256=sha256(data).hexdigest(),
        )
        return np.array(im.convert("RGB"), dtype=np.uint8), info


def crew_fit(ann):
    """Omission retains the high collar. Present values define the ribbed crew."""
    if "crew" not in ann:
        return None
    spec = ann["crew"]
    if not isinstance(spec, dict) or not spec.keys() <= {"rise", "band", "neckSpreadMm"}:
        raise ValueError("Expected crew with optional rise, band and neckSpreadMm")
    fit = {"rise": 0.0, "band": 0.0, **spec}
    spread = fit.get("neckSpreadMm", 0)
    if type(spread) not in (int, float) or not 0 <= spread <= 6:
        raise ValueError("Expected crew neckSpreadMm between 0 and 6")
    if any(type(fit[k]) not in (int, float) or not 0 <= fit[k] <= 1 for k in ("rise", "band")):
        raise ValueError("Expected crew rise and band between 0 and 1")
    return fit


def validate(ann, im):
    if (
        not isinstance(ann, dict)
        or ann.get("format") != "riffglass.portrait-points/v1"
        or ann.get("coordinates") != "oriented-pixel-centres"
    ):
        raise ValueError("Expected v1 landmarks in oriented pixel centres")
    check_name(ann.get("identity"))
    if ann.get("image") != {k: im[k] for k in ("width", "height", "sha256")}:
        raise ValueError(
            "Recheck the portrait dimensions, orientation and source SHA-256 against the annotations"
        )
    w, h = im["width"], im["height"]

    def number(v):
        return type(v) in (int, float) and abs(v) < 1e6

    def point(v):
        return (
            isinstance(v, list)
            and len(v) == 2
            and all(number(x) for x in v)
            and 0 <= v[0] <= w - 1
            and 0 <= v[1] <= h - 1
        )

    f = ann.get("focalPixels")
    if not number(f) or not 0.8 * max(w, h) <= f <= 10 * max(w, h):
        raise ValueError("Supply a plausible portrait lens prior in pixels, after crop and orientation")
    points = ann.get("points")
    if not isinstance(points, dict) or points.keys() != ANCHORS.keys():
        raise ValueError("Expected the landmarks in the v1 template, including evaluation points")
    for name, item in points.items():
        if (
            not isinstance(item, dict)
            or not point(item.get("xy"))
            or not number(item.get("confidence"))
            or not 0 <= item["confidence"] <= 1
            or type(item.get("visible")) != bool
            or item.get("set") not in ("fit", "hold")
        ):
            raise ValueError("Check coordinates, visibility, confidence and set for " + name)
    fit = {name for name, i in points.items() if i["visible"] and i["confidence"] > 0 and i["set"] == "fit"}
    if (
        len(fit) < 12
        or not {
            "leftInnerEye",
            "rightInnerEye",
            "rightOuterEye",
            "leftOuterEye",
            "rightCorner",
            "leftCorner",
            "tip",
            "seam",
        }
        <= fit
    ):
        raise ValueError(
            "Use a frontal portrait with visible eye corners, nose, mouth and at least 12 fit points"
        )
    contours = ann.get("contours")
    if not isinstance(contours, dict):
        raise ValueError("Missing facial contours")

    def valid_path(path, n):
        return isinstance(path, list) and n <= len(path) <= 256 and all(point(v) for v in path)

    for key in ("brows", "eyes", "nostrils"):
        pair = contours.get(key)
        if (
            not isinstance(pair, list)
            or len(pair) != 2
            or not all(valid_path(poly, 5 if key == "brows" else 3) for poly in pair)
        ):
            raise ValueError("Draw two separate in-frame polygons for " + key)
    for key, n in (("seam", 2), ("hairline", 4), ("lips", 5), ("outline", 12), ("iris", 2)):
        if not valid_path(contours.get(key), n):
            raise ValueError("Check the annotated " + key)
    if "nose" in contours and not valid_path(contours["nose"], 2):
        raise ValueError("Check the annotated nose")
    for name in ("brows", "eyes", "nostrils", "lips", "outline"):
        polygons = contours[name] if name in ("brows", "eyes", "nostrils") else [contours[name]]
        for polygon in polygons:
            x, y = np.asarray(polygon, float).T
            area = 0.5 * abs(x @ np.roll(y, 1) - y @ np.roll(x, 1))
            if area < 2:
                raise ValueError("Expected a nondegenerate polygon for " + name)
    if np.ptp(np.asarray(contours["seam"])[:, 0]) < 4:
        raise ValueError("Expected a visible mouth seam")
    line = contours["hairline"]
    path = contours["outline"]
    if (
        path[: len(line)] != line
        or len(path) - len(line) < 8
        or line[0][0] >= line[-1][0]
        or len(contours["iris"]) != 2
    ):
        raise ValueError(
            "Trace the hairline from image left to right, then the jaw clockwise to image left"
        )
    jaw = np.asarray(path[len(line) :])
    floor = int(np.argmax(jaw[:, 1]))
    # Each cheek contributes both fit and evaluation probes. A flat chin
    # trace or a truncated side must not generate an empty diagnostic.
    if floor < 2 or len(jaw) - floor <= 2 or np.ptp(jaw[:, 1]) < 16:
        raise ValueError("Trace both cheeks, jaw and chin")
    right, left = contours["iris"]
    pupil = left[0] - right[0]
    if pupil < 80 or abs(left[1] - right[1]) > 0.17 * pupil:
        raise ValueError("Use an upright portrait with at least 80 pixels between the eyes")
    eyes = [points[k]["xy"] for k in ("rightOuterEye", "rightInnerEye", "leftInnerEye", "leftOuterEye")]
    if not (
        eyes[0][0] < right[0] < eyes[1][0] < eyes[2][0] < left[0] < eyes[3][0]
        and max(right[1], left[1])
        < points["tip"]["xy"][1]
        < points["seam"]["xy"][1]
        < max(y for x, y in path)
    ):
        raise ValueError("Check left and right (subject's own sides), eye, nose and mouth positions")
    if not any(i["set"] == "hold" and i["visible"] and i["confidence"] > 0 for i in points.values()):
        raise ValueError("Reserve at least one visible landmark for evaluation")
    if "skin" in ann:
        if not isinstance(ann["skin"], str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", ann["skin"]):
            raise ValueError("Supply skin as a six-digit sRGB colour, e.g. #af7154")
        if "skinExposureEV" in ann:
            raise ValueError("Choose skin or skinExposureEV, not both")
    if "skinExposureEV" in ann and (not number(ann["skinExposureEV"]) or abs(ann["skinExposureEV"]) > 2):
        raise ValueError("Choose skinExposureEV between -2 and 2 stops")
    if ann.get("sweater", "mulberry") not in YARNS:
        raise ValueError("Choose a mulberry, forest, slate or teal sweater")
    crew_fit(ann)
    ann.setdefault("groom", "knot")
    if ann["groom"] not in ("knot", "coil", "textured", "ponytail", "loose-knot"):
        raise ValueError("Choose a knot, coil, textured, ponytail or loose-knot groom")
    return ann


def load(image_path, landmark_path):
    annotation = read_bytes(landmark_path, 131072)
    rgb, im = image(read_bytes(image_path, 32 * 1024 * 1024))
    ann = validate(decode(annotation), im)
    im["landmarksSha256"] = sha256(annotation).hexdigest()
    polygon = np.asarray(ann["contours"]["outline"])
    im["cropXYXY"] = [
        *np.floor(polygon.min(0)).astype(int).tolist(),
        *np.ceil(polygon.max(0) + 1).astype(int).tolist(),
    ]
    return rgb, im, ann
