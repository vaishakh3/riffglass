"""Riffglass shot to Blender 4.3. Geometry, motion and camera only.

The SDK evaluates the editable source in sample.mjs. This small reader handles
its indexed, shared-attribute, unquantized animation GLBs for a single shot.
It is intentionally not a general-purpose glTF importer or a shader library.
"""

import json
import math
from pathlib import Path
import struct
import subprocess
import tempfile
from typing import NamedTuple

import numpy as np

# Native XYZ, metres, Y up, front +Z. A proper rotation, preserving winding.
BASIS = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1]], float)


class Part(NamedTuple):
    name: str
    faces: np.ndarray  # triangle indices into the actor's shared vertex array
    info: dict  # SDK material factors, texture references and extras


class Pose(NamedTuple):
    vertices: np.ndarray  # native world space
    normals: np.ndarray
    weights: dict  # named, effective shape weights
    joints: dict  # named joint world transforms, before inverse bind


class Frame(NamedTuple):
    poses: dict
    camera: np.ndarray  # camera-to-world
    optics: dict  # glTF projection parameters


def _unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def _transform(node):
    if "matrix" in node:
        return np.array(node["matrix"]).reshape(4, 4).T
    x, y, z, w = _unit(np.asarray(node.get("rotation", [0, 0, 0, 1]), float))
    out = np.eye(4)
    out[:3, :3] = [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ]
    out[:3, :3] *= node.get("scale", 1)
    out[:3, 3] = node.get("translation", 0)
    return out


def _sample(keys, frame, path):
    i = math.floor(frame)
    t = frame - i
    a = keys[i]
    if t == 0:
        return a
    b = keys[i + 1]
    if path == "rotation":
        # glTF LINEAR interpolates rotations on the shortest spherical arc.
        dot = a @ b
        if dot < 0:
            b, dot = -b, -dot
        if dot < 0.9995:
            angle = math.acos(dot)
            return (a * math.sin((1 - t) * angle) + b * math.sin(t * angle)) / math.sin(angle)
    return a + (b - a) * t


class Actor:
    def __init__(self, source, index):
        d, read = source.gltf, source.accessor
        node = d["nodes"][index]
        self.index = index
        mesh = d["meshes"][node["mesh"]]
        primitives = mesh["primitives"]
        attrs = {}
        self.parts = []

        # Shared geometry can have per-material tangent targets only on mapped primitives.
        def geometry(p):
            return [(t["POSITION"], t["NORMAL"]) for t in p.get("targets", [])]

        for p in primitives:
            if p.get("mode", 4) != 4 or geometry(p) != geometry(primitives[0]):
                raise ValueError("Expected shared morph targets and indexed triangles")
            for key, value in p["attributes"].items():
                if attrs.setdefault(key, value) != value:
                    raise ValueError("Expected shared per-actor attributes")
            material = d["materials"][p["material"]]
            name = p.get("extras", {}).get("riffglassPart", material["name"])
            self.parts.append(Part(name, read(p["indices"]).reshape(-1, 3), material))
        self.vertices = read(attrs["POSITION"])
        self.normals = read(attrs["NORMAL"])
        self.colors = read(attrs["COLOR_0"]) if "COLOR_0" in attrs else None
        self.uvs = read(attrs["TEXCOORD_0"]) if "TEXCOORD_0" in attrs else None
        self.shapes = mesh.get("extras", {}).get("targetNames", [])
        self.defaults = mesh.get("weights", np.zeros(len(self.shapes)))
        self.deltas = [(read(t["POSITION"]), read(t["NORMAL"])) for t in primitives[0].get("targets", [])]
        if len(self.shapes) != len(self.deltas):
            raise ValueError("Missing SDK morph names")
        self.name = node["name"]
        self.joints = {}
        if "skin" in node:
            skin = d["skins"][node["skin"]]
            self.name = skin["name"]
            self.joints = {d["nodes"][j]["name"].removeprefix(self.name + "-"): j for j in skin["joints"]}
            self.inverse = read(skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1)
            indices, weights = read(attrs["JOINTS_0"]), read(attrs["WEIGHTS_0"])
            if not np.allclose(weights.sum(1), 1) or indices.max() >= len(self.joints):
                raise ValueError("Invalid skin influences")
            # Cache each joint's scalar influence, including an optional lip child.
            self.shares = [
                (weights * (indices == j)).sum(1, keepdims=True) for j in range(len(self.joints))
            ]

    def pose(self, nodes, world):
        weights = dict(
            zip(self.shapes, map(float, nodes[self.index].get("weights", self.defaults)), strict=True)
        )
        points, normals = self.vertices.astype(float), self.normals.astype(float)
        for value, (dp, dn) in zip(weights.values(), self.deltas):
            if value:
                points += value * dp
                normals += value * dn
        joints = {name: world[j] for name, j in self.joints.items()}
        if joints:
            # Each joint already carries the actor's full parent placement.
            # Riffglass rotates normals with the weighted linear map (w=0).
            moved, turned = np.zeros_like(points), np.zeros_like(normals)
            for m, inv, share in zip(joints.values(), self.inverse, self.shares):
                transform = m @ inv
                moved += (points @ transform[:3, :3].T + transform[:3, 3]) * share
                turned += (normals @ transform[:3, :3].T) * share
        else:
            transform = world[self.index]
            moved = points @ transform[:3, :3].T + transform[:3, 3]
            turned = normals @ transform[:3, :3].T
        return Pose(moved, _unit(turned), weights, joints)


