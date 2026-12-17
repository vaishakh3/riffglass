"""Pose a verified SDK portrait at its fitted camera, independently of the film."""

from hashlib import sha256
import json
import math
from pathlib import Path
import stat

import numpy as np

from bridge import Frame
from render_log import MODELS, digest

# Split smiles carry the upper face and eyelid movement on a second channel.
POSES = {
    "neutral": (),
    "blink": ("blink",),
    "brow": ("brow",),
    "seal": ("seal",),
    "smile": ("smile", "cheek"),
    "open": ("open",),
    "round": ("round",),
    "wide": ("wide",),
    "cheek": ("cheek",),
}


def arguments(parser):
    group = parser.add_argument_group("diagnostic portrait stills")
    group.add_argument("--source-view", type=Path, metavar="IDENTITY", help="use the fitted portrait lens")
    group.add_argument(
        "--source-fixate", action="store_true",
        help="aim the eye controls at the fitted lens and keep the target fixed during --yaw and --pitch",
    )
    group.add_argument("--source-pose", action="append", choices=POSES, help="repeat in output order")
    group.add_argument("--source-height", type=int, help="scale the entire oriented raster to this height")
    group.add_argument(
        "--source-light-yaw", type=float, default=0, help="orbit the studio lights in degrees"
    )
    group.add_argument(
        "--source-smooth", action="store_true",
        help="apply production face smoothing and enable --detail orbital geometry",
    )


def validate(parser, cfg):
    if not cfg.source_view:
        if (
            cfg.source_pose or cfg.source_height is not None or cfg.source_light_yaw
            or cfg.source_smooth or cfg.source_fixate
        ):
            parser.error("Diagnostic portrait options require --source-view")
        return
    cfg.source_pose = cfg.source_pose or ["neutral"]
    if len(set(cfg.source_pose)) != len(cfg.source_pose):
        parser.error("Choose each --source-pose once")
    if cfg.phone_sensor:
        parser.error("--source-view uses the fitted pinhole camera without --phone-sensor")
    if (cfg.lid_follow or cfg.lid_fit) and not cfg.source_smooth:
        parser.error("Use --source-smooth to inspect production eyelid corrections")
    if not -360 <= cfg.source_light_yaw <= 360:
        parser.error("Choose a studio light angle from -360 to 360 degrees")
    if cfg.source_light_yaw and (cfg.atelier or cfg.window_light or cfg.pane_glint):
        parser.error("Use the standard studio to rotate lights independently of the room")
    cfg.taps = 1  # A slot is an independent still, never an interval between two poses.


def _metadata(path):
    # Blender has NumPy but need not have the reconstruction tools (Pillow, SciPy).
    def unique(items):
        out = dict(items)
        if len(items) != len(out):
            raise ValueError("Duplicate portrait metadata key")
        return out

    st = path.lstat()
    if not stat.S_ISREG(st.st_mode) or not 0 < st.st_size <= 262144:
        raise ValueError("Expected bounded portrait metadata")
    with path.open("rb") as stream:
        data = stream.read(st.st_size + 1)
    if len(data) != st.st_size:
        raise ValueError("Portrait metadata changed while reading")
    result = json.loads(data.decode("utf-8"), object_pairs_hook=unique)
    if not isinstance(result, dict):
        raise ValueError("Expected a portrait metadata object")
    return result, sha256(data).hexdigest()


