"""Fit one annotated, rights-cleared adult portrait and bake a reusable native rig."""

import argparse
from dataclasses import asdict, replace
from hashlib import sha256
import json
from pathlib import Path
import tempfile
import time

import numpy as np
from PIL import Image

import rig
from cast import CAMERAS, MIRA
from eyes import eyes, fit_eye_lifts
from head import SOURCE
from meshfile import glb
from native_shade import native_shade
from portrait import asset, periphery, source, surface
from portrait.eyelid import fit_folds
from portrait.iris import iris_swatches
from portrait.swatches import skin_swatch
from portrait.diagnostics import geometry, lip_crossings, measure, overlays
from portrait.fit import fit, project
from portrait.texture import distortion, transfer
from portrait_brows import brows


class Appearance:
    def __init__(self, pixels, annotation, camera, *, regional=False, upper_lip=False, lower_lip=False):
        self.upper_lip = upper_lip
        self.lower_lip = lower_lip
        self.regional = regional
        self.rgb = pixels
        self.ann = annotation
        self.cam = camera
        skin, self.skin = skin_swatch(pixels, annotation)
        inner, edge, self.iris = iris_swatches(
            pixels, annotation["contours"], fallback_edge=(54, 41, 29), fallback_inner=(92, 59, 35)
        )
        self.actor = replace(MIRA, skin=skin, iris_edge=edge, iris_inner=inner)
        self.sweater = annotation.get("sweater", "mulberry")
        self.crew = source.crew_fit(annotation)
        self.coverage = None
        self.report = None

    def hair(self, head):
        if self.ann["groom"] in ("textured", "ponytail", "loose-knot"):
            from portrait.groom import hair

            return hair(head, self.cam, self.ann["contours"]["hairline"], self.ann["groom"])
        if self.ann["groom"] == "knot":
            from mara_hair import hair
        else:
            from hair import hair
        return hair(head)

    def brows(self, head, raised):
        return brows(head, raised, self.cam, self.ann, self.rgb)

    def paint(self, face):
        xy, depth = project(face["positions"] * 100, self.cam)
        uv, tri = face["uv"], face["triangles"]
        face["texture"], self.coverage, self.report = transfer(
            self.rgb, xy, depth, uv, tri, face["texture"], self.ann["contours"],
            pigment_detail=True, orbital=self.regional,
        )
        if self.regional:
            self.report["tissue"] = surface.finish(
                face, self.coverage, self.rgb, self.ann["contours"], self.skin.get("medianSrgb"),
                exposure=self.skin.get("exposureEV", 0),
            )
            if self.upper_lip:
                from portrait.upper_vermilion import balance

                tissue = self.report["tissue"]
                tissue["upperVermilion"] = balance(
                    face, surface.skin_ids(), SOURCE["rings"]["mouth"], self.rgb, self.ann,
                    self.skin, tissue["patches"]["upper"],
                )
                if tissue["upperVermilion"]["changed"]:
                    tissue["method"] += "+upper-vermilion/v1"
            if self.lower_lip:
                from portrait.lower_vermilion import balance as balance_lower

                tissue = self.report["tissue"]
                tissue["lowerVermilion"] = balance_lower(
                    face, surface.skin_ids(), SOURCE["rings"]["mouth"], self.rgb, self.cam,
                    self.ann["points"]["seam"],
                )
                if tissue["lowerVermilion"]["changed"]:
                    tissue["method"] += "+lower-vermilion/v1"
        self.report.update(skin=self.skin, iris=self.iris)
        self.report["distortion"] = distortion(xy, depth, uv, tri, self.coverage)


def geometry_views(folder, template, head, face, camera):
    """Keep the clay comparison upstream of neck shaping and all texture edits."""
    from portrait.clay import compare

    ids = surface.skin_ids()
    tris = face["triangles"]
    pair = []
    for key, mesh in (("start", template), ("candidate", head)):
        mm = np.array([mesh[i] for i in ids]) * 100
        np.savez_compressed(folder / (key + ".npz"), mm=mm, tris=tris, ids=ids, **camera)
        pair.append(mm)
    compare(*pair, tris, camera, folder / "clay", ids=ids)


