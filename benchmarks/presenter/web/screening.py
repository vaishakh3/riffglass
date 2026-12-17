"""Build a two-take static player from a checked pair, outside the private cache."""

from html import escape
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from cycles.render_log import digest
from portrait import source

HERE = Path(__file__).resolve().parent
PLAYER = (
    "play.mjs",
    "live.mjs",
    "stream.mjs",
    "screen.css",
    "take.bin",
    "config.json",
    "runtime/graphics.mjs",
    "runtime/morph-stream.mjs",
    "runtime/stage-gl.mjs",
    "runtime/panels.mjs",
    "runtime/panel-fit.mjs",
)


def destination(cache, folder):
    if folder.exists() or folder.is_symlink() or folder.resolve().is_relative_to(cache.resolve()):
        raise ValueError("Choose a new player directory outside the private pair cache")


def cues(performance):
    # Use witnessed frames. A vowel-only reading has no lip seal button.
    events = [
        ("Lip seal", performance["seals"]),
        ("F / V", performance.get("labiodentalFrames", [])),
        ("Vowel", [performance["vowelFrame"]]),
        ("Tongue", performance.get("tonguePeaks", [])),
        ("Blink", performance["blinks"]),
    ]
    for label, frames in events:
        if not frames:
            continue
        frame = frames[0] if label != "F / V" else frames[len(frames) // 2]
        if type(frame) is not int or not 0 <= frame < 120:
            raise ValueError("Invalid inspection frame")
        yield (frame, label)


def markup(template, here, other, lines, active, performance):
    nav = []
    for i, line in enumerate(lines):
        href = here if i == active else other
        current = ' aria-current="page"' if i == active else ""
        name = "AB"[i]
        label = escape(f"Take {name}, {line}", quote=True)
        nav.append(f'<a href="{href}"{current} aria-label="{label}" title="{label}">Take {name}</a>')
    buttons = []
    for frame, label in sorted(cues(performance)):
        buttons.append(f'<button type="button" data-cue="{frame}" title="Frame {frame}">{label}</button>')
    insert = {
        "</head>": '<link rel="stylesheet" href="./takes.css">\n</head>',
        '<span class="sep">/</span>Performance study</header>': f'<nav aria-label="Choose a take">{"".join(nav)}</nav></header>',
        '<label class="expression"': f'<div class="moments" role="group" aria-label="Inspect a frame">{"".join(buttons)}</div>\n      <label class="expression"',
    }
    for anchor, replacement in insert.items():
        if template.count(anchor) != 1:
            raise ValueError("Expected a current Riffglass portrait player")
        template = template.replace(anchor, replacement, 1)
    return template


def export(cache, folder, rows):
    """Only copy known playback assets. Keep source files and cache receipts private."""
    destination(cache, folder)
    folder.parent.mkdir(parents=True, exist_ok=True)
    lines = [t["line"] for t in rows]
    if len(lines) != 2 or lines[0] == lines[1]:
        raise ValueError("Expected two different lines")
    identity = None
    configs, tracks = [], []
    with TemporaryDirectory(dir=folder.parent) as temp:
        root = Path(temp) / "player"
        for i, row in enumerate(rows):
            player = cache / row["player"]
            if not player.resolve().is_relative_to(cache.resolve()) or player.is_symlink():
                raise ValueError("Expected a local player in this cache")
            cfg = source.decode(source.read_bytes(player / "config.json", 64 << 10))
            files = list(PLAYER)
            if not isinstance(cfg, dict) or (cfg.get("count"), cfg.get("fps")) != (120, 24):
                raise ValueError("Expected a five-second portrait player")
            if not i:
                identity = cfg.get("portraitId")
            if not identity or identity != cfg.get("portraitId"):
                raise ValueError("Both players must use the same portrait")
            track = player / "take.bin"
            if track.is_symlink() or not track.is_file():
                raise ValueError("Expected a regular player take")
            if cfg.get("line") != row["line"] or cfg.get("takeSha256") != digest(track):
                raise ValueError("The live player differs from the reading")
            configs.append(cfg)
            tracks.append(track)
            if ("movie" in row) != ("studio" in cfg or "proxy" in cfg):
                raise ValueError("Expected a matching movie for the player")
            if "movie" in row:
                if "studio" in cfg:
                    name = "studio.mp4"
                    movie = cfg["studio"]
                    if "proxy" in cfg or not isinstance(movie, dict):
                        raise ValueError("Expected a single studio movie")
                    src, declared = movie.get("src"), movie.get("sha256")
                else:
                    name = "native.mp4"
                    src, declared = cfg.get("proxy"), cfg.get("proxySha256")
                if src != name or declared != row["movieSha256"] or digest(player / name) != declared:
                    raise ValueError("The movie differs from the verified delivery")
                files.append(name)
            site = root / "b" if i else root
            (site / "runtime").mkdir(parents=True)
            for filename in files:
                asset = player / filename
                if asset.is_symlink() or not asset.resolve().is_relative_to(player.resolve()):
                    raise ValueError("Use player assets without links")
                if filename not in ("take.bin", "config.json"):
                    # The loader and split files share a protocol. Use the current
                    # loader even when exporting a verified older single-take site.
                    shutil.copyfile(HERE / "live.mjs" if filename == "live.mjs" else asset, site / filename)
            (site / "pair").mkdir()
            shutil.copyfile(HERE / "pair/shared.mjs", site / "pair/shared.mjs")
            shutil.copyfile(HERE / "pair/takes.css", site / "takes.css")
            template = player / "index.html"
            if template.is_symlink():
                raise ValueError("Use player assets without links")
            header = source.read_bytes(template, 128 << 10).decode("utf-8")
            html = markup(
                header,
                "./index.html",
                "../index.html" if i else "./b/index.html",
                lines,
                i,
                row["performance"],
            )
            (site / "index.html").write_text(html, encoding="utf-8")
        # The JS transport owns typed-array alignment and the stage layout.
        # Publish only after verifying both original hashes and both joins.
        result = subprocess.run(
            ["node", HERE / "pair/share.mjs", root, *tracks],
            input=json.dumps(configs).encode(), stderr=subprocess.PIPE,
        )
        if result.returncode:
            raise ValueError(result.stderr.decode(errors="replace").strip() or "Cannot share portrait")
        destination(cache, folder)
        root.rename(folder)
