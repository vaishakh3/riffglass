"""Attach a sparse, observed albedo field to the generated Mara skin in source-camera space."""

import argparse
from dataclasses import asdict, dataclass
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path

import numpy as np
from PIL import Image

import timing
from portrait import asset, fit, texture
from portrait.source import read_bytes, decode
from timing import require
from validate_portrait import world
from .reference import Camera, project


def camera(info, height):
    w, h = info["source"]["width"], info["source"]["height"]
    require(type(height) is int and 96 <= height <= 192 and 0 < w <= h <= 6000, "Expected a portrait at 96–192 px")
    width = round(w * height / h)
    lens = info["sourceCamera"]
    cx, cy = lens["principal"]
    return Camera(width, height, lens["f"] * width / w, lens["f"] * height / h,
                  (cx + 0.5) * width / w, (cy + 0.5) * height / h, 0.01, 100.0)


def view(points, lens):
    xyz = (points - fit.ORIGIN / 1000) @ np.asarray(lens["R"]).T + np.asarray(lens["t"]) / 1000
    xyz[:, 2] *= -1
    require(np.isfinite(xyz).all() and (xyz[:, 2] > 0.01).all(), "Invalid portrait coordinates")
    return xyz


def screen(cam, xyz):
    return [cam.cx, cam.cy] + xyz[:, :2] * [cam.fx, -cam.fy] / xyz[:, 2:]


