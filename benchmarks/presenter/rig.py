"""Bake the static presenter rig independently of any line, motion or recording."""

from hashlib import sha256

from affect import split_smile
from brows import brows
from cast import CAMERAS, CAST, INES
from complexion import face
from costume import costume
from eyes import eyes
from hair import hair
from wave_hair import hair as waves
from jacket import jacket
from head import SOURCE, neutral, expressions
from meshfile import glb
from oral import oral
from native_shade import native_shade
from inhale import add_inhale
from write_guides import write_guides


def template(
    performer,
    performance,
    *,
    refine=False,
    structure=False,
    proportions=False,
    mandible=False,
    nasal_shape=False,
    alar_roll=False,
    smile_shape=False,
    sockets=False,
    chin_shape=False,
    incisor_contours=False,
    portrait_map=False,
    independent_cheeks=False
):
    actor = CAST[performer]
    if refine:
        performance["refine"] = True
    if portrait_map:
        performance["portraitMap"] = True
    head = neutral(actor=actor, refine=refine)
    proportions = proportions or mandible
    if structure or proportions:
        from structure import sculpt

        head = sculpt(head, SOURCE, performer)
        performance["structure"] = True
    if proportions:
        from proportions import sculpt as balance

        head = balance(head, SOURCE, performer)
        performance["proportions"] = True
    if mandible:
        from mandible import sculpt as soften_jaw

        head = soften_jaw(head, SOURCE, performer)
        performance["mandible"] = True
    if nasal_shape or alar_roll:
        from nasal_shape import sculpt as shape_nose

        head = shape_nose(head, SOURCE, performer)
        performance["nasalShape"] = True
    if incisor_contours:
        performance["incisorContours"] = True
    poses = expressions(head)
    if smile_shape:
        from smile_shape import sculpt as shape_smile

        poses = shape_smile(head, poses, SOURCE, performer)
        performance["smileShape"] = True
    if sockets:
        from sockets import fit as fit_sockets

        head, poses = fit_sockets(head, poses, SOURCE, performer)
        performance["sockets"] = True
    if chin_shape:
        from chin_shape import fit as fit_chin

        head, poses = fit_chin(head, poses, SOURCE, performer)
        performance["chinShape"] = True
    if independent_cheeks:
        performance["independentCheeks"] = True
        poses = split_smile(head, poses, SOURCE)
    if alar_roll:
        from alar_roll import fit as round_rims

        head, poses = round_rims(head, poses, SOURCE, performer)
        performance["alarRoll"] = True
    return head, poses


def assemble(head, poses, performer, camera, performance, *, portrait=None, incisal_wear=False):
    actor = portrait.actor if portrait else CAST[performer]
    lens = CAMERAS[camera]
    lift = "cheek" if "cheek" in poses else "smile"
    refine = performance.get("refine", False)
    sockets = performance.get("sockets", False)
    portrait_map = performance.get("portraitMap", False)
    alar_roll = performance.get("alarRoll", False)
    incisor_contours = performance.get("incisorContours", False)
    mandible = performance.get("mandible", False)
    proportions = performance.get("proportions", False)
    native_mouth = performance.get("nativeShade", {}).get("mouth", False)
    native_eyes = performance.get("nativeShade", {}).get("eyes", False)
    spread = 0
    if actor == INES:
        clothes = jacket(head, SOURCE["neck"], actor.skin)
    else:
        yarn = portrait.sweater if portrait else "mulberry"
        crew = portrait.crew.copy() if portrait and portrait.crew is not None else None
        if crew is not None:
            spread = crew.pop("neckSpreadMm", 0)
        clothes = costume(
            head, SOURCE["neck"], actor.skin, yarn=yarn, crew=crew is not None, **(crew or {})
        )
    kits = dict(
        face=face(
            head,
            poses,
            actor=actor,
            tissue=refine,
            portrait_map=portrait_map,
            alar_roll=alar_roll,
            painted_brow=portrait is None,
        ),
        eyes=eyes(
            head, poses["blink"], poses[lift], actor=actor, camera=lens.eye, lift=lift, sockets=sockets,
            pivots=performance.get("eyePivotLiftMm", (0, 0)),
            soft_glints=performance.get("softGlints", False),
            iris_scale=performance.get("irisScale", 1.0),
        ),
        oral=oral(head, poses, incisor_contours=incisor_contours, incisal_wear=incisal_wear),
        hair=portrait.hair(head) if portrait else (waves(head) if actor == INES else hair(head)),
        brows=portrait.brows(head, poses["brow"]) if portrait else brows(head, poses["brow"], actor=actor),
        outfit=add_inhale(clothes),
    )
    if proportions:
        from proportions import fit_neck
        from mandible import neck

        for key in ("face", "outfit"):
            if mandible:
                kits[key] = [neck(part) for part in kits[key]]
            kits[key] = fit_neck(kits[key], performer)
    if spread:
        from portrait.neckline import adjust

        for key in ("face", "outfit"):
            kits[key] = [adjust(part, spread) for part in kits[key]]
    if portrait is not None:
        portrait.paint(kits["face"][0])
    if native_mouth or native_eyes:
        kits = native_shade(head, kits, mouth=native_mouth, eyes=native_eyes)

    return kits


def publish(out, kits, performer, performance, *, native_hair=False, root_skin=None):
    actor = CAST[performer]
    files = {}
    for key, parts in kits.items():
        if native_hair and key == "hair":
            from native_hair import native_hair as style

            # Publish the lightweight surface only. The strand groom uses
            # the original topology in kits, including its guide indices.
            parts = style(parts, kits["face"][0], bob=actor == INES, root_skin=root_skin)
            performance["nativeHair"] = True
        model = glb(parts)
        (out / (key + ".glb")).write_bytes(model)
        files[key] = dict(
            triangles=sum(len(p["triangles"]) for p in parts),
            bytes=len(model),
            sha256=sha256(model).hexdigest(),
        )
    write_guides(out / "guides.npz", kits["hair"])
    return files
