"""Small, indexed glTF 2.0 writer for the procedural portrait assets.

All source points are in decimetres. Convert once to metres here. The
base and each expression share the same topology and tangent UV seams.
"""

from io import BytesIO
import json
import struct

import numpy as np
from PIL import Image


def unit(v):
    lengths = np.linalg.norm(v, axis=-1, keepdims=True)
    if not np.isfinite(lengths).all() or np.any(lengths < 1e-12):
        raise ValueError("Degenerate shading normal")
    return v / lengths


def linear(srgb):
    c = np.asarray(srgb, dtype=float) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def smooth(points, faces):
    a, b, c = points[faces].transpose(1, 0, 2)
    sums = np.zeros_like(points, dtype=float)
    n = np.cross(b - a, c - a)
    for indices in faces.T:
        np.add.at(sums, indices, n)
    return unit(sums)


def tangent_frame(uv, faces):
    """Split mirrored UV seams once and reuse their handedness for every pose."""
    a, b, c = uv.astype(np.float32).astype(float)[faces].transpose(1, 0, 2)
    u1, v1 = (b - a).T
    u2, v2 = (c - a).T
    area = u1 * v2 - u2 * v1
    sign = np.sign(area)
    sign[abs(area) <= np.finfo(np.float32).eps * (abs(u1 * v2) + abs(u2 * v1))] = 0
    # glTF texture rows run downwards. Green points up, against increasing V.
    flipped = sign > 0
    draw = faces.astype(np.intp)
    both = np.intersect1d(draw[flipped], draw[~flipped])
    remap = np.arange(len(uv))
    remap[both] = len(uv) + np.arange(len(both))
    draw[flipped] = remap[faces[flipped]]
    order = np.r_[np.arange(len(uv)), both]
    hand = np.ones(len(order))
    hand[draw[flipped]] = -1

    def project(v, n):
        return v - n * np.sum(v * n, axis=1, keepdims=True)

    def frame(points, normals):
        normals = unit(np.asarray(normals, dtype=float))
        p = points[faces].transpose(1, 0, 2)
        # Magnitude cancels during normalization. Zero UV area contributes nothing.
        du = ((p[1] - p[0]) * v2[:, None] - (p[2] - p[0]) * v1[:, None]) * sign[:, None]
        sums = np.zeros((len(order), 3))
        for k, idx in enumerate(draw.T):
            n = normals[faces[:, k]]

            # Weight each projected U direction by the angle at this corner.
            x, y = project(p[k - 1] - p[k], n), project(p[(k + 1) % 3] - p[k], n)
            angle = np.arctan2(np.linalg.norm(np.cross(x, y), axis=1), np.sum(x * y, axis=1))
            t = project(du, n)
            length = np.linalg.norm(t, axis=1, keepdims=True)
            np.add.at(sums, idx, angle[:, None] * t / np.where(length > 1e-20, length, 1))
        # No usable UV derivative. Choose a stable perpendicular to the normal.
        sums = project(sums, normals[order])
        missing = np.linalg.norm(sums, axis=1) < 1e-10
        n = normals[order[missing]]
        sums[missing] = np.cross(n, np.eye(3)[np.argmin(abs(n), axis=1)])
        return unit(sums)

    return order, draw, hand, frame