def hits(cam, xyz, tri):
    """One nearest hit per staggered two-pixel cell. Break exact ties by source triangle index."""
    xy = screen(cam, xyz) - 0.5
    fragments = []
    for x, y, i, w in texture._raster(xy, tri, (cam.height, cam.width)):
        keep = (y % 2 == 0) & (x % 2 == (y // 2) % 2)
        fragments.append((y[keep] * cam.width + x[keep], i[keep], w[keep]))
    require(fragments, "Empty projected face")
    pixel, i, w = map(np.concatenate, zip(*fragments))
    weights = w / xyz[tri[i], 2]
    inv = weights.sum(axis=1)
    order = np.lexsort((i, -inv, pixel))
    nearest = order[np.unique(pixel[order], return_index=True)[1]]
    return pixel[nearest], i[nearest], weights[nearest] / inv[nearest, None]


def mix(corners, bary):
    return np.einsum("ijk,ij->ik", corners, bary)


def edges(corners):
    return (corners[:, 1:] - corners[:, :1]).transpose(0, 2, 1)


@dataclass(frozen=True)
class Anchors:
    ids: np.ndarray
    bary: np.ndarray
    axes: np.ndarray
    texels: np.ndarray
    rgba: np.ndarray

    def digest(self):
        h = sha256()
        for field in (self.ids, self.bary, self.axes, self.texels, self.rgba):
            h.update(np.ascontiguousarray(field, dtype="<f8"))
        return h.hexdigest()

    def pose(self, xyz, tri):
        corners = xyz[tri[self.ids]]
        e = edges(corners)
        normal = np.cross(e[:, :, 0], e[:, :, 1])
        length = np.linalg.norm(normal, axis=1)
        require((length > 1e-14).all(), "Collapsed anchor triangle")
        # Same edge transport as triangle_transform. No scaling along the unit normal.
        axes = np.concatenate((e @ self.axes, (normal * (0.00015 / length[:, None]))[:, :, None]), axis=2)
        return mix(corners, self.bary), axes @ axes.transpose(0, 2, 1)


def anchor(cam, xyz, tri, uv, coverage, albedo):
    pixel, i, bary = hits(cam, xyz, tri)
    texels = np.floor(mix(uv[tri[i]], bary) * coverage.shape[::-1]).astype(int)
    require(((texels >= 0) & (texels < coverage.shape[::-1])).all(), "Invalid face UV")
    observed = coverage[texels[:, 1], texels[:, 0]] == texture.CODES["observed"]
    i, bary, texels = i[observed], bary[observed], texels[observed]
    require(len(i), "No observed samples on the fitted face")
    corners = xyz[tri[i]]
    centre = mix(corners, bary)
    p = pixel[observed]
    target = np.column_stack((p % cam.width, p // cam.width)) + 0.5
    error = float(np.max(np.abs(screen(cam, centre) - target)))
    require(error < 1e-7, "Anchor reprojection failed")

    # Solve for 1.4 pixel standard deviations along each projected screen axis.
    # Freeze these coefficients in triangle space for every subsequent pose.
    e = edges(corners)
    z = centre[:, 2:]
    d = (e[:, :2] - (centre[:, :2] / z)[:, :, None] * e[:, 2:]) / z[:, :, None]
    axes = 1.4 * np.linalg.inv(d * np.array([cam.fx, -cam.fy])[None, :, None])
    # Reject grazing samples that would bridge several facial features on rotation.
    keep = np.linalg.norm(e @ axes, axis=1).max(axis=1) <= 0.009
    require(keep.any(), "No suitable facial tangents")
    texels = texels[keep]
    rgb = texture._LINEAR[albedo[texels[:, 1], texels[:, 0], :3]]
    colors = np.column_stack((rgb, np.full(len(rgb), 0.95)))
    return Anchors(i[keep], bary[keep], axes[keep], texels, colors), error


def receiver(cam, xyz, tri):
    """A face-only mask with 1 mm of self-depth bias to admit the attached layer."""
    inv = texture._front(screen(cam, xyz) - 0.5, xyz[:, 2], tri, (cam.height, cam.width))
    depth = np.full(inv.shape, cam.near)
    depth[inv > 0] = 1 / inv[inv > 0].astype(float) + 0.001
    return depth


def composite(cam, means, cov, rgba, depth):
    """Batch the reference equations for small footprints. Never build a splat × image tensor."""
    splats, stats = project(cam, means, cov)
    require(splats, "No projected skin")
    bounds = np.array([s["bounds"] for s in splats])
    w, h = (bounds[:, 2:] - bounds[:, :2]).T
    ends = np.cumsum(w * h)
    require(ends[-1] <= 1_000_000, "Overlarge skin footprints")
    j = np.repeat(np.arange(len(splats)), w * h)
    offset = np.arange(len(j)) - (ends - w * h)[j]
    x = bounds[j, 0] + offset % w[j]
    y = bounds[j, 1] + offset // w[j]

    def gather(key):
        return np.array([s[key] for s in splats])[j].T

    dx, dy = np.array([x, y]) + 0.5 - gather("center")
    a, b, c = gather("conic")
    sx, sy = gather("slope")
    q = a * dx**2 + 2 * b * dx * dy + c * dy**2
    z = gather("depth") + sx * dx + sy * dy
    inside = (q <= 9) & (z >= cam.near) & (z <= cam.far)
    keep = inside & (z < depth[y, x])
    stats.update(tested=int((q <= 9).sum()), clipped=int(((q <= 9) & ~inside).sum()),
                 occluded=int((inside & ~keep).sum()), blended=int(keep.sum()),
                 offSurface=int((inside & (depth[y, x] == cam.near)).sum()))
    stats["behindSkin"] = stats["occluded"] - stats["offSurface"]
    ids = gather("id")[keep]
    stats["contributing"] = len(np.unique(ids))
    alpha = rgba[ids, 3] * gather("gain")[keep] * np.exp(-0.5 * q[keep])
    src = np.column_stack((rgba[ids, :3] * alpha[:, None], alpha))
    pixel = (y * cam.width + x)[keep]
    order = np.argsort(pixel, kind="stable")
    keys, starts, counts = np.unique(pixel[order], return_index=True, return_counts=True)
    out = np.zeros((cam.height * cam.width, 4))
    for k in range(counts.max(initial=0)):
        live = counts > k
        t = order[starts[live] + k]
        dest = keys[live]
        out[dest] = src[t] + (1 - alpha[t, None]) * out[dest]
    return out.reshape(cam.height, cam.width, 4), splats, stats

def atlas(identity, info, name):
    data = read_bytes(identity / (name + ".png"), asset.LIMIT)
    require(sha256(data).hexdigest() == info["assets"][name], "Changed " + name + " atlas")
    with Image.open(BytesIO(data)) as image:
        modes = ("RGB", "RGBA") if name == "albedo" else ("L",)
        require(image.mode in modes and image.size == (info["textureSize"],) * 2, "Invalid " + name + " atlas")
        return np.asarray(image)


class Skin:
    """Bind once at 120 px high. Neither the output size nor the speech keys enter the binding."""
    def __init__(self, identity, project):
        identity, project = Path(identity), Path(project)
        info = self.info = asset.manifest(identity, "mara")
        perf = decode(read_bytes(project / "performance.json", 1 << 20))
        require(all(perf["identity"].get(k) == info[k] for k in ("id", "format", "rig", "sha256", "neutralSha256"))
                and (perf["fps"], perf["frames"]) == (24, 120), "Expected the matching 24 Hz Mara take")
        timings = decode(read_bytes(project.parent / "timing.json", 2 << 20))
        self.take = timing.seal(project)
        require(timings["schema"] == "presenter.timing/1" and timings["take"] == self.take,
                "Rebuild timing.json for this take")
        self.shot = timing.Shot(read_bytes(project / "main.rg", 1 << 20).decode())
        part = info["models"]["face"]
        path = project / "face.glb"
        require(not path.is_symlink() and path.is_file() and path.stat().st_size == part["bytes"]
                and perf["models"]["face"] == part and timing.digest(path) == part["sha256"],
                "Changed facial geometry")
        mesh = timing.Mesh(path)
        try:
            self.base = mesh.attr("Face").astype(float)
            self.tri = asset._triangles(mesh, "Face", len(self.base))
            self.deltas = {key: delta.astype(float) for key, delta in mesh.deltas("Face")}
            uv = mesh.attr("Face", "TEXCOORD_0").astype(float)
            ids, _ = timing.landmark_map(timing.HERE, mesh)
            self.lips = [ids[521], ids[524]]
        finally:
            mesh.buf.close()
        self.rest = view(self.base, info["sourceCamera"])
        self.anchors, self.error = anchor(camera(info, 120), self.rest, self.tri, uv,
                                          atlas(identity, info, "coverage"), atlas(identity, info, "albedo"))
        self.binding = self.anchors.digest()
        require(len(timings["frames"]) == 120 and timings["fps"] == 24, "Expected 120 measured poses")
        self.seals = [s["frame"] for s in perf["lipContact"]["fullSeals"]]
        require(timings["fullSealFrames"] == self.seals, "Contact probes disagree with the take")
        self.gaps = np.array([f["mouthGapMm"] for f in timings["frames"]])
        self.open = int(np.argmax(self.gaps))
        # Use the film-camera up axis for the same signed metric as timing.geometry,
        # independently of the source lens and extra turn used for the skin display.
        front = timing.unit(self.shot.eye - self.shot.world(self.base[self.lips].mean(axis=0)))
        self.up = np.cross(front, timing.unit(np.cross([0, 1, 0], front)))

    def evaluate(self, frame, yaw, height):
        require(frame is None or type(frame) is int and 0 <= frame < 120, "Expected rest or a displayed frame")
        require(-15 <= yaw <= 15, "Yaw offset must be within ±15°")
        cam = camera(self.info, height)
        points = self.base if frame is None else world(self.base, self.deltas, "face", self.shot, frame)
        gap = None
        if frame is not None:
            gap = 1000 * float(self.up[frame] @ np.subtract(*points[self.lips]))
            require(abs(gap - self.gaps[frame]) < 0.001, "Lip motion disagrees with the take")
        if yaw:
            s, c = np.sin(np.deg2rad(yaw)), np.cos(np.deg2rad(yaw))
            pivot = self.shot.pivot
            points = (points - pivot) @ np.array([[c, 0, -s], [0, 1, 0], [s, 0, c]]) + pivot
        xyz = view(points, self.info["sourceCamera"])
        means, cov = self.anchors.pose(xyz, self.tri)
        depth = receiver(cam, xyz, self.tri)
        pixels, splats, stats = composite(cam, means, cov, self.anchors.rgba, depth)
        require(self.binding == self.anchors.digest(), "Attachment or albedo drifted during playback")
        stats["filmMouthGapMm"] = gap
        return cam, means, cov, depth, pixels, splats, stats

    def fixture(self, frame, yaw=0, height=120):
        cam, means, cov, depth, pixels, splats, stats = self.evaluate(frame, yaw, height)
        return dict(schema="presenter.splats/1", frame=frame, fps=24, camera=asdict(cam),
                    means=means.tolist(), covariance=cov.tolist(), rgba=self.anchors.rgba.tolist(),
                    meshDepth=depth.tolist(), pixels=pixels.tolist(), splats=splats, stats=stats,
                    bindingSha256=self.binding, take=self.take, yawDeg=yaw, identitySha256=self.info["sha256"])

    def audit(self, height=120, sheet=None):
        require(self.seals, "Need at least one verified closure")
        seal, opened = self.seals[0], self.open
        poses = [(None, 0), (seal, 0), (opened, 0), (opened, -15), (opened, 15)]
        seen, rows, stills = {}, [], []
        for key in poses + [poses[2], poses[1], poses[0], poses[4]]:
            frame, yaw = key
            cam, means, cov, depth, pixels, splats, stats = self.evaluate(frame, yaw, height)
            h = sha256()
            for data in (means, cov, depth, pixels):
                h.update(np.ascontiguousarray(data, dtype="<f8"))
            if key in seen:
                require(h.hexdigest() == seen[key], "Seeking changed the frame")
                continue
            seen[key] = h.hexdigest()
            require(stats["behindSkin"] and stats["contributing"], "Missing skin contributions or depth rejection")
            rows.append(dict(frame=frame, yawDeg=yaw, sampleSha256=h.hexdigest(), **stats))
            if sheet is not None:
                rgb = pixels[:, :, :3] + (1 - pixels[:, :, 3:]) * [0.025, 0.035, 0.038]
                stills.append(texture._encode(rgb))
        require(len(set(seen.values())) == 5, "Missing movement in the posed field")
        require(rows[1]["filmMouthGapMm"] <= 0.2, "Expected a sealed mouth")
        require(rows[2]["filmMouthGapMm"] > rows[1]["filmMouthGapMm"] + 3, "Insufficient lip movement")
        if sheet is not None:
            image = Image.fromarray(np.hstack(stills))
            image.resize((image.width * 3, image.height * 3), Image.Resampling.NEAREST).save(sheet, "PNG")
        return dict(identitySha256=self.info["sha256"], neutralSha256=self.info["neutralSha256"], take=self.take,
                    bindingSha256=self.binding, sourceSha256=self.info["source"]["sha256"],
                    sampledTriangles=len(np.unique(self.anchors.ids)), reprojectionMaxPx=self.error,
                    faceShapes=list(self.deltas), camera=asdict(cam), probes=rows, exactReplays=4)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("identity", type=Path)
    parser.add_argument("project", type=Path)
    parser.add_argument("--height", type=int, default=120)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--frame", metavar="rest|0..119")
    group.add_argument("--check", action="store_true")
    parser.add_argument("--yaw", type=float, default=0)
    parser.add_argument("--sheet", type=Path)
    args = parser.parse_args()
    if (args.check and args.yaw) or (args.sheet and not args.check):
        parser.error("--yaw requires an individual frame and --sheet requires --check")
    try:
        skin = Skin(args.identity, args.project)
        if args.check:
            data = skin.audit(args.height, args.sheet)
        else:
            frame = None if args.frame in (None, "rest") else int(args.frame)
            data = skin.fixture(frame, args.yaw, args.height)
    except (KeyError, ValueError, OSError) as exc:
        parser.error(str(exc))
    print(json.dumps(data, separators=(",", ":"), allow_nan=False))


if __name__ == "__main__":
    main()