def calibration(folder, take, project):
    """Check identity, camera, guide and model bindings after verify_models()."""
    info, _ = _metadata(folder / "identity.json")
    key = info.pop("sha256", None)
    body = json.dumps(info, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    fields = ("id", "format", "rig", "neutralSha256", "guidesSha256")
    fields += tuple(k for k in ("eyePivotLiftMm", "upperLidFold", "lowerLidCrease", "irisScale") if k in info)
    if (
        info.get("format") != "riffglass.portrait/v1"
        or info.get("rig") != "adult-hm08-split/v1"
        or take["performer"] != "mira"
        or sha256(body.encode()).hexdigest() != key
        or take.get("identity") != dict(sha256=key, **{k: info[k] for k in fields})
        or digest(project / "guides.npz") != info["guidesSha256"]
    ):
        raise ValueError("The source identity does not match this performance")
    models = info["models"].copy()
    studio = models.pop("eyes-studio")
    if take["camera"] == "studio":
        models["eyes"] = studio
    if models != take["models"]:
        raise ValueError("The source identity does not match these models")
    fit, checksum = _metadata(folder / "fit.json")
    if fit.get("sourceCamera") != info["sourceCamera"] or fit.get("controls") != info.get("controls"):
        raise ValueError("The fitted camera does not match the identity")
    source = info["source"]
    return fit["sourceCamera"], (source["width"], source["height"]), checksum


class Lens:
    """Convert donor mm and top-left pixel centres to Bridge metres and Blender's vertical sensor."""

    def __init__(self, camera, size, height=None):
        w, h = size
        if (
            any(type(n) is not int or not 4 <= n <= 6000 for n in size)
            or w * h > 8_000_000
            or (height is not None and not 4 <= height <= 6000)
        ):
            raise ValueError("Invalid portrait dimensions")
        self.height = height or h
        self.width = round(w * self.height / h)
        if not 4 <= self.width <= 6000 or self.width * self.height > 16_777_216:
            raise ValueError("Invalid inspection dimensions")
        f = float(camera["f"])
        r, t, principal = (np.asarray(camera[k], float) for k in ("R", "t", "principal"))
        if (
            r.shape != (3, 3)
            or t.shape != (3,)
            or principal.shape != (2,)
            or not np.isfinite(np.r_[f, r.ravel(), t, principal]).all()
            or not 1 <= 24 * f / h <= 5000
            or not np.allclose(r @ r.T, np.eye(3), atol=1e-7, rtol=0)
            or np.linalg.det(r) < 0
            or (principal < 0).any()
            or (principal >= size).any()
        ):
            raise ValueError("Expected a calibrated perspective camera")
        self.camera = np.eye(4)
        self.camera[:3, :3] = r.T
        self.camera[:3, 3] = ([0, 727, 130] - r.T @ t) * 0.001
        self.optics = dict(yfov=2 * math.atan(h / (2 * f)), aspectRatio=w / h, znear=0.01, zfar=100)
        # Account for rounding to an integer raster width without losing either edge.
        ratio = (w * self.height) / (h * self.width)
        self.aspect = (max(1, ratio), max(1, 1 / ratio))
        cx, cy = principal + 0.5
        self.shift = (float((w / 2 - cx) / h), float((cy - h / 2) / h))

    def apply(self, rig):
        render = rig.scene.render
        render.pixel_aspect_x, render.pixel_aspect_y = self.aspect
        cam = rig.camera.data
        cam.shift_x, cam.shift_y = self.shift
        cam.dof.use_dof = False


def _aim(pivot, apex, delta, target):
    """Minimise the two optical axes' miss distances with one pair of SDK controls."""
    ray = target - pivot
    if not np.isfinite(ray).all() or (ray[:, 2] <= 0).any():
        raise ValueError("Expected a gaze target in front of the eyes")
    ray /= np.linalg.norm(ray, axis=1, keepdims=True)
    axis = apex - pivot
    # Project each axis and both morph vectors onto the plane normal to
    # the desired gaze. The correction is linear in the two shape keys.
    plane = np.eye(3) - ray[:, :, None] * ray[:, None, :]
    a = (plane @ delta).reshape(-1, 2)
    b = -(plane @ axis[:, :, None]).ravel()
    if not np.isfinite(a).all() or not np.isfinite(b).all() or np.linalg.matrix_rank(a) != 2:
        raise ValueError("Expected independent eye controls")
    trial = np.linalg.solve(a.T @ a, a.T @ b)
    # The constrained minimum lies in the interior or on one of four edges.
    weights = trial
    if np.max(abs(trial)) > 1:
        edges = []
        for i in range(2):
            j = 1 - i
            for value in (-1, 1):
                w = np.zeros(2)
                w[i] = value
                residual = b - value * a[:, i]
                w[j] = np.clip((a[:, j] @ residual) / (a[:, j] @ a[:, j]), -1, 1)
                edges.append(w)
        weights = min(edges, key=lambda w: np.linalg.norm(a @ w - b))

    def degrees(v):
        dist = np.linalg.norm(np.cross(v, ray), axis=1)
        angle = np.degrees(np.arctan2(dist, np.sum(v * ray, axis=1)))
        return dict(right=float(angle[0]), left=float(angle[1]))

    return dict(
        targetMetres=target.tolist(),
        weights=dict(look=float(weights[0]), up=float(weights[1])),
        limited=bool(np.max(abs(trial)) > 1),
        neutralDegrees=degrees(axis),
        correctedDegrees=degrees(axis + delta @ weights),
    )


def _fixation(actors, target, pivots=(0, 0)):
    from face_subdivision import FaceSubdivision
    from tearfilm_soft import _grid, _pivot, _seams

    # Recover the same native rest pivots and UV centres used by Cycles.
    # Do this before any optional facial corrections or camera inspection orbit.
    face, eyes = actors["face"], actors["eyes"]
    archive = Path(__file__).resolve().parents[1] / "source" / "portrait.json.gz"
    detail = FaceSubdivision(face, archive, strength=0, protected=False)
    pivot = np.array([
        _pivot(face.vertices[row].astype(float), mm)
        for row, mm in zip(_seams(detail), pivots, strict=True)
    ])
    parts = {p.name: p.faces for p in eyes.parts}
    indices = [_grid(eyes, parts[k])[10, 24] for k in ("EyeR", "EyeL")]
    moves = [eyes.deltas[eyes.shapes.index(k)][0][indices] for k in ("look", "up")]
    return _aim(pivot, eyes.vertices[indices].astype(float), np.stack(moves, axis=-1), target)


def _pose(actor, active, gaze=None):
    # Reuse SDK morph/skin evaluation with fresh node weights and the exact
    # bind world matrices. Even frame zero has head, gaze and breathing motion.
    controls = dict.fromkeys(active, 1.0)
    if gaze:
        controls.update(gaze)
    nodes = {actor.index: {"weights": [controls.get(k, 0.0) for k in actor.shapes]}}
    world = {actor.index: np.eye(4)}
    if actor.joints:
        for index, inv in zip(actor.joints.values(), actor.inverse, strict=True):
            world[index] = np.linalg.inv(inv.astype(float))
    return actor.pose(nodes, world)


class Inspection:
    def __init__(self, src, take, cfg):
        camera, size, fit = calibration(cfg.source_view, take, cfg.project)
        self.lens = Lens(camera, size, cfg.source_height)
        self.width, self.height = self.lens.width, self.lens.height
        self.gltf, self.view, self.actors = src.gltf, src.view, src.actors
        if self.actors.keys() != MODELS or set(self.actors["face"].shapes) != POSES.keys() - {"neutral"}:
            raise ValueError("Expected six split-rig SDK portrait models")
        self.poses = tuple(cfg.source_pose)
        self.frames, self.fps = len(self.poses), src.fps
        self.light_yaw = cfg.source_light_yaw
        self.info = dict(
            identity=take["identity"], fitSha256=fit, sourceCamera=camera, sourceSize=size,
            cameraToWorldMetres=self.lens.camera.tolist(), optics=self.lens.optics,
            pixelAspect=self.lens.aspect, shift=self.lens.shift, lightYaw=self.light_yaw,
            smooth=cfg.source_smooth, poses=self.poses, targets=[POSES[name] for name in self.poses],
        )

        self.gaze = None
        if cfg.source_fixate:
            target = self.lens.camera[:3, 3]
            offsets = take["identity"].get("eyePivotLiftMm", (0, 0))
            self.info["fixation"] = _fixation(self.actors, target, offsets)
            self.gaze = self.info["fixation"]["weights"]

    def at(self, index):
        if not 0 <= index < self.frames or int(index) != index:
            raise ValueError("Expected an inspection pose index")
        active = POSES[self.poses[int(index)]]
        poses = {
            name: _pose(actor, active, self.gaze if name == "eyes" else None)
            for name, actor in self.actors.items()
        }
        return Frame(poses, self.lens.camera.copy(), self.lens.optics.copy())

    def record(self, recipe):
        # Keep every original input binding. Give stills a distinct schema and
        # header so encode.mjs and the temporal checks cannot treat them as film.
        return dict(
            recipe,
            version="riffglass.portrait-inspection/v1",
            captureShot=recipe["shot"],
            shot=dict(name="Portrait inspection", width=self.width, height=self.height, frames=self.frames),
            inspection=self.info,
        )

    def configure(self, rig):
        self.lens.apply(rig)
        if self.light_yaw:
            import bpy
            from mathutils import Matrix, Vector

            # Keep practical lights, the eye light, and room geometry stationary.
            bpy.context.view_layer.update()
            pivot = Vector((0, -0.093, 0.708))
            rotate = Matrix.Rotation(math.radians(self.light_yaw), 4, "Z")
            move = Matrix.Translation(pivot) @ rotate @ Matrix.Translation(-pivot)
            for name in ("North window", "Bounce", "Hair", "Window rake"):
                lamp = rig.scene.objects[name]
                lamp.matrix_world = move @ lamp.matrix_world
            bpy.context.view_layer.update()
