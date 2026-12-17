"""Small float64 reference for perspective splats over an opaque depth buffer."""

from dataclasses import dataclass
import math

import numpy as np


def _require(ok, reason):
    if not ok:
        raise ValueError(reason)


def _numbers(data, shape, label):
    values = np.asarray(data, dtype=np.float64)
    _require(values.shape == shape and np.isfinite(values).all(), f"Expected finite {label} with shape {shape}")
    return values


@dataclass(frozen=True)
class Camera:
    width: int
    height: int
    fx: float
    fy: float
    cx: float
    cy: float
    near: float = 0.05
    far: float = 50000.0

    def __post_init__(self):
        _require(all(type(n) is int and n > 0 for n in (self.width, self.height)), "Invalid image dimensions")
        params = self.fx, self.fy, self.cx, self.cy, self.near, self.far
        _require(all(math.isfinite(v) for v in params) and self.fx > 0 and self.fy > 0 and 0 < self.near < self.far,
                 "Invalid camera intrinsics or clipping planes")


def _geometry(means, covariance):
    points = np.asarray(means, dtype=np.float64)
    _require(points.ndim == 2 and points.shape[1] == 3 and np.isfinite(points).all(), "Expected finite N×3 means")
    cov = _numbers(covariance, (len(points), 3, 3), "covariances")
    # A rotation can leave tiny absolute differences in an otherwise zero
    # cross term. Check them relative to each primitive's own scale.
    transpose = cov.transpose(0, 2, 1)
    scale = np.max(np.abs(cov), axis=(1, 2), keepdims=True)
    _require((np.abs(cov - transpose) <= 1e-12 * scale).all(), "Covariance must be symmetric")
    cov = (cov + transpose) * 0.5
    try:
        np.linalg.cholesky(cov)
    except np.linalg.LinAlgError as exc:
        raise ValueError("Covariance must be positive definite") from exc
    return points, cov


@dataclass(frozen=True)
class Attachment:
    matrix: np.ndarray
    offset: np.ndarray

    def apply(self, means, covariance):
        points, cov = _geometry(means, covariance)
        a = self.matrix
        return points @ a.T + self.offset, a @ cov @ a.T


def triangle_transform(rest, posed):
    """Carry both tangent edges with the skin. Keep signed normal offsets in metres."""
    def basis(triangle):
        a, b, c = _numbers(triangle, (3, 3), "triangle")
        x, y = b - a, c - a
        normal = np.cross(x, y)
        area = np.linalg.norm(normal)
        _require(area > 1e-10 * np.linalg.norm(x) * np.linalg.norm(y), "Degenerate attachment triangle")
        return a, np.column_stack((x, y, normal / area))

    origin, src = basis(rest)
    target, dst = basis(posed)
    matrix = np.linalg.solve(src.T, dst.T).T
    return Attachment(matrix, target - matrix @ origin)


def _bounds(center, covariance, camera):
    # Include centres exactly on the 3σ support, even when a last bit rounds inward.
    radius = 3 * np.sqrt(np.diag(covariance))
    lo = np.ceil(np.nextafter(center - radius, -np.inf) - 0.5)
    hi = np.floor(np.nextafter(center + radius, np.inf) - 0.5) + 1
    return [max(0, int(lo[0])), max(0, int(lo[1])),
            min(camera.width, int(hi[0])), min(camera.height, int(hi[1]))]


def _abc(matrix):
    return [float(matrix[0, 0]), float(matrix[0, 1]), float(matrix[1, 1])]


def project(camera, means, covariance):
    """Return sorted, clipped ellipses and culling counts. View Z increases into the page."""
    points, cov = _geometry(means, covariance)
    stats = dict(input=len(points), near=0, far=0, crossesNear=0, crossesFar=0, outside=0)
    records = []
    for i, ((x, y, z), matrix) in enumerate(zip(points, cov, strict=True)):
        if z < camera.near:
            stats["near"] += 1
            continue
        if z > camera.far:
            stats["far"] += 1
            continue
        reach = 3 * math.sqrt(matrix[2, 2])
        stats["crossesNear"] += int(z - reach < camera.near)
        stats["crossesFar"] += int(z + reach > camera.far)
        u, v = camera.fx / z, -camera.fy / z
        center = np.array([camera.cx + u * x, camera.cy + v * y])
        j = np.array([[u, 0, -u * x / z], [0, v, -v * y / z]])
        raw = j @ matrix @ j.T
        # Unit-width box variance in pixel space. Compensate the peak so
        # filtering does not increase the integral of a tiny Gaussian.
        screen = raw + np.eye(2) / 12
        determinant = np.linalg.det(raw)
        filtered = np.linalg.det(screen)
        _require(np.isfinite(screen).all() and np.isfinite(center).all()
                 and 0 < determinant < math.inf and 0 < filtered < math.inf,
                 "Unrepresentable projected covariance")
        bounds = _bounds(center, screen, camera)
        if bounds[0] >= bounds[2] or bounds[1] >= bounds[3]:
            stats["outside"] += 1
            continue
        inverse = np.linalg.inv(screen)
        slope = matrix[2] @ j.T @ inverse
        gain = math.sqrt(min(1.0, determinant / filtered))
        records.append(dict(id=i, center=center.tolist(), depth=float(z), covariance=_abc(screen),
                            conic=_abc(inverse), slope=slope.tolist(), gain=gain, bounds=bounds))
    # Python's stable sort preserves the submitted order at equal centre depths.
    records.sort(key=lambda p: -p["depth"])
    stats["projected"] = len(records)
    return records, stats


def render(camera, means, covariance, rgba, mesh_depth=None):
    """Return premultiplied linear RGBA, projected records and per-frame counters."""
    splats, stats = project(camera, means, covariance)
    colors = _numbers(rgba, (stats["input"], 4), "straight linear RGBA")
    _require(np.all((colors >= 0) & (colors <= 1)), "Expected normalized linear RGBA")
    shape = (camera.height, camera.width)
    if mesh_depth is not None:
        mesh_depth = np.asarray(mesh_depth, dtype=np.float64)
        _require(mesh_depth.shape == shape and (mesh_depth > 0).all(), "Expected positive view-space mesh depth")
    image = np.zeros((*shape, 4), dtype=np.float64)
    stats.update(tested=0, clipped=0, occluded=0, blended=0)
    for p in splats:
        x0, y0, x1, y1 = p["bounds"]
        dx = np.arange(x0, x1) + 0.5 - p["center"][0]
        a, b, c = p["conic"]
        zx, zy = p["slope"]
        color = colors[p["id"]]
        for y in range(y0, y1):
            dy = y + 0.5 - p["center"][1]
            q = a * dx**2 + 2 * b * dx * dy + c * dy**2
            z = p["depth"] + zx * dx + zy * dy
            mask = q <= 9
            covered = int(np.count_nonzero(mask))
            mask &= (z >= camera.near) & (z <= camera.far)
            inside = int(np.count_nonzero(mask))
            if mesh_depth is not None:
                mask &= z < mesh_depth[y, x0:x1]
            count = int(np.count_nonzero(mask))
            stats["tested"] += covered
            stats["clipped"] += covered - inside
            stats["occluded"] += inside - count
            stats["blended"] += count
            if count:
                alpha = color[3] * p["gain"] * np.exp(-0.5 * q[mask])
                row = image[y, x0:x1]
                dst = row[mask] * (1 - alpha[:, None])
                dst[:, :3] += alpha[:, None] * color[:3]
                dst[:, 3] += alpha
                row[mask] = dst
    return image, splats, stats
