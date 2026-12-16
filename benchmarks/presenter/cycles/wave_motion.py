"""Seekable inertial lag for the ends of the Ines bob. Distances are metres.

Build once at rest, after creating the guide fibres. Call apply(frame) after
rig.apply(frame), including for shutter subsamples. No simulation state is
advanced during playback. All samples come from the same shot-local curve.
"""

import numpy as np


def _head_samples(source, frames):
    """Evaluate only the nodes above the hair joint on the SDK's actual time grid."""
    from bridge import _transform, _sample

    hair = source.actors["hair"]
    nodes = source.gltf["nodes"]
    parent = {j: i for i, node in enumerate(nodes) for j in node.get("children", ())}
    joint = hair.joints["head"]
    inverse = hair.inverse[list(hair.joints).index("head")]
    chain = [joint]
    while chain[-1] in parent:
        chain.append(parent[chain[-1]])
    chain.reverse()
    tracks = [
        (channel["node"], channel["path"], keys)
        for channel, keys in source.tracks
        if channel.get("node") in chain and channel["path"] in ("translation", "rotation", "scale")
    ]
    samples = np.zeros(len(frames))
    if source.grid is not None:
        seconds = np.asarray(frames / source.fps, dtype="<f4")
        samples = np.interp(seconds, source.grid, np.arange(len(source.grid)))
    bind = np.empty((len(frames), 4, 4))
    for k, instant in enumerate(samples):
        poses = {i: dict(nodes[i]) for i in chain}
        for idx, kind, keys in tracks:
            poses[idx][kind] = _sample(keys, instant, kind)
        transform = np.eye(4)
        for idx in chain:
            transform = transform @ _transform(poses[idx])
        bind[k] = transform @ inverse
    return bind


def _response(anchors, rate, omega, damping):
    """A lightly damped base-excited spring with a closed-form step.

    A centred acceleration estimate suppresses velocity jumps at authored
    corners. The initial two samples use no motion from before frame zero.
    """
    dt = 1.0 / rate
    accel = np.zeros_like(anchors)
    accel[1:-1] = np.diff(anchors, n=2, axis=0) * rate**2
    for _ in range(2):
        accel[1:-1] = (accel[:-2] + 2.0 * accel[1:-1] + accel[2:]) * 0.25
    x = np.zeros_like(anchors)
    velocity = np.zeros_like(anchors[0])
    k = omega * damping
    w = np.sqrt(omega**2 - k**2)
    a = np.exp(-k * dt)
    c, s = a * np.cos(w * dt), a * np.sin(w * dt) / w
    for i in range(len(anchors) - 1):
        shift = -0.5 * (accel[i] + accel[i + 1]) / omega**2
        rel = x[i] - shift
        x[i + 1] = shift + (c + k * s) * rel + s * velocity
        velocity = (c - k * s) * velocity - s * omega**2 * rel
    return x


class Flex:
    """Offline flex of light and heavy sides, limited to the loose lower lengths."""

    def __init__(self, source):
        self.frames = source.frames
        rate = source.fps
        grid = np.arange(source.frames, dtype=float)
        bind = _head_samples(source, grid)
        sides = np.array([[-0.085, 0.634, 0.077, 1.0], [0.081, 0.644, 0.042, 1.0]])
        world = np.einsum("fij,kj->fki", bind[:, :3], sides)
        lag = np.stack(
            [_response(world[:, 0], rate, 7.0, 0.60), _response(world[:, 1], rate, 8.3, 0.62)], axis=1
        )
        local = np.einsum("fij,fkj->fki", np.linalg.inv(bind[:, :3, :3]), lag)
        # The back-to-front motion also flexes the tucked C-shaped ends
        # sideways. Mirror the coupling for the two distinct cuts.
        local[:, 0, 0] += 0.64 * local[:, 0, 2]
        local[:, 1, 0] -= 0.55 * local[:, 1, 2]
        local[:, :, 1] *= 0.27
        # Express offsets in Blender local metres. The current head rotation
        # is still applied once by the rigid attachment.
        self.offset = local[:, :, [0, 2, 1]] * [1.0, -1.0, 1.0]
        self.velocity = np.zeros_like(self.offset)
        self.velocity[1:-1] = 0.5 * (self.offset[2:] - self.offset[:-2])

    def sample(self, frame):
        if not np.isfinite(frame) or not 0 <= frame < self.frames:
            raise ValueError("Hair sample outside the shot")
        i = int(np.floor(frame))
        j = min(i + 1, self.frames - 1)
        t = float(frame - i)
        step = t * t * (3.0 - 2.0 * t)
        result = (
            (1 - step) * self.offset[i]
            + step * self.offset[j]
            + t * (1.0 - t) * ((1.0 - t) * self.velocity[i] - t * self.velocity[j])
        )
        length = np.linalg.norm(result, axis=-1, keepdims=True)
        return (result / np.sqrt(1.0 + (length / 0.00275) ** 2)).astype("f")


def _weights(rest):
    """One spatial field for cards and curves. No flex above the jawline."""
    x, y, z = rest.T
    w = np.clip((0.668 - z) / 0.052, 0.0, 1.0)
    w = w * w * (3.0 - 2.0 * w)
    side = np.clip(0.5 + x / 0.125, 0.0, 1.0)
    side = side * side * (3.0 - 2.0 * side)
    return np.column_stack((w * (1.0 - side), w * side)).astype("f")


class _Patch:
    """Only store and update flexible control vertices."""

    def __init__(self, points):
        self.rest = np.ascontiguousarray(points, dtype="f")
        self.index = np.flatnonzero(self.rest[:, 2] < 0.668)
        self.flex = _weights(self.rest[self.index])
        self.current = self.rest.copy()

    def at(self, offsets):
        i = self.index
        self.current[i] = self.rest[i] + self.flex @ offsets
        return self.current


class WaveMotion:
    """Attach a new fibre object to the head and bend the lower ends together."""

    def __init__(self, rig, fibre):
        self.rig, self.fibre = rig, fibre
        self.flex = Flex(rig.source)
        data = fibre.data.attributes["position"].data
        points = np.empty((len(data), 3), dtype="f")
        data.foreach_get("vector", points.ravel())
        self.curves = _Patch(points)
        actor = rig.source.actors["hair"]
        self.cards = _Patch(actor.vertices[:, [0, 2, 1]] * [1.0, -1.0, 1.0])

    def apply(self, frame):
        """Call after rig.apply(frame), in any order, including fractional frames."""
        offsets = self.flex.sample(frame)
        attach = self.rig.attachment(blender_local=True)
        self.fibre.matrix_world = attach
        curves = self.fibre.data
        curves.attributes["position"].data.foreach_set("vector", self.curves.at(offsets).ravel())
        if hasattr(curves, "tag_positions_changed"):
            curves.tag_positions_changed()
        curves.update_tag()
        # The bridge writes static cards in world coordinates. Reapply its
        # current transform to the bent surface without mutating the source.
        transform = np.asarray(attach, dtype="f")
        card = self.cards.at(offsets) @ transform[:3, :3].T + transform[:3, 3]
        mesh = self.rig.objects["hair"].data
        mesh.attributes["position"].data.foreach_set("vector", np.ascontiguousarray(card).ravel())
        mesh.update()
