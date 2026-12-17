"""Write Mira's native Riffglass controls, rig and editable five-second performance."""

from bisect import bisect_right
from math import isfinite

MOUTH = ("open", "wide", "round", "seal", "smile")
HEAD = ("pitch", "yaw", "roll")


def _num(value):
    text = f"{value:.7f}".rstrip("0").rstrip(".")
    return "0" if text == "-0" else text


def _sample(keys, t):
    index = bisect_right(keys, t, key=lambda key: key[0])
    a, start = keys[index - 1]
    if a == t:
        return start
    b, end = keys[index]
    return start + (end - start) * (t - a) / (b - a)


def _list(entries):
    """Pack short keys together without splitting an expression."""
    lines, row = [], ""
    for item in entries:
        if row and len(row) + len(item) > 90:
            lines.append(row)
            row = ""
        row += (", " if row else "") + item
    lines.append(row)
    return "[\n    " + ",\n    ".join(lines) + "\n]"


def _times(*curves):
    return sorted({t for keys in curves for t, _ in keys})


def _head(cues):
    # The three channels of a joint share timestamps. Interpolating all
    # three at their union preserves the original linear curves.
    axes = [cues[k] for k in HEAD]
    times = _times(*axes)
    rows = [[_sample(keys, t) for keys in axes] for t in times]
    # An unusually dense alternate performance can have 384 disjoint keys.
    # Remove the least consequential point first, retaining the endpoints.
    while len(times) > 256:

        def error(i):
            mix = (times[i] - times[i - 1]) / (times[i + 1] - times[i - 1])
            return max(abs(b - (a + mix * (c - a))) for a, b, c in zip(*rows[i - 1 : i + 2]))

        drop = min(range(1, len(times) - 1), key=error)
        del times[drop], rows[drop]
    return _list(
        "miraTurn(" + _num(t * 1000) + "ms, " + ", ".join(_num(angle) + "deg" for angle in angles) + ")"
        for t, angles in zip(times, rows)
    )


def _shape(name, cues):
    if name in ("look", "up"):
        # Eye displacement is local to the head. Keep the original small
        # changes of fixation when the head sway control changes.
        axis, unit = ("yaw", -8) if name == "look" else ("pitch", 6)
        keys, head = cues[name], cues[axis]
        entries = (
            f"miraGaze({_num(t*1000)}ms, {_num(_sample(keys, t))}, {_num(_sample(head, t)/unit)})"
            for t in _times(keys, head)
        )
    else:
        key = "miraSmile" if name in ("smile", "cheek") else "shapeKey"
        entries = (f"{key}({_num(t*1000)}ms, {_num(v)})" for t, v in cues[name])
    return f"const mira{name.title()}Keys = " + _list(entries)


