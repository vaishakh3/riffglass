"""Measure CPU work and traced render allocations on a fixed synthetic footprint."""

import json
import platform
from statistics import median
from time import process_time_ns
import tracemalloc

import numpy as np

if __package__:
    from .reference import Camera, render
else:
    from reference import Camera, render


def measure(count, side):
    camera = Camera(side, side, 100, 100, side / 2 + 0.5, side / 2 + 0.5)
    means = np.tile([0.0, 0, 2], (count, 1))
    cov = np.tile(np.eye(3) * 1e-4, (count, 1, 1))
    colors = np.ones((count, 4))
    args = camera, means, cov, colors
    render(*args)
    durations = []
    for _ in range(3):
        start = process_time_ns()
        render(*args)
        durations.append(process_time_ns() - start)
    tracemalloc.start()
    try:
        image, _, stats = render(*args)
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    return dict(count=count, side=side, tested=stats["tested"], medianCpuMs=median(durations) / 1e6,
                imageBytes=image.nbytes, tracedPeakBytes=peak)


if __name__ == "__main__":
    cases = [measure(n, w) for n, w in [(16, 128), (64, 128), (256, 128), (64, 256)]]
    print(json.dumps(dict(python=platform.python_version(), numpy=np.__version__, cases=cases), indent=2))
