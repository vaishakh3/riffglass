"""A one-hinge test of a lost off-frame key. No benchmark or GLB inputs."""
from math import cos, dist, radians, sin

# A point one metre off the axis. Same-axis shortest-arc SLERP interpolates
# the angle linearly throughout this three-degree excursion.
angle = lambda ms: 3 * (1 - abs(ms - 100) / 100)

def point(degrees):
    return cos(radians(degrees)), sin(radians(degrees)), 0.

def interpolate(keys, ms):
    left = max(t for t in keys if t <= ms)
    right = min(t for t in keys if t >= ms)
    if left == right:
        return angle(ms)
    return ((right - ms)*angle(left) + (ms - left)*angle(right)) / (right - left)

for rate, keys in [('25 Hz', set(range(0, 201, 40))),
                   ('25 Hz plus peak', set(range(0, 201, 40)) | {100}),
                   ('50 Hz', set(range(0, 201, 20)))]:
    def error(ms):
        return dist(point(angle(ms)), point(interpolate(keys, ms))) * 1000

    assert all(error(t) < 1e-10 for t in keys)
    print(rate, 'time 100 ms', 'original_deg', angle(100), 'baked_deg', interpolate(keys, 100),
          'error_mm', round(error(100), 6), 'largest_on_keys_mm', max(map(error, keys)))