def glb(parts):
    """One named mesh per part. An expression attaches only where it moves."""
    doc = dict(
        asset=dict(version="2.0", generator="Riffglass / Mira"),
        scene=0,
        scenes=[dict(nodes=list(range(len(parts))))],
        buffers=[{}],
        bufferViews=[],
        accessors=[],
        materials=[],
        nodes=[],
        meshes=[],
    )
    data = bytearray()
    images = {}

    def buffer(binary, target=None):
        data.extend(bytes(-len(data) % 4))
        view = dict(buffer=0, byteOffset=len(data), byteLength=len(binary))
        if target:
            view["target"] = target
        doc["bufferViews"].append(view)
        data.extend(binary)
        return len(doc["bufferViews"]) - 1

    def accessor(values, bounds=False, index=False):
        values = np.asarray(values)
        if not np.isfinite(values).all():
            raise ValueError("Non-finite accessor")
        if index:
            dtype = "<u2" if values.max() < 65535 else "<u4"
            packed = values.astype(dtype).reshape(-1, 1)
            component = 5123 if dtype == "<u2" else 5125
        else:
            component = 5126
            packed = values.astype("<f4")
            if not np.isfinite(packed).all():
                raise ValueError("Accessor outside float32 range")
        layout = {1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4"}[packed.shape[1]]
        item = dict(
            bufferView=buffer(packed.tobytes(), 34963 if index else 34962),
            componentType=component,
            count=len(packed),
            type=layout,
        )
        if bounds:
            item.update(min=packed.min(axis=0).tolist(), max=packed.max(axis=0).tolist())
        doc["accessors"].append(item)
        return len(doc["accessors"]) - 1

    def texture(pixels):
        pixels = np.asarray(pixels)
        if (
            pixels.dtype != np.uint8
            or pixels.ndim != 3
            or pixels.shape[-1] != 3
            or min(pixels.shape) < 1
            or max(pixels.shape) > 1024
        ):
            raise ValueError("Expected a nonempty RGB8 texture of up to 1024 x 1024")
        key = (pixels.shape, pixels.tobytes())
        if key not in images:
            png = BytesIO()
            Image.fromarray(pixels).save(png, format="PNG", compress_level=6)
            doc.setdefault("samplers", [dict(magFilter=9729, minFilter=9987, wrapS=10497, wrapT=10497)])
            image = dict(bufferView=buffer(png.getvalue()), mimeType="image/png")
            if max(pixels.shape) > 512:
                image["extras"] = {"riffglassTexture": {"version": 1, "maxSide": 1024}}
            doc.setdefault("images", []).append(image)
            images[key] = len(images)
            doc.setdefault("textures", []).append(dict(source=images[key], sampler=0))
        return dict(index=images[key])

    if len({p["name"] for p in parts}) != len(parts):
        raise ValueError("Part names must be unique")
    for i, part in enumerate(parts):
        name = part["name"]
        points = np.asarray(part["positions"], dtype=float)
        faces = np.asarray(part["triangles"])
        if (
            points.shape != (len(points), 3)
            or faces.shape != (len(faces), 3)
            or not len(faces)
            or not np.issubdtype(faces.dtype, np.integer)
            or faces.min() < 0
            or faces.max() >= len(points)
        ):
            raise ValueError("Invalid geometry in " + name)
        normals = unit(np.asarray(part["normals"])) if "normals" in part else smooth(points, faces)
        if normals.shape != points.shape:
            raise ValueError("Wrong normal count in " + name)
        order, draw = slice(None), faces
        if "uv" in part:
            uv = np.asarray(part["uv"])
            if uv.shape != (len(points), 2) or not np.isfinite(uv).all():
                raise ValueError("Wrong UV count in " + name)
        if "normalMap" in part:
            if "uv" not in part:
                raise ValueError("Normal map needs UVs in " + name)
            order, draw, hand, frame = tangent_frame(uv, faces)
        attr = dict(POSITION=accessor(points[order] * 0.1, True), NORMAL=accessor(normals[order]))
        color = linear(list(bytes.fromhex(part["color"].removeprefix("#"))))
        pbr = dict(
            baseColorFactor=[*color.tolist(), 1],
            metallicFactor=float(part.get("metallic", 0)),
            roughnessFactor=float(part["roughness"]),
        )
        if "colors" in part:
            colors = np.asarray(part["colors"])
            if colors.shape != points.shape or colors.min() < 0 or colors.max() > 255:
                raise ValueError("Invalid vertex color in " + name)
            attr["COLOR_0"] = accessor(linear(colors[order]))
        if "uv" in part:
            attr["TEXCOORD_0"] = accessor(uv[order])
        mat = dict(name=name, pbrMetallicRoughness=pbr, doubleSided=bool(part.get("doubleSided", False)))
        if "bounce" in part or "glow" in part:
            mat["emissiveFactor"] = list(part.get("bounce", (1, 1, 1)))
        if "glow" in part:
            mat["emissiveTexture"] = texture(part["glow"])
        if "texture" in part:
            pbr["baseColorTexture"] = texture(part["texture"])
        if "surface" in part:
            pbr["metallicRoughnessTexture"] = texture(part["surface"])
        if "normalMap" in part:
            tangent = frame(points, normals)
            attr["TANGENT"] = accessor(np.column_stack((tangent, hand)))
            mat["normalTexture"] = dict(
                **texture(part["normalMap"]), scale=float(part.get("normalScale", 1))
            )
        if "occlusion" in part:
            mat["occlusionTexture"] = texture(part["occlusion"])
        doc["materials"].append(mat)
        prim = dict(attributes=attr, indices=accessor(draw, index=True), material=i)
        mesh = dict(name=name, primitives=[prim])
        poses = part.get("poses", {})
        if poses:
            mesh["extras"] = {"targetNames": list(poses)}
            prim["targets"] = []
            for key, moved in poses.items():
                moved = np.asarray(moved)
                if moved.shape != points.shape:
                    raise ValueError(f"Wrong target size for {name}.{key}")
                delta = 0.1 * (moved - points)
                if key in part.get("poseNormals", {}):
                    shifted = unit(np.asarray(part["poseNormals"][key]))
                else:
                    shifted = smooth(moved, faces)
                target = dict(
                    POSITION=accessor(delta[order], True), NORMAL=accessor((shifted - normals)[order])
                )
                if "normalMap" in part:
                    target["TANGENT"] = accessor(frame(moved, shifted) - tangent)
                prim["targets"].append(target)
        doc["meshes"].append(mesh)
        doc["nodes"].append(dict(name=name, mesh=i, extras={"riffglassPart": name}))
    doc["buffers"][0]["byteLength"] = len(data)
    data.extend(bytes(-len(data) % 4))
    header = json.dumps(doc, allow_nan=False, separators=(",", ":")).encode("utf-8")
    header += b" " * (-len(header) % 4)
    start = struct.pack("<4sII", b"glTF", 2, 28 + len(header) + len(data))
    return (
        start
        + struct.pack("<I4s", len(header), b"JSON")
        + header
        + struct.pack("<I4s", len(data), b"BIN\0")
        + data
    )
