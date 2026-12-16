"""Lightweight tests for the deterministic local hair response, without Blender."""

import unittest
from types import SimpleNamespace

import numpy as np

from wave_motion import Flex, _Patch, _head_samples, _response


def _fixture(keys, rotations=None):
    """A tiny rigid bind fixture with translation and optional subframe keys."""
    times = np.arange(len(keys), dtype=float) / 24.0
    tracks = [({"node": 0, "path": "translation"}, np.asarray(keys, dtype=float))]
    if rotations is not None:
        tracks.append(({"node": 1, "path": "rotation"}, rotations))
    actor = SimpleNamespace(joints={"head": 1}, inverse=np.eye(4)[None])
    nodes = [{"children": [1]}, {}]
    return SimpleNamespace(
        actors={"hair": actor},
        gltf={"nodes": nodes},
        frame_count=len(keys),
        frames=len(keys),
        grid=times.astype("f"),
        fps=24,
        tracks=tracks,
    )


class ResponseTests(unittest.TestCase):
    def test_uniform_translation(self):
        time = np.arange(48) / 24.0
        positions = np.column_stack((time * 0.015, time * 0.014, time * -0.002))
        np.testing.assert_allclose(_response(positions, 24, 7.0, 0.6), 0.0, atol=1e-12)
        source = _fixture(np.zeros_like(positions))
        flex = Flex(source)
        for key in (0.0, 0.5, 13.5, 47.9):
            np.testing.assert_array_equal(flex.sample(key), 0.0)

    def test_impulse_and_hold(self):
        translation = np.zeros((120, 3))
        translation[8:, 0] = 0.020
        source = _fixture(translation)
        flex = Flex(source)
        p = np.asarray([flex.sample(t) for t in np.arange(120.0)])
        self.assertLess(p[8, 0, 0], 0.0)
        self.assertLess(np.linalg.norm(p, axis=-1).max(), 0.002751)
        self.assertLess(np.linalg.norm(p[-1]), 1.0e-8)
        np.testing.assert_array_equal(flex.sample(119.0), flex.sample(119.875))
        for bad in (-0.125, 120.0, float("nan")):
            with self.assertRaises(ValueError):
                flex.sample(bad)

    def test_frame_order_and_pinning(self):
        phi = 0.2 * np.sin(np.arange(96) * 0.15)
        rotation = np.zeros((96, 4))
        rotation[:, 1], rotation[:, 3] = np.sin(phi / 2), np.cos(phi / 2)
        source = _fixture(np.zeros((96, 3)), rotation)
        flex = Flex(source)
        bind = _head_samples(source, np.array([24.25, 25.5]))
        np.testing.assert_allclose(np.linalg.det(bind[:, :3, :3]), 1.0, atol=1.0e-6)
        patch = _Patch(
            np.array(
                [
                    [-0.08, -0.07, 0.77],
                    [0.08, -0.07, 0.694],
                    [-0.08, -0.07, 0.616],
                    [0.08, -0.07, 0.62],
                    [0.0, 0.011, 0.675],
                ]
            )
        )
        first = patch.at(flex.sample(25.5)).copy()
        for key in [63.25, 0.0, 35.1, 25.5]:
            patch.at(flex.sample(key))
        np.testing.assert_array_equal(patch.current, first)
        np.testing.assert_array_equal(patch.rest[[0, 1, 4]], first[[0, 1, 4]])
        self.assertGreater(np.linalg.norm(first[2:4] - patch.rest[2:4]), 1.0e-6)


if __name__ == "__main__":
    unittest.main()
