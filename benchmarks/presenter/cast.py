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
