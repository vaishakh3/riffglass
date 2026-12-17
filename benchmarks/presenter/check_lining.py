"""Check generated speech mixtures on the fitted mouth lining, before skinning and at display starts."""

from functools import lru_cache
import re

import numpy as np

import direct
from head import SOURCE
from portrait.fit import _safe_blend
import rig
import timing
from timing import require


KEYS = direct.MOUTH


@lru_cache(maxsize=1)
def reference():
    """Match the pose basis, corner order and length units in the exported Mouth primitive."""
    rest, targets = rig.template(
        "mira",
        {},
        refine=True,
        mandible=True,
        nasal_shape=True,
        alar_roll=True,
        smile_shape=True,
        sockets=True,
        chin_shape=True,
        incisor_contours=True,
        portrait_map=True,
        independent_cheeks=True,
    )
    faces = SOURCE["regions"]["mouth"]
    cells = [SOURCE["f"][i] for i in faces]
    order = {p: i for i, p in enumerate(dict.fromkeys(tuple(v) for q in cells for v in q))}
    q = np.array([[order[tuple(v)] for v in cell] for cell in cells])
    tri = q[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
    data = np.array([[shape[i] for i, _ in order] for shape in (rest, *(targets[k] for k in KEYS))]) * 0.1
    data[1:] -= data[0]
    return tri, data


def timeline(curves):
    """The union of the five key lists partitions every additive linear track."""
    columns = []
    for name in KEYS:
        knots = np.asarray(curves[name], dtype=float)
        require(
            knots.ndim == 2 and knots.shape[1] == 2 and 2 <= len(knots) <= 128,
            "Expected 2 through 128 keys per mouth channel",
        )
        t, w = knots.T
        require(
            np.isfinite(knots).all() and t[0] == 0 and t[-1] == 5 and (np.diff(t) > 0).all(),
            "Expected sorted keys over exactly five seconds",
        )
        maximum = 1.2 if name == "smile" else 1
        require((w >= 0).all() and (w <= maximum).all(), f"Out of range mouth track {name}")
        columns.append((t, w))
    times = np.unique(np.concatenate([t for t, _ in columns]))
    return times, np.stack([np.interp(times, t, w) for t, w in columns], axis=1)


def deform(basis, controls):
    return basis[0] + np.einsum("ij,jkl->ikl", controls, basis[1:])


def prove(times, donor, actor, tri):
    """Check continuous time, including intervals shorter than one output frame."""
    for i in range(len(times) - 1):
        before = donor[i : i + 2, tri]
        after = actor[i : i + 2, tri]
        if not _safe_blend(before, after, 0.25):
            raise ValueError(f"Uncertified lining between {times[i]:.6f}s and {times[i+1]:.6f}s")
    return len(times) - 1


def sampled(donor, actor, tri):
    def normal(xyz):
        a, b, c = xyz[:, tri].transpose(2, 0, 1, 3)
        return np.cross(b - a, c - a)

    base = normal(donor)
    area = (base * base).sum(-1)
    require(np.isfinite(area).all() and (area > 0).all(), "Invalid donor lining")
    ratio = (base * normal(actor)).sum(-1) / area
    require(np.isfinite(ratio).all(), "Nonfinite lining deformation")
    low = np.unravel_index(int(ratio.argmin()), ratio.shape)
    high = np.unravel_index(int(ratio.argmax()), ratio.shape)
    require(ratio[low] >= 0.25 and ratio[high] <= 3, f"Unsafe sampled lining at {low} or {high}")
    return dict(
        minRatio=float(ratio[low]),
        maxRatio=float(ratio[high]),
        minFrame=int(low[0]),
        minTriangle=int(low[1]),
        maxFrame=int(high[0]),
        maxTriangle=int(high[1]),
    )


def bindings(code, shot):
    """Reject changes to generated playback, skinning or interpolation in a lining audit."""
    cues = {
        name: [(0, 0), (5, 0)]
        for name in (*KEYS, *direct.HEAD, "brow", "blink", "up", "look", "breath", "cheek")
    }
    expected = direct.direct(cues, lip=shot.lip, blade=shot.blade)
    # Reuse the source writer. Check the constant code around the variable tracks,
    # including the exact neck field in both axes and the face's playback clock.
    for start, end in (
        ("const miraOrigin =", "const miraRigid ="),
        ("fn miraTurn(", "const bodyRoot ="),
        ("fn miraMouth(", "const browsRig ="),
        ("const presenterFace =", "const presenterBrows ="),
    ):
        require(
            code.count(start) == code.count(end) == 1
            and code.partition(start)[2].partition(end)[0]
            == expected.partition(start)[2].partition(end)[0],
            "Expected the generated face binding at " + start,
        )
    require(code.count('input faceBase: Mesh = meshFile("face.glb")\n') == 1, "Unexpected face input")
    # timing.key_rows also reads legacy keys. Only the two linear, numeric
    # call forms emitted by direct._shape are valid for this certificate.
    for name in KEYS:
        key = f"mira{name.title()}Keys"
        fn = "miraSmile" if name == "smile" else "shapeKey"
        row = rf"{fn}\({timing.NUMBER}ms, {timing.NUMBER}\)"
        raw = timing.string_keys(code, key)
        require(
            code.count("const " + key + " = [") == 1
            and ("const " + key + " = [" + raw + "]\n") in code
            and re.fullmatch(rf"\s*{row}(?:,\s*{row})*\s*", raw) is not None,
            "Expected generated linear keys in " + key,
        )


def world_samples(basis, shot, world):
    """Sample actual displayed positions, including the neck blend, lip pitch and body lift."""
    rest, *morphs = basis
    deltas = dict(zip(KEYS, morphs, strict=True))
    return np.stack(
        [world(rest, deltas, "face", shot, frame, "Mouth") for frame in range(len(timing.TIME))]
    )


def check(code, shot, part, world):
    """Use the checked GLB and calibrated shot from validate_portrait.audit."""
    bindings(code, shot)
    tri, template = reference()
    base, actual, deltas = part
    require(set(deltas) == set(KEYS), "Unexpected lining targets")
    require(np.array_equal(tri, actual), "Unexpected lining topology")
    fitted = np.array([base, *(deltas[k] for k in KEYS)], dtype=float)
    require(fitted.shape == template.shape and np.isfinite(fitted).all(), "Invalid lining geometry")
    times, weights = timeline(shot.face_curves)
    intervals = prove(times, deform(template, weights), deform(fitted, weights), tri)
    return dict(
        triangles=len(tri),
        preSkinIntervals=intervals,
        displaySamples=len(timing.TIME),
        lipJoint=shot.lip is not None,
        afterSkin=sampled(world_samples(template, shot, world), world_samples(fitted, shot, world), tri),
    )
