"""Native shadow regressions without rendering or loading a full project."""

import unittest

import numpy as np

from lid_rings import SEAMS
from meshfile import glb, linear
from native_shade import native_shade
from oral import oral


class NativeShade(unittest.TestCase):
    def setUp(self):
        self.head = {i: np.zeros(3) for i in (521, 524, 558, 575, 592)}
        self.head.update({436: np.array([-0.22, 0, 0]), 7196: np.array([0.22, 0, 0])})
        opened = {i: self.head[i] - [0, 0.13, 0] for i in (558, 575, 592)}
        self.kits = dict(face=[], brows=[], hair=[], outfit=[], eyes=[])
        self.kits["oral"] = oral(self.head, {"open": opened})
        for rows, name in zip(SEAMS, ("EyeR", "EyeL"), strict=True):
            for side, row in zip((1, -1), rows[:2], strict=True):
                for i, x in zip(row, np.linspace(-1, 1, len(row)), strict=True):
                    self.head[i] = np.array([x * 0.13, side * 0.05 * (1 - x * x), 0])
            p = np.array([[0, 0.05, 0], [0, 0, 0], [0, -0.05, 0], [0.13, 0, 0]])
            motion = dict(look=p + [0.017, 0, 0], up=p + [0, 0.013, 0], blink=p - [0, 0, 0.005])
            self.kits["eyes"].append(dict(name=name, positions=p, poses=motion))
        self.kits["eyes"].append(dict(name="EyeUpperL"))

    def test_opt_in(self):
        for mouth in (False, True):
            for eyes in (False, True):
                result = native_shade(self.head, self.kits, mouth=mouth, eyes=eyes)
                changed = {k for k, parts in result.items() if parts is not self.kits[k]}
                self.assertEqual(changed, {k for k, v in (("eyes", eyes), ("oral", mouth)) if v})

    def test_mouth(self):
        original = glb(self.kits["oral"])
        result = native_shade(self.head, self.kits, mouth=True)["oral"]
        self.assertEqual(glb(self.kits["oral"]), original)
        self.assertEqual(glb(result), glb(native_shade(self.head, self.kits, mouth=True)["oral"]))
        for src, part in zip(self.kits["oral"], result, strict=True):
            for key in src.keys() - {"roughness"}:
                self.assertIs(part[key], src[key])
            self.assertTrue(np.all((part["uv"] >= 0.125) & (part["uv"] <= 0.875)))
            for field in ("texture", "occlusion"):
                table = part[field][0].astype(int)
                self.assertTrue(np.all(np.diff(table, axis=0) >= 0))
        upper, lower, tongue = [part["uv"][:, 0] for part in result]
        self.assertGreater(upper.max(), lower.max())
        self.assertGreater(lower.max(), tongue.max())
        x = np.abs(result[1]["positions"][:, 0])
        self.assertLess(lower[x > 0.18].max(), lower[x < 0.06].max() * 0.65)

    def test_socket_gradient(self):
        result = native_shade(self.head, self.kits, eyes=True)["eyes"]
        self.assertIs(result[-1], self.kits["eyes"][-1])
        for src, part in zip(self.kits["eyes"][:2], result[:2], strict=True):
            self.assertNotIn("colors", src)
            self.assertIs(part["poses"], src["poses"])
            top, center, bottom, corner = linear(part["colors"])
            self.assertTrue(np.all(top < bottom))
            self.assertTrue(np.all(bottom < center))
            self.assertTrue(np.all(corner < center))
            self.assertTrue(np.all(center > 0.96))


if __name__ == "__main__":
    unittest.main()