def _fit_report(ann, template, result, seam):
    head, _, cam, names, p1, p2, initial, final = result
    report = measure(ann, SOURCE, template, cam, names, p1, p2, initial, final)
    if seam is not None:
        report["seamFit"] = seam
    # Measure the material boundary separately from the donor landmarks.
    report["lipCrossings"] = lip_crossings(ann, head, cam)
    return report


def bake(
    photo, landmarks, destination, *, size=1024, review=False, upper_lip=False, lower_lip=False,
    stock_pivots=False, stock_folds=False,
    incisal_wear=False,
    stock_pigment=False, stock_lids=False, orbital_support=False, lower_crease=False, alar_fit=False,
    native_roots=False,
    soft_glints=False,
    fit_iris=False,
    fit_seam=False,
    fit_helix=False,
):
    start = time.monotonic()
    if size not in (512, 1024):
        raise ValueError("Use a 512 or 1024 pixel atlas")
    if upper_lip and stock_pigment:
        raise ValueError("--upper-lip requires regional pigment. Remove --stock-pigment.")
    if lower_lip and stock_pigment:
        raise ValueError("--lower-lip requires regional pigment. Remove --stock-pigment.")
    destination = destination.absolute()
    if destination.exists() or destination.is_symlink():
        raise FileExistsError(f"Choose an unused identity folder at {destination}")
    pixels, im, ann = source.load(photo, landmarks)
    if native_roots and ann["groom"] not in ("loose-knot", "ponytail", "textured"):
        raise ValueError("--native-roots needs a traced loose knot, ponytail or textured knot")
    times = {}

    def mark(name):
        times[name] = time.monotonic() - start - sum(times.values())

    mark("decode")
    options = {}
    template, basis = rig.template(
        "mira",
        options,
        refine=True,
        mandible=True,
        nasal_shape=True,
        alar_roll=True,
        smile_shape=True,
        sockets=True,
        chin_shape=True,
        incisor_contours=True,
        portrait_map=size == 1024,
        independent_cheeks=True,
    )
    options["nativeShade"] = dict(mouth=True, eyes=True)
    mark("template")
    alar = {} if alar_fit else None
    seam = {} if fit_seam else None
    helix = {} if fit_helix else None
    result = fit(
        template, basis, SOURCE, ann, stock_lids=stock_lids,
        orbital_pixels=pixels if orbital_support else None, alar_report=alar,
        seam_pixels=pixels if fit_seam else None, seam_report=seam,
        helix_pixels=pixels if fit_helix else None, helix_report=helix,
    )
    head, poses, cam = result[:3]
    # Bind one calibration before constructing either lens-specific globe.
    calibration = {} if stock_pivots else {"eyePivotLiftMm": fit_eye_lifts(head)}
    if soft_glints:
        calibration["softGlints"] = True
    options.update(calibration)
    # The fold changes only the optional Cycles display surface. Never
    # change the source GLBs, iris alignment or neutral positions for it.
    if not stock_folds:
        folds = fit_folds(pixels, ann, cam)
        if folds is not None:
            calibration["upperLidFold"] = folds
    if lower_crease:
        from portrait.lower_crease import fit_creases

        measured = fit_creases(pixels, ann, cam)
        if measured is not None:
            calibration["lowerLidCrease"] = measured
    report = _fit_report(ann, template, result, seam)
    if seam is not None and "fraction" in seam:
        calibration["seamFit"] = seam
    if alar_fit:
        report["alarFit"] = alar
        if "controlsMm" in alar:
            calibration["alarFit"] = alar
    if fit_helix:
        report["helixFit"] = helix
        if any("liftMm" in helix[name] for name in ("right", "left")):
            calibration["helixFit"] = helix
    if lower_crease:
        report["lowerLidCrease"] = measured
    if orbital_support:
        from portrait.upper_plate import support

        report["orbitalSupportMm"] = support(pixels, ann, cam)
    report["geometry"] = {"neutral": geometry((template, head), SOURCE)}
    for k in poses:
        report["geometry"][k] = geometry((basis[k], poses[k]), SOURCE)
    mark("fitAndCheck")
    portrait = Appearance(
        pixels, ann, cam, regional=not stock_pigment, upper_lip=upper_lip, lower_lip=lower_lip,
    )
    if fit_iris:
        from portrait.iris import fit_scale

        report["irisFit"] = fit_scale(head, cam, portrait.iris)
        if report["irisFit"]["scale"] != 1.0:
            options["irisScale"] = calibration["irisScale"] = report["irisFit"]["scale"]
    kits = rig.assemble(
        head, poses, "mira", "phone", options, portrait=portrait, incisal_wear=incisal_wear
    )
    face = kits["face"][0]
    if not stock_pigment and "skin" not in ann:
        portrait.report["periphery"] = periphery.finish(kits, portrait.coverage, portrait.actor.skin)
    mark("transferAndRig")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".bake-", dir=destination.parent) as work:
        folder = Path(work) / "asset"
        folder.mkdir()
        models = rig.publish(
            folder, kits, "mira", options, native_hair=True,
            root_skin=portrait.actor.skin if native_roots else None,
        )
        # The lens controls the convergence of the two eyeballs. Save both
        # calibrations without baking a shot, speech track or gaze animation.
        studio = eyes(
            head,
            poses["blink"],
            poses["cheek"],
            actor=portrait.actor,
            camera=CAMERAS["studio"].eye,
            lift="cheek",
            sockets=True,
            pivots=calibration.get("eyePivotLiftMm", (0.0, 0.0)),
            soft_glints=soft_glints,
            iris_scale=calibration.get("irisScale", 1.0),
        )
        studio = native_shade(head, {"eyes": studio}, eyes=True)["eyes"]
        data = glb(studio)
        (folder / "eyes-studio.glb").write_bytes(data)
        models["eyes-studio"] = dict(
            sha256=sha256(data).hexdigest(),
            bytes=len(data),
            triangles=sum(len(p["triangles"]) for p in studio),
        )
        mark("publish")
        atlas = {}
        for key, texture in (
            ("albedo", face["texture"]),
            ("normal", face["normalMap"]),
            ("surface", face["surface"]),
            ("coverage", portrait.coverage),
        ):
            p = folder / (key + ".png")
            Image.fromarray(texture).save(p)
            atlas[key] = sha256(p.read_bytes()).hexdigest()
        if review:
            review_dir = folder / "review"
            review_dir.mkdir()
            overlays(review_dir, pixels, ann, im, face, cam, report)
            geometry_views(review_dir, template, head, face, cam)
        # Record fitted controls and a neutral digest in stable donor order.
        neutral = sha256(
            np.asarray([head[k] * 0.1 for k in sorted(head)], dtype="<f4").tobytes()
        ).hexdigest()
        asset.record(folder / "fit.json", report)
        asset.record(folder / "transfer.json", portrait.report)
        asset.record(folder / "landmarks.json", ann)
        root = Path(__file__).resolve().parent
        info = asset.complete(
            folder,
            dict(
                id=ann["identity"],
                textureSize=size,
                source=im,
                models=models,
                template=sha256((root / "source" / "portrait.json.gz").read_bytes()).hexdigest(),
                neutralSha256=neutral,
                guidesSha256=sha256((folder / "guides.npz").read_bytes()).hexdigest(),
                sourceCamera=report["sourceCamera"],
                controls=report["controls"],
                assets=atlas,
                hair=ann["groom"],
                **({"nativeRoots": "strand-pigment/v1"} if native_roots else {}),
                brows="projected-guides/v1",
                pigment="local-absorption/v1" if stock_pigment else portrait.report["tissue"]["method"],
                appearance=asdict(portrait.actor),
                sweater=portrait.sweater,
                palette=dict(
                    skin=portrait.skin["method"],
                    iris=portrait.iris["method"],
                    fallback=portrait.iris["fallback"],
                ),
                geometry="shared neutral in metres, eight additive face targets",
                **({"dentalProfile": "incisal-wear/v1"} if incisal_wear else {}),
                calibration={name: list(camera.eye) for name, camera in CAMERAS.items()},
                **({"crew": portrait.crew} if portrait.crew is not None else {}),
                **calibration,
            ),
        )
        mark("mapsAndDiagnostics")
        asset.record(folder / "timing.json", times)
        if destination.exists() or destination.is_symlink():
            raise FileExistsError(f"Choose an unused identity folder at {destination}")
        folder.rename(destination)
    return dict(
        identity=info["id"],
        sha256=info["sha256"],
        neutralSha256=neutral,
        seconds=times,
        fit=report["fitted"]["fit"],
        held=report["fitted"]["held"],
        observedFractionOfMapped=portrait.report["observedFractionOfMapped"],
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("photo", type=Path)
    parser.add_argument("landmarks", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--size", type=int, choices=(512, 1024), default=1024)
    parser.add_argument(
        "--native-roots", action="store_true",
        help="soften fitted hairline pigment and thin loose-knot temple loops in the exported hair",
    )
    parser.add_argument(
        "--soft-glints",
        action="store_true",
        help="bake wider, feathered corneal reflections for the native renderer",
    )
    parser.add_argument(
        "--fit-iris",
        action="store_true",
        help="fit a shared iris diameter from reliable bilateral limbus observations",
    )
    parser.add_argument(
        "--stock-pivots",
        action="store_true",
        help="use the legacy eye centres for a controlled comparison",
    )
    parser.add_argument(
        "--stock-lids",
        action="store_true",
        help="skip local eyelid contour fitting for a controlled comparison",
    )
    parser.add_argument(
        "--alar-fit",
        action="store_true",
        help="experimentally fit the nose wings, openings and tip to reliable paired landmarks",
    )
    parser.add_argument(
        "--fit-seam",
        action="store_true",
        help="refine the visible contact of closed neutral lips within the mouth lift limit",
    )
    parser.add_argument(
        "--orbital-support",
        action="store_true",
        help="experimentally relax the brow ridge for bright upper lids in diffuse front light",
    )
    parser.add_argument(
        "--lower-crease",
        action="store_true",
        help="estimate paired lower lid creases for the optional Cycles portrait pass",
    )
    parser.add_argument(
        "--fit-helix",
        action="store_true",
        help="estimate a bounded upper ear lift from visible warm rims on a frontal portrait",
    )
    parser.add_argument(
        "--stock-folds",
        action="store_true",
        help="skip upper lid crease calibration for a controlled comparison",
    )
    parser.add_argument(
        "--incisal-wear",
        action="store_true",
        help="vary the front cutting edges and round the contacts between the lower teeth",
    )
    parser.add_argument(
        "--stock-pigment",
        action="store_true",
        help="use the previous albedo, relief and ear and neck treatment for a matched comparison",
    )
    parser.add_argument(
        "--upper-lip",
        action="store_true",
        help="estimate the raised upper roll pigment from a softly lit portrait with closed lips",
    )
    parser.add_argument(
        "--lower-lip",
        action="store_true",
        help="extend lower lip pigment only when the portrait shows a reliable colour edge",
    )
    parser.add_argument(
        "--review",
        action="store_true",
        help="save source crop, overlay, wireframe and matched clay turns for private review",
    )
    try:
        print(json.dumps(bake(**vars(parser.parse_args())), indent=2, allow_nan=False))
    except (ValueError, OSError, KeyError, TypeError) as exc:
        parser.exit(1, f"Portrait fit failed. {exc}\n")


if __name__ == "__main__":
    main()
