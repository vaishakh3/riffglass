"""Rebuild Mira's small CC0 topology input from verified upstream text.

The portrait builder itself is offline. This optional audit step selects only
the upper-neck and head faces, preserves OBJ indices and discards other data.
"""
import argparse
from collections import defaultdict
from hashlib import sha256
import gzip
import json
from pathlib import Path
from urllib.request import urlopen

REV = "a8bc2d54ff0ac92e78ff71431b1023eda42bf482"
BASE = f"https://raw.githubusercontent.com/makehumancommunity/makehuman/{REV}/"
HERE = Path(__file__).resolve().parent


def fetch_inputs(local):
    rows = (HERE / "inputs.sha256").read_text().splitlines()
    for row in rows:
        digest, name = row.split()
        if local is None:
            with urlopen(BASE + name, timeout=40) as source:
                data = source.read(2_000_000)
        else:
            data = (local / name).read_bytes()
        if sha256(data).hexdigest() != digest:
            raise ValueError("Unexpected SHA-256 for " + name)
        yield Path(name).stem, data.decode("utf-8")


def cycle(graph, start):
    ring = [start]
    for _ in range(len(graph) - 1):
        ring.append(graph[ring[-1]])
    if len(set(ring)) != len(graph) or graph[ring[-1]] != start:
        raise ValueError("Unexpected boundary")
    return ring


def topology(obj):
    vertices, uvs, faces = [None], [None], []
    group = None
    for line in obj.splitlines():
        row = line.split()
        if not row:
            continue
        op, *args = row
        if op == "v":
            vertices.append(list(map(float, args)))
        elif op == "vt":
            uvs.append(list(map(float, args)))
        elif op == "g":
            group = args[0]
        elif op == "f" and group == "body":
            q = [[int(i) for i in corner.split("/")] for corner in args]
            if all(vertices[i][1] >= 6 for i, _ in q):
                faces.append(q)
    ids = sorted({i for q in faces for i, _ in q})
    vt = sorted({j for q in faces for _, j in q})
    if (len(ids), len(vt), len(faces)) != (4244, 4435, 4220):
        raise ValueError("Unexpected head topology")

    def region(u, v):
        if v < .14:
            return "mouth"
        if u < .08:
            return "r-eye"
        if u < .16:
            return "l-eye"
        return "neck" if v > .90 else "skin"

    sides, regions = {}, defaultdict(list)
    for index, q in enumerate(faces):
        label, = {region(*uvs[j]) for _, j in q}
        regions[label].append(index)
        quad = [i for i, _ in q]
        for corner in range(4):
            a, b, c, d = quad[corner:] + quad[:corner]
            sides[a, b] = (label, c, d)
    neck = {a: b for a, b in sides if (b, a) not in sides}
    if len(neck) != 46:
        raise ValueError("Unexpected neck cut")
    rings = {}
    # Preserve ring order from the donor's UV seam to the visible lip and lid.
    for tag in ("mouth", "l-eye", "r-eye"):
        edges = {a: b for (a, b), (label, _, _) in sides.items()
                 if label == tag and sides[b, a][0] == "skin"}
        first = min(edges, key=lambda i: vertices[i][:2])
        ring = cycle(edges, first)
        rows = [ring]
        for _ in range(7):
            cells = [sides[b, a] for a, b in zip(ring, ring[1:] + ring[:1])]
            if any(d != cells[(k + 1) % len(ring)][1] for k, (_, _, d) in enumerate(cells)):
                raise ValueError("Unexpected ring at " + tag)
            ring = [c for _, c, _ in cells]
            rows.append(ring)
        rings[tag] = rows
    return dict(v=[[i, *vertices[i]] for i in ids], vt=[[j, *uvs[j]] for j in vt],
                f=faces, neck=cycle(neck, min(neck)), regions=regions, rings=rings)


def build(items):
    name, obj = next(items)
    if name != "base":
        raise ValueError("Expected the base mesh first")
    head = topology(obj)
    ids = {i for i, *_ in head["v"]}
    shapes = {}
    for name, data in items:
        if "explicitly released as CC0" not in data or "basemesh hm08" not in data:
            raise ValueError("Unexpected target header for " + name)
        rows = []
        for line in data.splitlines():
            if line and line[0].isdigit():
                zero, *delta = line.split()
                index = int(zero) + 1
                if index in ids:
                    rows.append([index, *map(float, delta)])
        if not rows:
            raise ValueError("Empty head shape " + name)
        shapes[name] = rows
    raw = json.dumps(dict(head=head, shapes=shapes), separators=(",", ":"), sort_keys=True,
                     allow_nan=False).encode("ascii")
    return raw


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--source", type=Path, help="local root of the pinned MakeHuman checkout")
    mode.add_argument("--fetch", action="store_true", help="read pinned text files into memory over HTTPS")
    parser.add_argument("--write", type=Path, help="write a new archive instead of checking the bundled one")
    args = parser.parse_args()
    result = build(fetch_inputs(args.source))
    if args.write:
        with args.write.open("xb") as dest:
            dest.write(gzip.compress(result, compresslevel=9, mtime=0))
    elif result != gzip.decompress((HERE / "portrait.json.gz").read_bytes()):
        raise ValueError("The regenerated portrait differs from the bundled input")
    print("Uncompressed portrait SHA-256", sha256(result).hexdigest())
