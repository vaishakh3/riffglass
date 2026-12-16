"""Checks at the jaw cut, the ribbed binding and every raglan seam."""

from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np

from cast import MIRA, YARNS
from complexion import face
from costume import costume
from cycles import drape, fabric
from head import SOURCE
from inhale import add_inhale
from mandible import neck
from meshfile import tangent_frame
from proportions import fit_neck
from test_mandible import _heads
from validate_portrait import inspect_part, inspect_targets


def _actor(parts):
    # Match the SDK's shared actor buffers in metres. Mirrored UV splits
    # would also break the Cycles panel charts, so check before packing.
    bases, normals, delta, turn, panels = [], [], [], [], []
    offset = 0
    for part in parts:
        p, n = part["positions"], part["normals"]
        name = part["name"]
        order, tri, _, _ = tangent_frame(part["uv"], part["triangles"])
        np.testing.assert_array_equal(order, np.arange(len(p)))
        panels.append(SimpleNamespace(name=name, faces=tri + offset))
        offset += len(p)
        bases.append(p * 0.1)
        normals.append(n)
        delta.append((part["poses"]["inhale"] - p) * 0.1)
        turn.append(part["poseNormals"]["inhale"] - n)
        active = inspect_targets(name, bases[-1], {"inhale": {"POSITION": delta[-1], "NORMAL": turn[-1]}})
        if active:
            inspect_part(name, "inhale", bases[-1], delta[-1])

    def pack(arrays):
        return np.vstack(arrays).astype("f")

    return SimpleNamespace(
        parts=panels,
        vertices=pack(bases),
        normals=pack(normals),
        shapes=["inhale"],
        deltas=[(pack(delta), pack(turn))],
    )


class CrewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        _, cls.head = _heads("mira", MIRA)
        with patch("complexion.paint", return_value=(None, None, None)):
            top = next(p for p in face(cls.head, {}, actor=MIRA) if p["name"] == "Neck")
        (cls.upper,) = fit_neck([neck(top)], "mira")

    def test_controls(self):
        for key in ("rise", "band"):
            for value in (-0.01, 1.01, np.nan, True, "1"):
                with self.assertRaisesRegex(ValueError, key):
                    costume(self.head, SOURCE["neck"], MIRA.skin, crew=True, **{key: value})
            with self.assertRaisesRegex(ValueError, key):
                costume(self.head, SOURCE["neck"], MIRA.skin, **{key: 0.2})
        with self.assertRaisesRegex(ValueError, "crew"):
            costume(self.head, SOURCE["neck"], MIRA.skin, crew=1)

    def test_forest_yarn(self):
        for flag in ({"mulberry": True, "forest": True}, {"forest": 1}):
            with self.assertRaisesRegex(ValueError, "forest"):
                costume(self.head, SOURCE["neck"], MIRA.skin, **flag)
        for crew in (False, True):
            a, b = [
                costume(self.head, SOURCE["neck"], MIRA.skin, crew=crew, forest=f) for f in (False, True)
            ]
            for old, new in zip(a, b, strict=True):
                for key in ("positions", "uv", "normals", "normalMap"):
                    np.testing.assert_array_equal(old[key], new[key])
                if new["name"] == "OutfitNeck":
                    np.testing.assert_array_equal(old["texture"], new["texture"])
                else:
                    red, green, blue = new["texture"].mean((0, 1))
                    self.assertTrue(red < blue < green < 46)
                    self.assertLess(green, 0.6 * old["texture"][..., 1].mean())

    def test_slate_pullover(self):
        for flags in (dict(yarn="teal", forest=True), dict(yarn="slate", mulberry=True), dict(yarn="grey")):
            with self.assertRaisesRegex(ValueError, "yarn"):
                costume(self.head, SOURCE["neck"], MIRA.skin, **flags)
        self.assertEqual(set(YARNS), set(drape._TINT))
        teal, slate = [
            costume(self.head, SOURCE["neck"], MIRA.skin, yarn=yarn, crew=True, band=1)
            for yarn in ("teal", "slate")
        ]
        for old, new in zip(teal, slate, strict=True):
            np.testing.assert_array_equal(old["positions"], new["positions"])
            if new["name"] != "OutfitNeck":
                r, g, b = new["texture"].mean((0, 1))
                self.assertTrue(43 < r < 60 < g < 79 < b)
        for part in (1, 2):
            self.assertFalse(np.array_equal(teal[part]["normalMap"], slate[part]["normalMap"]))
            self.assertGreater(slate[part]["texture"][:, :, 1].std(), teal[part]["texture"][:, :, 1].std())

    def test_crew_dye_and_loop_contrast(self):
        for yarn in ("forest", "mulberry", "slate"):
            with self.subTest(yarn=yarn):
                high, crew = [
                    costume(self.head, SOURCE["neck"], MIRA.skin, yarn=yarn, crew=active)
                    for active in (False, True)
                ]
                for i in (1, 2):
                    ref, panel = high[i], crew[i]
                    # Both the alternating legs and the recessed return of
                    # the loop survive a 2x2 box filter at half resolution.
                    def contrast(p):
                        green = p["texture"][..., 1].astype(float)
                        reduced = green.reshape(160, 2, 160, 2).mean((1, 3))
                        return np.mean(abs(np.diff(reduced, axis=1)))

                    self.assertGreater(contrast(panel), contrast(ref))
                    self.assertFalse(np.array_equal(panel["normalMap"], ref["normalMap"]))
                    self.assertLess(np.mean(panel["texture"] == 0), 0.01)
                if yarn == "mulberry":
                    self.assertLess(crew[1]["texture"][..., 0].mean(), 85)
                if yarn == "slate":
                    self.assertLess(crew[1]["colors"].mean(), 202)
                # The welts use the dye of the body panel.
                body, seam = [p["texture"].mean((0, 1)) for p in (crew[2], crew[-1])]
                np.testing.assert_allclose(body, seam, atol=3)

    def _seam(self, lower):
        count = len(SOURCE["neck"]) + 1
        cut = lower["positions"][:count]
        ix = np.linalg.norm(cut[:, None] - self.upper["positions"], axis=2).argmin(axis=1)
        for key in ("positions", "normals"):
            np.testing.assert_allclose(lower[key][:count], self.upper[key][ix], rtol=0, atol=1e-10)
        uv = lower["uv"][:count] - self.upper["uv"][ix]
        np.testing.assert_allclose(uv - np.rint(uv), 0, atol=1e-9)
        np.testing.assert_array_equal(lower["positions"], lower["poses"]["inhale"])
        for key in ("texture", "normalMap"):
            stop = int(np.ceil(lower["uv"][:count, 1].max() * len(lower[key]))) + 1
            np.testing.assert_array_equal(lower[key][:stop], self.upper[key][:stop])

    def _closed(self, actor):
        # Weld coincident chart boundaries. Only two loops should remain
        # open, the original head cut and the hem below camera.
        f = np.vstack([p.faces for p in actor.parts])
        dp, dn = actor.deltas[0]
        p = actor.vertices
        u, inverse = np.unique(p, axis=0, return_inverse=True)
        inverse = inverse.reshape(-1)
        ids = inverse[f]
        edge = np.stack((ids, np.roll(ids, -1, axis=1)), axis=-1).reshape(-1, 2)
        edges, counts = np.unique(np.sort(edge, axis=1), axis=0, return_counts=True)
        self.assertEqual(counts.max(), 2)
        self.assertEqual(len(u) - len(edges) + len(f), 0)
        y = u[edges[counts == 1], 1]
        self.assertEqual(np.sum(np.all(y > 0.60, axis=1)), len(SOURCE["neck"]))
        self.assertTrue(np.all((y > 0.60) | (y < 0.30)))
        for weight in (-1, 1):
            v = p + weight * dp
            n = actor.normals + weight * dn
            # A pair of seams that met at rest must still coincide.
            welded = np.empty_like(u)
            welded[inverse] = v
            np.testing.assert_array_equal(welded[inverse], v)
            a, b, c = v[f].transpose(1, 0, 2)
            area = np.cross(b - a, c - a)
            self.assertGreater(np.linalg.norm(area, axis=1).min() * 5e5, 0.035)
            self.assertGreater((n[f] * area[:, None]).sum(axis=2).min(), 0)

    def test_collar_fit_and_turn(self):
        # Maximum spread, rise and taper together leave very short cells
        # on the trapezius. Exercise the two actors and both signed poses.
        from cycles import neck_drape
        from portrait.neckline import adjust

        for rise, band, width in ((0, 0, 0), (1, 0, 6), (0, 1, 6), (1, 1, 6)):
            with self.subTest(rise=rise, band=band, spread=width):
                top = adjust(self.upper, width)
                head = SimpleNamespace(
                    vertices=(top["positions"] * 0.1).astype("f"),
                    normals=top["normals"].astype("f"),
                    deltas=[],
                )
                pieces = costume(self.head, SOURCE["neck"], MIRA.skin, crew=True, rise=rise, band=band)
                parts = fit_neck([neck(p) for p in add_inhale(pieces)], "mira")
                body = _actor([adjust(p, width) for p in parts])
                source = SimpleNamespace(actors={"face": head, "outfit": body})
                fitted = fabric.tailor(source) if width else source
                old = fitted.actors["outfit"]
                rest = old.vertices.copy()
                shot = neck_drape.tailor(fitted)
                upper, lower = shot.actors["face"], shot.actors["outfit"]
                np.testing.assert_array_equal(old.vertices, rest)
                self.assertIs(upper.deltas, head.deltas)
                self._closed(lower)
                top_ids = fabric._panel(old.parts[0].faces[:15 * 46 * 2], 16)[0]
                match = np.linalg.norm(head.vertices[:, None] - rest[top_ids], axis=2).argmin(axis=0)
                np.testing.assert_allclose(lower.vertices[top_ids], upper.vertices[match], atol=1e-9)
                np.testing.assert_allclose(lower.normals[top_ids], upper.normals[match], atol=1e-5)
                dp, dn = lower.deltas[0]
                np.testing.assert_array_equal(dp[top_ids], 0)
                np.testing.assert_array_equal(dn[top_ids], 0)
                roll = fabric._panel(old.parts[1].faces, 29)[0]
                self.assertGreater(abs(dp[roll]).max() * 1000, 0.04)
                self.assertGreater(abs(lower.vertices[roll] - rest[roll]).max() * 1000, 0.25)
                pigment = neck_drape._pigment(lower.vertices * 1000)
                self.assertTrue((0.8 < pigment).all() and (pigment < 1.5).all())

    def test_collar_needs_the_crew(self):
        from cycles import neck_drape

        pieces = costume(self.head, SOURCE["neck"], MIRA.skin)
        body = _actor(fit_neck([neck(p) for p in add_inhale(pieces)], "mira"))
        with self.assertRaisesRegex(ValueError, "ribbed crew"):
            neck_drape.tailor(SimpleNamespace(actors={"outfit": body}))

    def test_fit_and_signed_breath(self):
        height = {}
        for rise, band in ((0, 0), (1, 0), (0, 1), (1, 1)):
            with self.subTest(rise=rise, band=band):
                pieces = costume(self.head, SOURCE["neck"], MIRA.skin, crew=True, rise=rise, band=band)
                parts = fit_neck([neck(p) for p in add_inhale(pieces)], "mira")
                self._seam(parts[0])
                actor = _actor(parts)
                tailored = fabric.tailor(SimpleNamespace(actors={"outfit": actor})).actors["outfit"]
                fabric.fields(tailored)
                self._closed(tailored)
                # Front binding and outer shoulder in millimetres.
                lip = parts[1]["positions"].reshape(29, -1, 3)[0]
                shoulder = parts[3]["positions"]
                height[rise, band] = 100 * np.array([lip[:, 1].min(), shoulder[:, 1].max()])
        lift = height[1, 0] - height[0, 0]
        self.assertGreater(lift[1], 12)
        self.assertGreater(lift[0], 5)
        for rise in (0, 1):
            change = height[rise, 1] - height[rise, 0]
            self.assertGreater(change[0], 9)
            self.assertLess(abs(change[1]), 0.1)


if __name__ == "__main__":
    unittest.main()
