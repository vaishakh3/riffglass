"""Generate a portable, sampled diagnostic for the fictional Mara pigment layer."""

import argparse
from dataclasses import asdict
from hashlib import sha256
import base64
import gzip
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
YAW = (-15, 0, 15)


def sample(skin, height, frames, oracle):
    if not skin.seals:
        raise ValueError("Use a take with a measured lip closure")
    indices = sorted(set([skin.seals[0], skin.open, *frames]))
    if not 0 <= indices[0] <= indices[-1] < 120 or len(indices) > 12:
        raise ValueError("Choose up to 12 displayed indices including the seal and opening")
    samples = []
    reference = bytearray()
    for frame in [None, *indices]:
        for yaw in YAW:
            cam, _, _, depth, pixels, splats, stats = skin.evaluate(frame, yaw, height)
            # Keep one shared colour table, omit the unused 3D inputs and
            # screen covariance. A separate oracle can test the web pass.
            for record in splats:
                del record["covariance"]
            samples.append(dict(frame=frame, yawDeg=yaw, meshDepth=depth.tolist(),
                                splats=splats, stats=stats))
            if oracle:
                reference.extend(pixels.astype("<f4").tobytes())
    data = dict(schema="presenter.skin-view/1", camera=asdict(cam), fps=24,
                frames=[None, *indices], yaw=YAW, seal=skin.seals[0], opened=skin.open,
                take=skin.take, bindingSha256=skin.binding, identitySha256=skin.info["sha256"],
                rgba=skin.anchors.rgba.tolist(), samples=samples)
    return data, reference


def encode(data):
    raw = json.dumps(data, allow_nan=False, separators=(",", ":")).encode()
    return gzip.compress(raw, compresslevel=2, mtime=0)


def standalone(payload):
    page = (HERE / "skin.html").read_text(encoding="utf-8")
    gl = (HERE / "gl.mjs").read_text(encoding="utf-8")
    return page.replace("/*SPLAT_PASS*/", gl).replace("PACKED_SAMPLES", base64.b64encode(payload).decode())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("identity", type=Path)
    parser.add_argument("project", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--height", type=int, default=120)
    parser.add_argument("--frames", nargs="+", type=int, default=[0, 30, 60, 90, 119])
    parser.add_argument("--oracle", type=Path, help="optional independent comparison file for skin.test.mjs")
    args = parser.parse_args()
    if args.output.suffix.lower() != ".html" or args.output.exists():
        parser.error("Choose an unused HTML path")
    if args.oracle and (args.oracle.exists() or args.oracle.resolve() == args.output.resolve()):
        parser.error("Choose a separate unused oracle path")
    from .mara import Skin

    try:
        skin = Skin(args.identity, args.project)
        data, truth = sample(skin, args.height, args.frames, bool(args.oracle))
    except (ValueError, OSError, KeyError) as exc:
        parser.error(str(exc))
    payload = encode(data)
    page = standalone(payload)
    if args.oracle:
        with args.oracle.open("xb") as f:
            f.write(gzip.compress(sha256(payload).digest() + truth, compresslevel=2, mtime=0))
    with args.output.open("x", encoding="utf-8") as f:
        f.write(page)
    print(json.dumps(dict(samples=len(data["samples"]), anchors=len(data["rgba"]),
                          bindingSha256=skin.binding, bytes=args.output.stat().st_size)))


if __name__ == "__main__":
    main()
