"""Offline reference for an editable Riffglass performance. Run inside Blender."""

import argparse
from functools import partial
import hashlib
import json
import math
from pathlib import Path
import sys
import time

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
sys.path[:0] = [str(HERE), str(HERE.parent)]

from bridge import Source, Bridge
from render_log import Frames, recipe, verify_models
from cast import CAMERAS, CAST, eye_lifts, iris_scale, lid_folds, lower_crease
import drape
import enamel
from filterlight import filter_directory, render_filtered
from inspect_views import examine
import source_view
import portrait_light
import jacket_shade
import jawline
import lashes
from skin_folds import Folds
import pores
from room import room
from shutter import render_exposed, validate_subject
import tearfilm_soft as cornea
from vellus import Vellus
from wave_motion import WaveMotion


def shader(name):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    base = tree.nodes.get("Principled BSDF")
    return mat, tree, base


def material(
    actor, part, info, maps, *, bob, density, finish=pores.finish, soft_limbus=False,
    mulberry=True, sweater=None, portrait=False, skin_signal=False, iris_ratio=1.0,
):
    """One independent shader per original named part."""
    mat, tree, bs = shader(actor + "." + part)
    link = tree.links.new

    def node(t):
        return tree.nodes.new("ShaderNode" + t)

    def setval(k, v):
        if isinstance(v, bpy.types.NodeSocket):
            link(v, bs.inputs[k])
        else:
            bs.inputs[k].default_value = v

    # These details are replacements for raster catchlights and wisp cards.
    if part.startswith(("EyeCatch", "EyeUpper", "EyeLower")) or (part == "HairWisps" and density):
        link(node("BsdfTransparent").outputs[0], tree.nodes.get("Material Output").inputs["Surface"])
        return mat

    def tex(slot):
        image = node("TexImage")
        image.image = maps[slot]
        image.interpolation = "Linear"
        if soft_limbus and slot == "texture" and part in ("EyeR", "EyeL"):
            from limbus import scatter

            return scatter(tree, image, iris_scale=iris_ratio)
        return image.outputs[0]

    def color_mult(a, b):
        mul = node("MixRGB")
        mul.blend_type = "MULTIPLY"
        mul.inputs[0].default_value = 1.0
        for i, v in enumerate((a, b)):
            if isinstance(v, bpy.types.NodeSocket):
                link(v, mul.inputs[1 + i])
            else:
                mul.inputs[1 + i].default_value = v
        return mul.outputs[0]

    pbr = info["pbrMetallicRoughness"]
    tone = tuple(pbr.get("baseColorFactor", [1.0, 1.0, 1.0, 1.0]))
    if "texture" in maps:
        tone = color_mult(tex("texture"), tone)
    if actor in ("hair", "outfit", "brows", "oral"):
        tint = node("VertexColor")
        tint.layer_name = "COLOR_0"
        tone = color_mult(tone, tint.outputs[0])
    if "normalMap" in maps:
        bump = node("NormalMap")
        bump.uv_map = "UVMap"
        bump.inputs["Strength"].default_value = info["normalTexture"].get("scale", 1.0)
        link(tex("normalMap"), bump.inputs["Color"])
        setval("Normal", bump.outputs[0])
    if "surfaceMap" in maps:
        separate = node("SeparateColor")
        link(tex("surfaceMap"), separate.inputs[0])
        setval("Roughness", separate.outputs["Green"])
    else:
        setval("Roughness", pbr.get("roughnessFactor", 0.55))
    setval("IOR", 1.45)
    if part in ("Face", "Neck", "OutfitNeck"):
        # Scale is in metres. Cross-channel transport softens the terminator,
        # while microgeometry and oil highlights stay at the air interface.
        bs.subsurface_method = "RANDOM_WALK"
        if part == "Face":
            bump.inputs["Strength"].default_value = 0.53 if portrait else 0.359
        setval("Subsurface Weight", 0.52)
        setval("Subsurface Radius", (1.0, 0.462, 0.269))
        setval("Subsurface Scale", 0.00222)
        setval("Specular IOR Level", 0.26 if portrait else 0.361)
        setval("Coat Weight", 0.036)
        setval("Coat Roughness", 0.23)
        setval("Sheen Weight", 0.024)
        setval("Sheen Roughness", 0.52)
        if part == "Face":
            if skin_signal:
                finish(tree, bs, bump.outputs[0], pigment=tone)
            else:
                finish(tree, bs, bump.outputs[0])
    elif actor == "outfit":
        tone = (
            jacket_shade.shade(tree, bs, part, tone)
            if bob
            else drape.shade(tree, bs, part, tone, mulberry=mulberry, sweater=sweater)
        )
    elif part in ("EyeR", "EyeL"):
        tone = cornea.shade(tree, bs, tone, portrait=portrait, iris_scale=iris_ratio)
    elif actor == "oral":
        tone = enamel.shade(tree, bs, part, tone, tongue_fill=0.041)
    elif actor == "brows" or actor == "eyes":
        setval("Specular IOR Level", 0.25)
        setval("Roughness", 0.62)
    elif actor == "hair":
        setval("Roughness", 0.63)
        setval("Specular IOR Level", 0.24)
    setval("Base Color", tone)
    return mat


