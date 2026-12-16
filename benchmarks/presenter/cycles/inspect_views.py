"""Additional camera and lighting angles to check fit and profile."""

import numpy as np
from math import cos, sin, radians


def examine(rig, camera_yaw, camera_pitch=0.0):
    """Orbit about the volume between the ears, retaining the live SDK target."""
    a, e = radians(camera_yaw), radians(camera_pitch)
    change = np.array([[cos(a), 0, sin(a)], [0.0, 1.0, 0.0], [-sin(a), 0, cos(a)]])
    change = change @ np.array([[1, 0, 0], [0, cos(e), sin(e)], [0, -sin(e), cos(e)]])
    target = np.array([0.0, 0.69, 0.048])
    pose = rig.current.camera
    pose[:3, 3] = target + change @ (pose[:3, 3] - target)
    pose[:3, :3] = change @ pose[:3, :3]
    from bridge import BASIS
    from mathutils import Matrix

    rig.camera.matrix_world = Matrix((BASIS @ pose).tolist())
    rig.camera.data.dof.focus_distance = float(np.linalg.norm(pose[:3, 3] - target)) - 0.055
