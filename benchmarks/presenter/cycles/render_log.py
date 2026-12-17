"""Pin a render and publish complete, individually resumable frame files."""

import hashlib
import json
import os
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
MODELS = frozenset(("eyes", "face", "oral", "brows", "outfit", "hair"))


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def verify_models(project, take):
    models = take["models"]
    if models.keys() != MODELS:
        raise ValueError("Expected the six presenter models from build.py")
    for name, info in models.items():
        file = project / (name + ".glb")
        if file.stat().st_size != info["bytes"] or digest(file) != info["sha256"]:
            raise ValueError(f"Changed model: {file.name}. Rebuild the project and capture.")


def recipe(cfg, stream, header, blender, *, threads, threads_mode):
    if type(threads) is not int or threads < 1 or threads_mode not in ("AUTO", "FIXED"):
        raise ValueError("Expected the Blender CPU thread count and scheduling mode")
    source = sorted(
        [p for p in HERE.glob("*.py") if not p.name.startswith(("test_", "check_"))]
        + [
            HERE / "guided.mjs",
            HERE / "pfm.mjs",
            HERE / "recover.mjs",
            HERE.parents[2] / "src" / "path-filter.mjs",
            HERE.parent / "cast.py",
            HERE.parent / "source" / "portrait.json.gz",
        ]
    )
    fields = ("samples", "taps", "density", "filter", "fstop", "yaw", "pitch", "compare")
    settings = {k: getattr(cfg, k) for k in fields}
    settings.update(threads=threads, threads_mode=threads_mode)
    if getattr(cfg, "subject_box", None):
        settings["subject_box"] = cfg.subject_box
        settings["outer_samples"] = cfg.outer_samples
    if getattr(cfg, "portrait_light", None):
        settings["portrait_light"] = cfg.portrait_light
    for option in (
        "detail",
        "portrait_surface",
        "portrait_fill",
        "skin_finish",
        "specialize_skin",
        "skin_signal",
        "skin_balance",
        "dentine",
        "tongue_surface",
        "atelier",
        "window_light",
        "phone_sensor",
        "guide_detail",
        "lid_follow",
        "lid_fit",
        "round_rim",
        "brow_fibres",
        "brow_detail",
        "lash_fan",
        "parting",
        "fine_locks",
        "hair_breakup",
        "portrait_hair",
        "settle_crown",
        "waterline_tint",
        "trough_balance",
        "duct_balance",
        "weathering",
        "eye_glint",
        "iris_light",
        "pane_glint",
        "soft_limbus",
        "lip_film",
        "perfusion",
        "fabric",
        "neck_drape",
        "neck_balance",
    ):
        if getattr(cfg, option, False):
            settings[option] = True
    return {
        "version": 1,
        "capture": hashlib.sha256(stream).hexdigest(),
        "shot": header,
        "settings": settings,
        "blender": blender,
        "oidn": digest(cfg.oidn) if cfg.oidn else None,
        "scripts": {p.name: digest(p) for p in source},
    }


def canonical(data):
    return (json.dumps(data, sort_keys=True, allow_nan=False, indent=2) + "\n").encode()


def exists(path):
    return path.exists() or path.is_symlink()


def publish(source, target):
    # Same filesystem. Never replace an existing frame or receipt, even if
    # another writer has just completed it.
    os.link(source, target)


def record(parent, file, data):
    with TemporaryDirectory(dir=parent) as temp:
        pending = Path(temp) / "record"
        pending.write_bytes(data)
        publish(pending, file)


class Frames:
    """One recipe per directory. A receipt precedes each atomic frame publish."""

    def __init__(self, folder, recipe, resume):
        self.folder = folder.absolute()
        self.folder.mkdir(parents=True, exist_ok=True)
        self.extra = recipe["settings"]["compare"]
        manifest = self.folder / "render.json"
        self.records = self.folder / ".frames"
        data = canonical(recipe)
        self.seal = hashlib.sha256(data).hexdigest()
        if exists(manifest):
            if not resume:
                raise FileExistsError("Use a new frame folder or pass --resume")
            if manifest.is_symlink() or manifest.read_bytes() != data:
                raise ValueError("The capture, render settings or renderer changed. Use a new folder.")
        elif any(self.folder.iterdir()):
            raise FileExistsError("Expected an empty frame folder")
        else:
            record(self.folder, manifest, data)
        if self.records.is_symlink():
            raise ValueError("Expected a local frame ledger")
        self.records.mkdir(exist_ok=True)

    def paths(self, index):
        name = f"{index:04}.png"
        return [self.folder / name] + ([self.folder / (name + ".rg.png")] if self.extra else [])

    def receipt(self, index):
        return self.records / f"{index:04}.json"

    def ready(self, index):
        receipt = self.receipt(index)
        paths = self.paths(index)
        if not exists(receipt):
            if any(exists(p) for p in paths):
                raise ValueError(f"Missing receipt for frame {index}")
            return False
        if receipt.is_symlink():
            raise ValueError("Unexpected frame receipt link")
        info = json.loads(receipt.read_bytes())
        if info["render"] != self.seal or set(info["files"]) != {p.name for p in paths}:
            raise ValueError(f"Wrong receipt for frame {index}")
        for path in paths:
            if exists(path) and (path.is_symlink() or digest(path) != info["files"][path.name]):
                raise ValueError(f"Changed image: {path.name}")
        return all(p.is_file() for p in paths)

    @contextmanager
    def drawing(self, index):
        # Blender uses the .png extension when selecting the output file.
        paths = self.paths(index)
        receipt = self.receipt(index)
        with TemporaryDirectory(dir=self.folder) as temp:
            pending = [Path(temp) / p.name for p in paths]
            yield pending[0]
            data = canonical({"render": self.seal, "files": {p.name: digest(p) for p in pending}})
            if exists(receipt):
                if receipt.is_symlink() or receipt.read_bytes() != data:
                    raise ValueError(f"Recomputed frame {index} differs. Use a new folder.")
            else:
                record(self.folder, receipt, data)
            for source, target in zip(pending, paths):
                if not exists(target):
                    publish(source, target)
            if not self.ready(index):
                raise ValueError(f"Incomplete frame {index}")
