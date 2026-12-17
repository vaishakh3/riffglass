"""The recording setup and two original adult characters for the portrait example."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Performer:
    skin: str
    arch: float
    thickness: float
    brow_rgb: tuple
    iris_edge: tuple
    iris_inner: tuple
    seed: int
    line: str | None


MIRA = Performer("#af7154", 0.036, 0.032, (58, 36, 26), (67.0, 58.0, 45.0), (97.0, 67.0, 44.0), 324, None)
INES = Performer(
    "#86503b",
    0.014,
    0.036,
    (43, 27, 20),
    (48.0, 37.0, 33.0),
    (79.0, 48.0, 32.0),
    1489,
    "Be honest. Would you keep this take, or try one more?",
)
CAST = {"mira": MIRA, "ines": INES}
YARNS = ("mulberry", "teal", "forest", "slate")


# The two offsets are in mm, ordered by the subject's right and left.
MAX_EYE_LIFT_MM = 1.32


def eye_lifts(identity):
    """Recover the optional calibrated pivots. Legacy rigs use their unshifted sockets."""
    if not isinstance(identity, dict):
        raise ValueError("Expected a portrait identity")
    values = identity.get("eyePivotLiftMm", [0.0, 0.0])
    if (
        not isinstance(values, list)
        or len(values) != 2
        or not all(type(x) in (int, float) and 0 <= x <= MAX_EYE_LIFT_MM for x in values)
    ):
        raise ValueError("Invalid portrait eye pivot calibration")
    return tuple(values)


# Conservative limits on the *visible* iris-to-globe ratio. Single-view
# depth errors can look like a change in iris diameter.
IRIS_RANGE = (0.91, 1.04)


def iris_scale(identity):
    """Shared corneal aperture and pigment scale. Keep stock and older bakes unchanged."""
    if not isinstance(identity, dict):
        raise ValueError("Expected a portrait identity")
    value = identity.get("irisScale", 1.0)
    if type(value) not in (int, float) or not IRIS_RANGE[0] <= value <= IRIS_RANGE[1]:
        raise ValueError("Invalid portrait iris scale")
    return value


# Each row spans one aperture, from the nasal to the temporal side.
FOLD_METHOD = "upper-lid-ridge/v1"
MIN_FOLD_MM, MAX_FOLD_MM = 1.75, 5.5


def lid_folds(identity):
    """Read calibrated upper folds from a cache or a performance. Preserve older rigs."""
    if not isinstance(identity, dict):
        raise ValueError("Expected a portrait identity")
    if "upperLidFold" not in identity:
        return None
    folds = identity["upperLidFold"]

    def pair(values):
        return isinstance(values, list) and len(values) == 2

    def valid(row):
        return (
            isinstance(row, list)
            and len(row) == 3
            and all(type(x) in (int, float) and MIN_FOLD_MM <= x <= MAX_FOLD_MM for x in row)
            and max(abs(row[i] - row[1]) for i in (0, 2)) <= 1
        )

    if (
        not isinstance(folds, dict)
        or set(folds) != {"method", "heightMm", "confidence"}
        or folds["method"] != FOLD_METHOD
        or not pair(folds["heightMm"])
        or not all(map(valid, folds["heightMm"]))
        or abs(folds["heightMm"][0][1] - folds["heightMm"][1][1]) > 1.75
        or not pair(folds["confidence"])
        or not all(type(x) in (int, float) and 0.45 <= x <= 1 for x in folds["confidence"])
    ):
        raise ValueError("Invalid portrait upper lid fold calibration")
    return folds


LOWER_CREASE = "lower-lid-trough/v1"


def lower_crease(identity):
    """Optional bilateral calibration. Distances run from nasal to temporal."""
    if not isinstance(identity, dict):
        raise ValueError("Expected a portrait identity")
    if "lowerLidCrease" not in identity:
        return None
    data = identity["lowerLidCrease"]

    def pair(values):
        return isinstance(values, list) and len(values) == 2

    def trace(row):
        return (
            isinstance(row, list)
            and len(row) == 5
            and all(type(x) in (int, float) and 3.375 <= x <= 8.75 for x in row)
            and all(abs(a - b) <= 1.75 for a, b in zip(row, row[1:]))
        )

    if (
        not isinstance(data, dict)
        or set(data) != {"method", "belowMm", "contrast"}
        or data["method"] != LOWER_CREASE
        or not pair(data["belowMm"])
        or not all(map(trace, data["belowMm"]))
        or abs(data["belowMm"][0][2] - data["belowMm"][1][2]) > 1.5
        or not pair(data["contrast"])
        or not all(type(v) in (int, float) and 0.0625 <= v <= 0.35 for v in data["contrast"])
    ):
        raise ValueError("Invalid lower lid crease calibration")
    return data


@dataclass(frozen=True)
class Camera:
    eye: tuple
    aim: tuple
    vertical: float

    def source(self):
        def point(coords):
            return "point3(" + ", ".join(f"{v:g}m" for v in coords) + ")"

        return f"const lens = perspective({point(self.eye)}, {point(self.aim)}, {self.vertical:g}deg)"


STUDIO = Camera((0.001, 0.741, 1.31), (0.0, 0.681, 0.079), 23.2)
PHONE = Camera((0.045, 0.753, 0.80), (0.0, 0.681, 0.079), 36.0)
CAMERAS = {"studio": STUDIO, "phone": PHONE}