class Source:
    @classmethod
    def load(cls, repo, project, target, width, height, *, subdivisions=1):
        """Compile once, then evaluate the same actor tables at any frame."""
        args = [
            "node",
            "--max-old-space-size=1584",
            str(Path(__file__).with_name("sample.mjs")),
            str(Path(repo).resolve()),
            str(Path(project).resolve()),
            target,
            str(width),
            str(height),
            str(subdivisions),
        ]
        scene = cls(subprocess.check_output(args))
        scene.args = args
        return scene

    def __init__(self, stream):
        header, glb = stream.split(b"\n", 1)
        meta = json.loads(header)
        self.frames, self.fps, self.seconds = meta["frames"], meta["fps"], meta["seconds"]
        self.width, self.height = meta["width"], meta["height"]
        self.subdivisions = meta["subdivisions"]
        magic, version, length, size, kind = struct.unpack_from("<4sIII4s", glb)
        if (magic, version, length, kind) != (b"glTF", 2, len(glb), b"JSON"):
            raise ValueError("Invalid SDK stream")
        self.gltf = d = json.loads(glb[20 : 20 + size])
        self.data = memoryview(glb)[28 + size :]
        if "KHR_mesh_quantization" in d.get("extensionsUsed", []):
            raise ValueError("Use unpacked source meshes for this adapter")
        actors = [Actor(self, i) for i, n in enumerate(d["nodes"]) if "mesh" in n]
        self.actors = {a.name: a for a in actors}
        (self.camera_index,) = [i for i, n in enumerate(d["nodes"]) if "camera" in n]
        self.tracks = []
        self.grid = None
        for anim in d.get("animations", []):
            for channel in anim["channels"]:
                sampler = anim["samplers"][channel["sampler"]]
                target = channel["target"]
                times = self.accessor(sampler["input"]).ravel()
                count = (self.frames - 1) * self.subdivisions + 1
                regular = np.asarray(np.arange(count) / (self.fps * self.subdivisions), dtype="<f4")
                if (
                    sampler.get("interpolation", "LINEAR") != "LINEAR"
                    or times.size < count + 1
                    or not np.all(np.diff(times) > 0)
                    or not np.isfinite(times).all()
                    or not np.isin(regular, times[:-1]).all()
                    or times[-2] != regular[-1]
                    or times[-1] != np.float32(self.frames / self.fps)
                ):
                    raise ValueError("Expected a shared increasing SDK grid with one terminal hold")
                if self.grid is None:
                    self.grid = times
                elif not np.array_equal(self.grid, times):
                    raise ValueError("Shot channels have different time grids")
                values = self.accessor(sampler["output"]).reshape(times.size, -1).astype(float)
                self.tracks.append((target, values))

    def view(self, index):
        v = self.gltf["bufferViews"][index]
        start = v.get("byteOffset", 0)
        return self.data[start : start + v["byteLength"]]

    def accessor(self, index):
        a = self.gltf["accessors"][index]
        dtype = np.dtype({5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}[a["componentType"]])
        cols = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]]
        view = a["bufferView"]
        stride = self.gltf["bufferViews"][view].get("byteStride", cols * dtype.itemsize)
        x = np.ndarray(
            (a["count"], cols),
            dtype,
            buffer=self.view(view),
            offset=a.get("byteOffset", 0),
            strides=(stride, dtype.itemsize),
        )
        return x.astype("f4") / np.iinfo(dtype).max if a.get("normalized") else x

    def at(self, frame):
        """Frame zero starts at t=0. The last pose holds through shot end."""
        if not 0 <= frame < self.frames:
            raise ValueError(f"Frame {frame} outside this shot")
        d = self.gltf
        nodes = [dict(n) for n in d["nodes"]]
        camera = d["cameras"][0]
        optics = camera[camera["type"]].copy()
        # Extra authored instants need not land on the uniform display grid.
        # The writer rounds all input samples to float32 seconds in GLB.
        index = 0
        if self.grid is not None:
            t = np.float32(min(frame, self.frames - 1) / self.fps)
            index = np.interp(t, self.grid, np.arange(len(self.grid)))
        for target, keys in self.tracks:
            path = target["path"]
            value = _sample(keys, index, path)
            if path == "pointer":
                key = target["extensions"]["KHR_animation_pointer"]["pointer"]
                if key.startswith("/cameras/0/"):
                    optics[key.split("/")[-1]] = float(value[0])
            else:
                nodes[target["node"]][path] = value
        world = {}

        def visit(i, parent):
            world[i] = parent @ _transform(nodes[i])
            for child in nodes[i].get("children", []):
                visit(child, world[i])

        for root in d["scenes"][d["scene"]]["nodes"]:
            visit(root, np.eye(4))
        return Frame(
            {k: a.pose(nodes, world) for k, a in self.actors.items()}, world[self.camera_index], optics
        )

    def verify(self, frame, reference=None):
        """Compare to a static SDK freeze, by triangle corner to allow reindexing."""
        if reference is None:
            reference = Source(subprocess.check_output([*self.args, str(frame)]))
        a, b = self.at(frame), reference.at(0)
        if a.poses.keys() != b.poses.keys() or a.optics.keys() != b.optics.keys():
            raise ValueError("Freeze actor list or camera type differs")
        for key in ("materials", "samplers", "textures"):
            if self.gltf.get(key) != reference.gltf.get(key):
                raise ValueError(f"Freeze {key} differ")
        for x, y in zip(self.gltf.get("images", []), reference.gltf.get("images", []), strict=True):
            if self.view(x["bufferView"]) != reference.view(y["bufferView"]):
                raise ValueError("Freeze texture pixels differ")
        result = dict(
            frame=frame,
            corners=0,
            maxMetres=0.0,
            maxNormalVector=0.0,
            maxUV=0.0,
            maxColor=0.0,
            maxCameraMatrix=float(np.abs(a.camera - b.camera).max()),
            maxProjection=max(abs(a.optics[k] - b.optics[k]) for k in a.optics),
        )
        for key, actor in self.actors.items():
            other = reference.actors[key]
            for part, frozen in zip(actor.parts, other.parts, strict=True):
                if part.name != frozen.name or part.faces.shape != frozen.faces.shape:
                    raise ValueError(f"Freeze topology differs on {key}/{part.name}")
                result["corners"] += part.faces.size
                for field, x, y in [
                    ("maxMetres", a.poses[key].vertices, b.poses[key].vertices),
                    ("maxNormalVector", a.poses[key].normals, b.poses[key].normals),
                    ("maxUV", actor.uvs, other.uvs),
                    ("maxColor", actor.colors, other.colors),
                ]:
                    if x is None and y is None:
                        continue
                    delta = x[part.faces] - y[frozen.faces]
                    result[field] = max(result[field], float(np.linalg.norm(delta, axis=-1).max()))
        return result