def direct(cues, *, inhale=False, lip=None, blade=None, native_shade=False):
    """Return declarations for six shared-origin GLBs, ready to use in a scene."""
    channels = (*MOUTH, "brow", "blink", "look", "up")
    face_cheek = ""
    eye_lift = "smile"
    if "cheek" in cues:
        channels += ("cheek",)
        face_cheek = '\n    .withShapeClip("line", "cheek", miraCheekKeys)'
        eye_lift = "cheek"
    for name in (*channels, *HEAD, "breath"):
        keys = cues[name]
        if (
            not 2 <= len(keys) <= 128
            or keys[0][0] != 0
            or keys[-1][0] != 5
            or not all(isfinite(v) for _, v in keys)
            or not all(a[0] < b[0] for a, b in zip(keys, keys[1:]))
        ):
            raise ValueError(f"Invalid {name} track")
    air = cues["breath"]
    values = [v for _, v in air]
    span = (max(values) - min(values)) or 1
    samples = [(t, _num((v - values[0]) / span)) for t, v in air]
    lift = _list(f"miraLift({_num(t * 1000)}ms, {v})" for t, v in samples)
    chest = ""
    if inhale:
        # The shape at weight one matches the maximum breath control.
        # Clavicle expansion leads the rise of the head by up to 65 ms.
        # Taper the lead at the ends to preserve both poses and key order.
        def ahead(t):
            return _num(1000 * (t - min(0.065, 0.25 * t, 0.25 * (5 - t))))

        keys = _list(f"shapeKey({ahead(t)}ms, {v} * (breathAmplitude / 0.003m))" for t, v in samples)
        chest = f'\n    .shaping("inhale", {keys})'
    turns = _head(cues)
    if lip is not None:
        from labiodental import declarations

        neck, motion, rig = declarations(lip, turns)
    else:
        neck = 'const miraNeck = skeleton([joint("base", miraOrigin), joint("head", miraPivot, parent = "base")])'
        motion = f"const miraMotion = jointMotion(5s, {turns}, loop = false)"
        rig = """    .withWeights([influence("base", miraHeadWeight.oneMinus()), influence("head", miraHeadWeight)])
    .withClip("line", miraMotion))"""
    oral = "const oralRig = miraMouth(miraHeadPart(oralBase))"
    if blade is not None:
        import tongue

        if lip is None:
            motion = f"const miraTurns = {turns}\nconst miraMotion = jointMotion(5s, miraTurns, loop = false)"
        oral = tongue.declaration(blade)
    # The broad panel reaches too far into the sockets and the mouth.
    # Keep the fill correction in the shot, after binding the original rigs.
    shade, eyes_mesh, oral_mesh = "", "eyesRig", "oralRig"
    if native_shade:
        eyes_mesh, oral_mesh = "shadedEyes", "shadedOral"
        shade = """
const shadedEyes = eyesRig
    .paintPart("EyeR", "#c8bfbb").paintPart("EyeL", "#c8bfbb")
    .vertexColors().material(roughness = 0.87)
const shadedOral = oralRig
    .paintPart("OralUpper", "#c3c3c3").paintPart("OralLower", "#dbdbdb")"""
    shapes = "\n\n".join(_shape(name, cues) for name in channels)
    return f"""// Mira's performance. The six meshes share one origin in metres.
input faceBase: Mesh = meshFile("face.glb")
input browsBase: Mesh = meshFile("brows.glb")
input eyesBase: Mesh = meshFile("eyes.glb")
input hairBase: Mesh = meshFile("hair.glb")
input oralBase: Mesh = meshFile("oral.glb")
input outfitBase: Mesh = meshFile("outfit.glb")

const headSway: Float = control(1.0, min = 0, max = 1.25, step = 0.05, label = "Head sway")
const smileAmount: Float = control(1.0, min = 0, max = 1.2, step = 0.05, label = "Smile amount")
const eyeContact: Float = control(1.0, min = 0, max = 1, step = 0.05, label = "Eye contact")
const breathAmplitude: Length = control(0.0014m, min = 0m, max = 0.003m, step = 0.0001m,
    label = "Breath amplitude", description = "Total vertical travel from exhale to inhale.")

// The neck follows the shoulders at its base. Keep the front of the chin
// attached to the head even when it sits below the top of the neck.
const miraOrigin = point3(0m, 0m, 0m)
const miraPivot = point3(0m, 0.69m, 0.032m)
const miraHeadWeight = fieldInput("y").smoothstep(0.626, 0.659)
    .max(fieldInput("z").smoothstep(0.076, 0.114))
{neck}
const miraRigid = skeleton([joint("head", miraPivot)])

fn miraTurn(t: Time, pitch: Angle, yaw: Angle, roll: Angle) -> JointKey {{
    return jointKey(t, "head", pitch * headSway, yaw * headSway, roll * headSway)
}}

fn miraLift(t: Time, amount: Float) -> PoseKey {{
    return poseKey(t, point3(0m, breathAmplitude * amount, 0m))
}}

fn miraSmile(t: Time, amount: Float) -> ShapeKey {{
    return shapeKey(t, amount * smileAmount)
}}

// At full eye contact the gaze compensates for the head turn.
// The second value in each gaze key contains that counter-rotation.
fn miraGaze(t: Time, amount: Float, correction: Float) -> ShapeKey {{
    return shapeKey(t, amount + (eyeContact * headSway - 1) * correction)
}}

const bodyRoot = group3d("body", miraOrigin).motion({lift})

// Time, pitch, yaw and roll. Hold the final pose after the line.
{motion}

// Positions between keys interpolate linearly. Keep all mouth and eye
// channels on the same clock so contact frames stay synchronized.
{shapes}

fn miraMouth(mesh: Mesh) -> Mesh {{
    return mesh.withShapeClip("line", "open", miraOpenKeys)
        .withShapeClip("line", "wide", miraWideKeys)
        .withShapeClip("line", "round", miraRoundKeys)
        .withShapeClip("line", "seal", miraSealKeys)
        .withShapeClip("line", "smile", miraSmileKeys)
}}

fn miraHeadPart(mesh: Mesh) -> Mesh {{
    return mesh.skinned(miraRigid).withClip("line", miraMotion)
}}

const faceRig = miraMouth(faceBase.skinned(miraNeck)
{rig}
    .withShapeClip("line", "brow", miraBrowKeys)
    .withShapeClip("line", "blink", miraBlinkKeys){face_cheek}
const browsRig = miraHeadPart(browsBase)
    .withShapeClip("line", "brow", miraBrowKeys)
const eyesRig = miraHeadPart(eyesBase)
    .withShapeClip("line", "look", miraLookKeys)
    .withShapeClip("line", "up", miraUpKeys)
    .withShapeClip("line", "{eye_lift}", mira{eye_lift.title()}Keys)
    .withShapeClip("line", "blink", miraBlinkKeys)
const hairRig = miraHeadPart(hairBase)
{oral}{shade}

const presenterFace = object3d("face", faceRig, miraOrigin, parent = "body").playing("line")
const presenterBrows = object3d("brows", browsRig, miraOrigin, parent = "body").playing("line")
const presenterEyes = object3d("eyes", {eyes_mesh}, miraOrigin, parent = "body").playing("line")
const presenterHair = object3d("hair", hairRig, miraOrigin, parent = "body").playing("line")
const presenterOral = object3d("oral", {oral_mesh}, miraOrigin, parent = "body").playing("line")
const presenterOutfit = object3d("outfit", outfitBase, miraOrigin, parent = "body"){chest}
"""
