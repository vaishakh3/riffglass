"""Emit original synthetic splats and a linear CPU reference for a requested 24 Hz frame."""

import argparse
from dataclasses import asdict
import json
import math

import numpy as np

if __package__:
    from .reference import Camera, render, triangle_transform
else:
    from reference import Camera, render, triangle_transform


def tiny_scene():
    camera = Camera(3, 3, 2, 2, 1.5, 1.5)
    means = np.array([[0.0, 0, 2]])
    covariance = np.array([[[11 / 12, -0.25, -0.075], [-0.25, 11 / 12, -0.075], [-0.075, -0.075, 1 / 16]]])
    rgba = np.array([[1.0, 0.5, 0.25, 0.6]])
    depth = np.full((3, 3), np.inf)
    depth[1] = 2
    return camera, means, covariance, rgba, depth


def scene(seconds):
    camera = Camera(64, 64, 59, 62, 30.75, 34.25)
    means = np.array([[0, 0, 2], [-0.24, 0.08, 2.35], [0.19, -0.11, 2], [0.08, 0.10, 1.84],
                      [-1.10, -0.39, 2], [0.57, 0.24, 1.75]])
    rgba = np.array([[0.12, 0.59, 1, 0.78], [0.07, 0.88, 0.59, 0.73], [1, 0.35, 0.09, 0.74],
                     [1, 0.75, 0.25, 0.92], [0.42, 0.21, 1, 0.82], [0.9, 0.72, 1, 0.83]])
    factors = np.array([
        [[0.23, 0, 0], [0.14, 0.105, 0], [0.17, 0.03, 0.02]],
        [[0.24, 0, 0], [-0.07, 0.29, 0], [0.21, -0.04, 0.06]],
        [[0.14, 0, 0], [-0.21, 0.09, 0], [-0.08, 0.24, 0.03]],
        [[0.16, 0, 0], [0.09, 0.067, 0], [-0.15, 0.08, 0.05]],
        [[0.09, 0, 0], [-0.11, 0.19, 0], [0.24, 0.02, 0.08]],
        [[0.008, 0, 0], [0, 0.006, 0], [0, 0, 0.005]],
    ])
    covariance = factors @ factors.transpose(0, 2, 1)
    rest = np.array([[-0.27, -0.23, 1.82], [0.54, -0.23, 1.82], [-0.27, 0.56, 1.82]])
    phase = 2 * math.pi * seconds / 5
    swing, lift = math.sin(phase), 1 - math.cos(phase)
    posed = rest + np.array([[0.31 * swing, 0, 0.21 * lift], [0.38 * swing, 0.09 * swing, 0.33 * lift],
                             [0.22 * swing, 0.10 * lift, 0.22 * swing]])
    transform = triangle_transform(rest, posed)
    means[3:4], covariance[3:4] = transform.apply(means[3:4], covariance[3:4])
    depth = np.full((camera.height, camera.width), np.inf)
    # Three adjacent strips of an opaque surface, in front of and through the ellipses.
    depth[14:51, 18:24] = 1.43
    depth[14:51, 24:34] = 1.97
    depth[14:51, 34:40] = 2.12
    return camera, means, covariance, rgba, depth


def fixture(frame, *, tiny=False):
    if type(frame) is not int or not 0 <= frame < 120:
        raise ValueError("Expected frame 0 through 119")
    camera, means, covariance, rgba, depth = tiny_scene() if tiny else scene(frame / 24)
    pixels, splats, stats = render(camera, means, covariance, rgba, depth)
    return dict(schema="presenter.splats/1", frame=frame, fps=24, camera=asdict(camera),
                means=means.tolist(), covariance=covariance.tolist(), rgba=rgba.tolist(),
                meshDepth=np.where(np.isfinite(depth), depth, None).tolist(), splats=splats,
                pixels=pixels.tolist(), stats=stats)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frame", type=int, default=0, choices=range(120), metavar="0..119")
    parser.add_argument("--tiny", action="store_true", help="emit the static 3×3 depth-tie case")
    args = parser.parse_args()
    print(json.dumps(fixture(args.frame, tiny=args.tiny), separators=(",", ":"), allow_nan=False))