def _floats(values):
    return np.ascontiguousarray(values, dtype=np.float32).ravel()


class Bridge:
    """Install the actor geometry into the current Blender scene. Call apply(i)
    before each still. No persistent handler, lighting or render settings policy.
    """

    def __init__(self, source, material, *, face_archive=None, face_strength=1.0):
        import bpy

        self.source = source
        self.face_subdivision = None
        if face_archive is not None:
            from face_subdivision import FaceSubdivision

            self.face_subdivision = FaceSubdivision(
                source.actors["face"],
                face_archive,
                brows=source.actors.get("brows"),
                strength=face_strength,
            )
        self.scene = scene = bpy.context.scene
        self.objects = {}
        self.images = {}
        scene.render.resolution_x, scene.render.resolution_y = source.width, source.height
        scene.render.resolution_percentage = 100
        scene.render.pixel_aspect_x = scene.render.pixel_aspect_y = 1
        scene.render.fps = round(source.fps)
        scene.render.fps_base = round(source.fps) / source.fps
        scene.frame_start, scene.frame_end = 0, source.frames - 1
        self.camera = bpy.data.objects.new("Mira Camera", bpy.data.cameras.new("Riffglass"))
        scene.collection.objects.link(self.camera)
        scene.camera = self.camera
        for name, actor in source.actors.items():
            mesh = bpy.data.meshes.new(name)
            obj = bpy.data.objects.new(name, mesh)
            self.objects[name] = obj
            scene.collection.objects.link(obj)
            for part in actor.parts:
                mesh.materials.append(material(name, part.name, part.info, self._maps(part.info)))
            # Only the presenter skin uses the welded display topology.
            detail = self.face_subdivision if name == "face" else None
            if detail is None:
                corners = np.concatenate([part.faces for part in actor.parts]).astype(np.intc).ravel()
                slots = np.repeat(
                    np.arange(len(actor.parts), dtype=np.intc), [len(p.faces) for p in actor.parts]
                )
                mesh.vertices.add(len(actor.vertices))
            else:
                corners = detail.faces.ravel()
                slots = detail.slots
                mesh.vertices.add(detail.vertex_count)
            mesh.loops.add(len(corners))
            loops = mesh.attributes.get(".corner_vert") or mesh.attributes.new(
                ".corner_vert", "INT", "CORNER"
            )
            loops.data.foreach_set("value", corners)
            mesh.polygons.add(len(corners) // 3)
            mesh.polygons.foreach_set("loop_start", np.arange(0, len(corners), 3, dtype=np.intc))
            attr = mesh.attributes.get("material_index") or mesh.attributes.new(
                "material_index", "INT", "FACE"
            )
            attr.data.foreach_set("value", slots)
            if actor.uvs is not None:
                uv = actor.uvs[corners] if detail is None else detail.loop_uv.copy()
                uv[:, 1] = 1 - uv[:, 1]  # glTF uses an upper-left image origin
                mesh.uv_layers.new(name="UVMap", do_init=False).uv.foreach_set("vector", _floats(uv))
            if actor.colors is not None:
                colors = mesh.color_attributes.new(name="COLOR_0", type="FLOAT_COLOR", domain="POINT")
                colors.data.foreach_set("color", _floats(actor.colors))
            mesh.shade_smooth()
        self.apply(0, initialize=True)

    def _maps(self, info):
        import bpy

        d = self.source.gltf
        pbr = info["pbrMetallicRoughness"]
        maps = {}
        for name, ref in [
            ("texture", pbr.get("baseColorTexture")),
            ("surfaceMap", pbr.get("metallicRoughnessTexture")),
            ("shadeMap", info.get("occlusionTexture")),
            ("normalMap", info.get("normalTexture")),
            ("glowMap", info.get("emissiveTexture")),
        ]:
            if ref is None:
                continue
            index = d["textures"][ref["index"]]["source"]
            space = "sRGB" if name in ("texture", "glowMap") else "Non-Color"
            key = index, space
            if key not in self.images:
                image = d["images"][index]
                if image["mimeType"] != "image/png":
                    raise ValueError("Expected an embedded SDK PNG")
                with tempfile.TemporaryDirectory() as temp:
                    path = Path(temp) / f"Riffglass-{index}-{name}.png"
                    path.write_bytes(self.source.view(image["bufferView"]))
                    packed = bpy.data.images.load(str(path), check_existing=False)
                    packed.colorspace_settings.name = space
                    packed.pack()
                    self.images[key] = packed
            maps[name] = self.images[key]
        return maps

    def apply(self, frame, *, initialize=False, adjust=None):
        """Update the mesh buffers in place and return the native-space Frame."""
        from mathutils import Matrix

        snapshot = self.source.at(frame)
        if adjust is not None:
            snapshot = adjust(snapshot)
        self.current = snapshot
        self.camera.matrix_world = Matrix((BASIS @ snapshot.camera).tolist())
        cam, lens = self.camera.data, snapshot.optics
        cam.sensor_fit = "VERTICAL"
        if "yfov" in lens:
            cam.type = "PERSP"
            cam.sensor_height = 24
            cam.lens = 12 / math.tan(lens["yfov"] / 2)
        else:
            cam.type = "ORTHO"
            cam.ortho_scale = 2 * lens["ymag"]
        cam.clip_start, cam.clip_end = lens["znear"], lens["zfar"]
        for name, obj in self.objects.items():
            pose, mesh = snapshot.poses[name], obj.data
            # Keep the SDK snapshot unchanged for the original cornea and rig bindings.
            points, normals = pose.vertices, pose.normals
            if self.face_subdivision is not None and name == "face":
                points = self.face_subdivision.evaluate(points)
                normals = self.face_subdivision.normals(points)
            mesh.attributes["position"].data.foreach_set("vector", _floats(points @ BASIS[:3, :3].T))
            mesh.update(calc_edges=initialize)
            mesh.normals_split_custom_set_from_vertices(normals @ BASIS[:3, :3].T)
        self.scene.frame_set(math.floor(frame), subframe=frame % 1)
        return snapshot

    def attachment(self, actor="hair", joint="head", *, blender_local=False):
        """Blender matrix for a rigid detail authored in absolute rest metres.

        Use blender_local=True if you already converted points to [x,-z,y].
        Use the default for points in the original Riffglass coordinates.
        """
        from mathutils import Matrix

        model = self.source.actors[actor]
        bind = model.inverse[list(model.joints).index(joint)]
        m = BASIS @ self.current.poses[actor].joints[joint] @ bind
        return Matrix((m @ BASIS.T if blender_local else m).tolist())