def aim(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


def lamp(name, point, target, size, power, tint):
    light = bpy.data.lights.new(name, type="AREA")
    light.shape = "RECTANGLE"
    light.size, light.size_y = size
    light.color = tint
    light.energy = power
    obj = bpy.data.objects.new(name, light)
    bpy.context.collection.objects.link(obj)
    obj.location = point
    aim(obj, target)
    return obj


def box(name, pos, half, color, emission=0.0, radius=0.0):
    mat, _, bs = shader(name)
    bs.inputs["Base Color"].default_value = (*color, 1.0)
    bs.inputs["Roughness"].default_value = 0.79
    if emission:
        bs.inputs["Emission Color"].default_value = (*color, 1.0)
        bs.inputs["Emission Strength"].default_value = emission
    bpy.ops.mesh.primitive_cube_add(size=2.0, location=pos)
    obj = bpy.context.object
    obj.name = name
    obj.scale = half
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if radius:
        mod = obj.modifiers.new("Edges", "BEVEL")
        mod.width = radius
        mod.segments = 4
    obj.data.materials.append(mat)
    return obj


def studio(scene, bob):
    focus = (0.0, -0.093, 0.708)
    lamp("North window", (-0.67, -0.422, 1.036), focus, (0.976, 1.187), 21.66, (0.92, 0.949, 1.0))
    lamp("Bounce", (0.223, -0.75, 0.732), focus, (1.163, 1.118), 3.44, (1.0, 0.949, 0.916))
    lamp("Hair", (0.349, 0.254, 1.018), focus, (0.529, 0.654), 1.29, (1.0, 0.8, 0.645))
    lamp("Window rake", (-0.493, 0.16, 0.846), focus, (0.112, 0.70), 3.55, (0.90, 0.961, 1.0))
    room(scene, lamp, shader, box)
    scene.world = bpy.data.worlds.new("Skylight")
    scene.world.use_nodes = True
    sky = scene.world.node_tree.nodes.get("Background")
    sky.inputs["Color"].default_value = (0.56, 0.686, 0.82, 1.0)
    sky.inputs["Strength"].default_value = 0.169
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = 0.107 if bob else -0.16


def shoot(cfg, *, filter_lock=None):
    start = time.monotonic()
    take = json.loads((cfg.project / "performance.json").read_bytes())
    if take["performer"] not in CAST or take["camera"] not in CAMERAS:
        raise ValueError("Expected a presenter project from build.py")
    if cfg.portrait_surface and "identity" not in take:
        raise ValueError("--portrait-surface needs a baked portrait identity")
    if cfg.trough_balance and lower_crease(take["identity"]) is None:
        raise ValueError("--trough-balance needs a portrait with lowerLidCrease calibration")
    if cfg.portrait_hair and ("identity" not in take or take["performer"] != "mira"):
        raise ValueError("--portrait-hair needs a fitted portrait using the Mira rig")
    verify_models(cfg.project, take)
    bob = take["performer"] == "ines"
    if bob:
        from cycles_wave import build_hair
    else:
        from cycles_hair import build_hair
    stream = cfg.input.read_bytes()
    header = json.loads(stream.partition(b"\n")[0])
    seal = hashlib.sha256()
    for file in ("performance.json", "main.rg", "guides.npz"):
        seal.update((cfg.project / file).read_bytes())
    if seal.hexdigest() != header.get("take"):
        raise ValueError("Rebuild the capture with sample.mjs for this take")
    src = Source(stream)
    if src.frames != take["frames"] or src.fps != take["fps"] or not 0 < src.width * src.height <= 16777216:
        raise ValueError("Unexpected shot dimensions or duration")
    if cfg.source_view:
        src = source_view.Inspection(src, take, cfg)
    if not cfg.frames:
        cfg.frames = range(src.frames)
    if any(i < 0 or i >= src.frames for i in cfg.frames):
        raise ValueError("Choose frames from this shot")
    build = bpy.app.version_string + " " + bpy.app.build_hash.decode()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    job = recipe(
        cfg, stream, header, build,
        threads=scene.render.threads, threads_mode=scene.render.threads_mode,
    )
    if cfg.source_view:
        job = src.record(job)
    frames = Frames(cfg.folder, job, cfg.resume)
    todo = [i for i in dict.fromkeys(cfg.frames) if not frames.ready(i)]
    if len(todo) < len(cfg.frames):
        print("Reused or repeated", len(cfg.frames) - len(todo), flush=True)
    if not todo:
        return
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = cfg.samples
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 5
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 3
    scene.cycles.transparent_max_bounces = 10
    scene.cycles.sample_clamp_indirect = 5.0
    scene.cycles.use_animated_seed = False
    scene.cycles.seed = 2801
    scene.render.use_persistent_data = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 32
    skin = pores
    if cfg.detail:
        import hero_skin as skin
        from orbit import Orbit

    if cfg.skin_signal:
        layer = scene.view_layers[0].aovs.add()
        layer.name, layer.type = "SkinSignal", "COLOR"
    iris_ratio = iris_scale(take.get("identity", {}))
    mat = partial(
        material, iris_ratio=iris_ratio, skin_signal=cfg.skin_signal, bob=bob, density=cfg.density,
        finish=skin.finish, soft_limbus=cfg.soft_limbus,
        sweater=take.get("sweater", "mulberry"), portrait=cfg.portrait_surface,
    )
    if cfg.fabric:
        import fabric

        src = fabric.tailor(src)
    if cfg.neck_drape:
        import neck_drape

        src = neck_drape.tailor(src)
    rig = Bridge(
        src, mat, face_archive=HERE.parent / "source" / "portrait.json.gz",
        face_strength=0.0 if cfg.source_view and not cfg.source_smooth else 1.0,
    )
    if cfg.fabric:
        fabric.bind(rig)
    if cfg.neck_drape:
        neck_drape.bind(rig, balance=cfg.neck_balance)
    if cfg.detail:
        skin.bind(rig, seed=CAST[take["performer"]].seed)
    if cfg.portrait_surface:
        import ear_detail

        ear_detail.bind(rig)
    jawline.apply(rig)
    enamel.bind(rig, dentine=cfg.dentine, tongue_surface=cfg.tongue_surface)
    folds = Folds(rig)
    tissue = None
    if cfg.perfusion:
        from perfusion import Perfusion

        tissue = Perfusion(rig, seed=CAST[take["performer"]].seed)
    lips = None
    if cfg.lip_film:
        from lip_film import LipFilm

        lips = LipFilm(rig, seed=CAST[take["performer"]].seed, portrait=cfg.portrait_surface)
    finish = None
    if cfg.skin_finish:
        from skin_finish import SkinFinish

        finish = SkinFinish(rig, folds.relief, balanced=cfg.skin_balance)
    rig.camera.data.dof.use_dof = True
    rig.camera.data.dof.focus_distance = 0.678 if take["camera"] == "phone" else 1.18
    rig.camera.data.dof.aperture_fstop = cfg.fstop
    rig.camera.data.dof.aperture_blades = 9
    eye_lamp = lamp
    if cfg.portrait_light:
        eye_lamp = portrait_light.setup(scene, lamp, cfg.portrait_light)
    elif cfg.atelier:
        from atelier import studio as apartment

        eye_lamp = apartment(
            scene, bob, lamp, shader, box, window_light=cfg.window_light, fill=cfg.portrait_fill
        )
    else:
        studio(scene, bob)
    if cfg.source_view:
        src.configure(rig)
    if cfg.eye_glint:
        from eye_glint import Eyes
    else:
        Eyes = cornea.Eyes
    opening = None
    if cfg.pane_glint:
        from atelier import FROSTED

        opening = FROSTED
    eyes = Eyes(
        rig, eye_lamp, power=1.24, focus=cfg.detail, iris_light=cfg.iris_light, opening=opening,
        pivots=eye_lifts(take.get("identity", {})), portrait=cfg.portrait_surface, iris_scale=iris_ratio,
    )
    down = Vellus(rig, density=1.0)
    brow_fit = CAST[take["performer"]] if cfg.brow_fibres else None
    lash = lashes.Lashes(
        rig, eyes, brow_fit=brow_fit, sockets=take.get("sockets", False), lash_fan=cfg.lash_fan
    )
    if cfg.portrait_surface and not cfg.brow_fibres:
        import portrait_strands

        portrait_strands.apply(lash, src, detail=cfg.brow_detail)
    orbital = None
    if cfg.detail and (not cfg.source_view or cfg.source_smooth):
        creases = lid_folds(take.get("identity", {})) if cfg.lid_fit else None
        orbital = Orbit(
            rig, lash, down, take["performer"], folds=creases,
            portrait=cfg.portrait_surface and cfg.lid_fit,
            waterline=eyes.parts[0].data.materials[0] if cfg.waterline_tint else None,
            duct=eyes.duct[0].data.materials[0] if cfg.duct_balance else None,
            relief=folds.relief if cfg.trough_balance else None,
            trough=lower_crease(take["identity"]) if cfg.portrait_surface and cfg.lid_fit else None,
        )
    fibre = build_hair(cfg.project / "guides.npz", density=cfg.density, rig=rig) if cfg.density else None
    if fibre and cfg.detail:
        from groom import refine

        refine(fibre, rig, cfg.project / "guides.npz", bob=bob, density=cfg.density)
    if fibre and cfg.parting:
        from parting import comb

        comb(fibre, rig, cfg.project / "guides.npz", bob=bob)
    if fibre and cfg.fine_locks:
        from hair_locks import finish as finish_locks

        finish_locks(fibre, rig, cfg.project / "guides.npz", bob=bob)
    if fibre and cfg.hair_breakup:
        from hair_breakup import finish as finish_hair

        finish_hair(fibre, rig, bob=bob, weathering=float(cfg.weathering))
    if fibre and cfg.portrait_hair:
        import portrait_hair

        portrait_hair.fit(fibre, rig, cfg.project / "guides.npz", cfg.density, scene, crown=cfg.settle_crown)
    flex = WaveMotion(rig, fibre) if fibre and bob else None

    adjust = None
    if cfg.lid_follow or cfg.lid_fit:
        from lid_follow import LidFollow

        profile = "portrait" if "identity" in take else take["performer"]
        fit = profile if cfg.lid_fit else None
        adjust = LidFollow(
            src, eyes, rig.face_subdivision, fit=fit, source_fixate=cfg.source_fixate,
            round_rim=cfg.round_rim,
        )

    if cfg.specialize_skin:
        import skin_variants

        skin_variants.bind(rig, folds.relief, lips.film)

    def pose(index):
        snapshot = rig.apply(index, adjust=adjust)
        if orbital:
            orbital.apply(snapshot)
        folds.apply(snapshot)
        if tissue:
            tissue.apply(snapshot)
        if lips:
            lips.apply(snapshot)
        if finish:
            finish.apply(snapshot)
        if cfg.yaw or cfg.pitch:
            examine(rig, cfg.yaw, cfg.pitch)
        down.apply()
        eyes.apply()
        lash.apply()
        if flex:
            flex.apply(index)
        elif fibre:
            fibre.matrix_world = rig.attachment(blender_local=True)

    print("Scene ready", time.monotonic() - start, flush=True)
    scene.render.dither_intensity = 0
    output = dict(strength=cfg.filter, oidn=cfg.oidn, comparison=cfg.compare, guide_detail=cfg.guide_detail)
    if filter_lock is not None:
        output["filter_lock"] = filter_lock
    if cfg.subject_box:
        output.update(subject_box=cfg.subject_box, outer_samples=cfg.outer_samples)
    for index in todo:
        if cfg.phone_sensor:
            from phone_sensor import capture

            output["response"] = partial(capture, camera=rig.camera.data, index=index, fps=src.fps)
        t = time.monotonic()
        with frames.drawing(index) as path:
            scene.render.filepath = str(path)
            if cfg.taps > 1:
                render_exposed(scene, str(path), REPO, index, src.frames, pose, taps=cfg.taps, **output)
            elif cfg.filter or cfg.phone_sensor:
                pose(index)
                render_filtered(scene, str(path), REPO, **output)
            else:
                pose(index)
                bpy.ops.render.render(write_still=True)
        print("Drawn", index, time.monotonic() - t, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="sample.mjs capture")
    parser.add_argument("project", type=Path)
    parser.add_argument("folder", type=Path)
    parser.add_argument("frames", type=int, nargs="*", help="zero-based indices, default is the full film")
    parser.add_argument("--resume", action="store_true", help="reuse frames whose recipe and hashes match")
    parser.add_argument("--taps", type=int, choices=(1, 3, 4, 5), default=3)
    parser.add_argument("--samples", type=int, default=12, help="total camera paths per pixel")
    parser.add_argument(
        "--subject-box",
        type=float,
        nargs=4,
        metavar=("LEFT", "TOP", "RIGHT", "BOTTOM"),
        help="keep full path count in this fixed fraction of the frame, measured from the upper left",
    )
    parser.add_argument(
        "--outer-samples", type=int, help="paths per shutter tap outside --subject-box (default 1)"
    )
    parser.add_argument("--density", type=float, default=0.45)
    parser.add_argument("--fstop", type=float, default=7.1)
    parser.add_argument("--filter", type=float, default=0.79)
    parser.add_argument(
        "--filter-lock", type=Path, metavar="DIRECTORY",
        help="serialize linear filtering using an existing private local Unix directory",
    )
    parser.add_argument(
        "--guide-detail",
        action="store_true",
        help="recover fine surface detail supported by the linear paths and Cycles guides",
    )
    parser.add_argument(
        "--fabric",
        action="store_true",
        help="refit each garment and carry the folds along with the breath",
    )
    parser.add_argument(
        "--neck-drape",
        action="store_true",
        help="ease a fitted crew around the throat and carry the collar through the signed breath",
    )
    parser.add_argument(
        "--neck-balance",
        action="store_true",
        help="limit the frontal diffuse lift on the two fitted throat materials",
    )
    parser.add_argument(
        "--perfusion",
        action="store_true",
        help="vary superficial skin attenuation with local compression",
    )
    parser.add_argument(
        "--lip-film",
        action="store_true",
        help="let lip creases and surface sheen respond to the shape of the mouth",
    )
    parser.add_argument(
        "--soft-limbus",
        action="store_true",
        help="scatter the outer pigment radially across the cornea and sclera boundary",
    )
    parser.add_argument(
        "--iris-light",
        action="store_true",
        help="refract rectangular studio lights through the moving cornea onto the iris",
    )
    parser.add_argument(
        "--pane-glint",
        action="store_true",
        help="fit the eye reflection to the frosted pane and preserve indoor bounce",
    )
    parser.add_argument(
        "--eye-glint",
        action="store_true",
        help="vary reflected sky light and integrate reflections on the lower tear rim",
    )
    parser.add_argument(
        "--trough-balance",
        action="store_true",
        help="reduce duplicate pigment and secondary relief beneath shallow fitted folds",
    )
    parser.add_argument(
        "--duct-balance",
        action="store_true",
        help="soften inner corner chroma against the fitted lower lid",
    )
    parser.add_argument(
        "--waterline-tint",
        action="store_true",
        help="limit the lower wet margin pigment using the fitted orbital skin",
    )
    parser.add_argument(
        "--weathering",
        action="store_true",
        help="include hair breakup and soften the gloss of weathered free tips on long waves",
    )
    parser.add_argument(
        "--hair-breakup",
        action="store_true",
        help="vary cuticle highlights by tuft and thin the fitted hairline",
    )
    parser.add_argument(
        "--settle-crown",
        action="store_true",
        help="include portrait hair and relax excess lift above the scalp and temples",
    )
    parser.add_argument(
        "--portrait-hair",
        action="store_true",
        help="fit fine flowing roots to a traced hairline and recover detail along the visible strands",
    )
    parser.add_argument(
        "--fine-locks",
        action="store_true",
        help="separate light and dark locks, lift short wisps and break up the part",
    )
    parser.add_argument(
        "--parting",
        action="store_true",
        help="re-comb rooted banks over the fitted scalp and gather loose lengths",
    )
    parser.add_argument(
        "--lash-fan",
        action="store_true",
        help="spread converging upper lashes while keeping the lengths and eyelid anchors",
    )
    parser.add_argument(
        "--brow-detail",
        action="store_true",
        help="reduce broad brow glints and follow moving portrait fibres through filtering",
    )
    parser.add_argument(
        "--brow-fibres",
        action="store_true",
        help="comb the existing brow hairs in small groups fitted to the moving forehead",
    )
    parser.add_argument(
        "--lid-fit",
        action="store_true",
        help="include lid follow and fit the upper arch and lower rim to the actor, glance and smile",
    )
    parser.add_argument(
        "--round-rim",
        action="store_true",
        help="soften the polygonal lower waterline on fitted portraits",
    )
    parser.add_argument(
        "--lid-follow",
        action="store_true",
        help="relax the lid aperture and follow vertical fixation across the fitted cornea",
    )
    parser.add_argument(
        "--phone-sensor",
        action="store_true",
        help="sample the equivalent phone optics and detector after path filtering, before AgX",
    )
    parser.add_argument(
        "--detail",
        action="store_true",
        help="use regional skin shading, moving orbital folds, corneal light and fine hair",
    )
    parser.add_argument(
        "--specialize-skin",
        action="store_true",
        help="fold zero skin layers on fixed portrait triangles before tracing",
    )
    parser.add_argument(
        "--skin-balance",
        action="store_true",
        help="balance the oily and dry regions of the skin (implies --skin-finish)",
    )
    parser.add_argument(
        "--skin-finish",
        action="store_true",
        help="include detailed skin and vary the film and tissue response on the moving face",
    )
    parser.add_argument(
        "--dentine",
        action="store_true",
        help="vary the transmission and colour across each tooth",
    )
    parser.add_argument(
        "--tongue-surface",
        action="store_true",
        help="vary tongue scattering and saliva roughness from the tip to the upper blade",
    )
    parser.add_argument(
        "--atelier",
        action="store_true",
        help="use an afternoon apartment with indirect window light",
    )
    parser.add_argument(
        "--portrait-fill",
        action="store_true",
        help="add a white reflector and a soft eye light above the phone in the window setup",
    )
    parser.add_argument(
        "--window-light",
        action="store_true",
        help="use a cooler split window and reflected courtyard light in the apartment",
    )
    parser.add_argument("--oidn", type=Path, help="optional local oidnDenoise executable")
    parser.add_argument(
        "--compare", action="store_true", help="also save a version using the Riffglass filter"
    )
    parser.add_argument("--yaw", type=float, default=0.0, help="inspection camera offset in degrees")
    parser.add_argument("--pitch", type=float, default=0.0)
    parser.add_argument(
        "--portrait-surface",
        action="store_true",
        help="calibrate the eyes, lashes, skin and lip film of fitted heads under the studio key",
    )
    parser.add_argument(
        "--skin-signal",
        action="store_true",
        help="carry the visible pigment and pore relief through filtering on a reconstructed portrait",
    )
    portrait_light.arguments(parser)
    source_view.arguments(parser)
    cfg = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    if cfg.portrait_fill:
        cfg.pane_glint = False
        cfg.window_light = cfg.eye_glint = cfg.detail = True
    source_view.validate(parser, cfg)
    portrait_light.validate(parser, cfg)
    if not (
        cfg.taps <= cfg.samples <= 2**24
        and 0 <= cfg.density <= 1
        and 0.1 <= cfg.fstop <= 128
        and 0 <= cfg.filter <= 1
        and math.isfinite(cfg.yaw)
        and math.isfinite(cfg.pitch)
    ):
        parser.error("Invalid exposure settings or inspection angle")
    if cfg.subject_box and cfg.outer_samples is None:
        cfg.outer_samples = 1
    try:
        validate_subject(cfg.subject_box, cfg.outer_samples, cfg.samples, cfg.taps)
    except ValueError as error:
        parser.error(str(error))
    if cfg.skin_signal:
        cfg.portrait_surface = cfg.guide_detail = True
    if cfg.brow_detail:
        if not cfg.portrait_surface or cfg.brow_fibres:
            parser.error("--brow-detail needs --portrait-surface without the stock --brow-fibres comb")
        cfg.guide_detail = True
    if cfg.portrait_surface:
        cfg.detail = cfg.lip_film = cfg.eye_glint = True
    if cfg.neck_balance and not (cfg.neck_drape and cfg.portrait_surface):
        parser.error("--neck-balance needs --neck-drape and --portrait-surface")
    if cfg.skin_balance:
        cfg.skin_finish = True
    if cfg.round_rim and not (cfg.portrait_surface and cfg.lid_fit):
        parser.error("--round-rim requires --portrait-surface and --lid-fit")
    if cfg.specialize_skin and not (cfg.portrait_surface and cfg.lid_fit and cfg.skin_finish):
        parser.error("--specialize-skin needs --portrait-surface, --lid-fit and --skin-finish")
    if cfg.skin_finish or cfg.iris_light or cfg.pane_glint:
        cfg.detail = True
    if cfg.trough_balance and not (cfg.skin_signal and cfg.lid_fit):
        parser.error("--trough-balance requires --skin-signal and --lid-fit")
    if cfg.duct_balance and not (cfg.portrait_surface and cfg.lid_fit):
        parser.error("--duct-balance requires --portrait-surface and --lid-fit")
    if (cfg.trough_balance or cfg.duct_balance) and cfg.source_view and not cfg.source_smooth:
        parser.error("Under-eye adjustments require --source-smooth with --source-view")
    if cfg.waterline_tint and not (cfg.portrait_surface and cfg.lid_fit):
        parser.error("--waterline-tint requires --portrait-surface and --lid-fit")
    if cfg.settle_crown:
        cfg.portrait_hair = True
    if cfg.portrait_hair:
        cfg.hair_breakup = cfg.guide_detail = True
    if cfg.weathering:
        cfg.hair_breakup = True
    if cfg.pane_glint:
        cfg.eye_glint = cfg.window_light = True
    if cfg.window_light:
        cfg.atelier = True
    if cfg.guide_detail and not cfg.filter:
        parser.error("--guide-detail requires nonzero --filter")
    if cfg.compare and (not cfg.filter or not cfg.oidn):
        parser.error("--compare requires --oidn and nonzero --filter")
    if cfg.parting and not cfg.density:
        parser.error("--parting requires positive hair density")
    if cfg.fine_locks and not cfg.density:
        parser.error("--fine-locks requires positive hair density")
    if cfg.hair_breakup and not cfg.density:
        parser.error("--hair-breakup requires positive hair density")
    with filter_directory(cfg.filter_lock) as lock:
        shoot(cfg, filter_lock=lock)
