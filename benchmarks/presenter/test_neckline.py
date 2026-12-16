"""The manual neck adjustment spans both GLB actors under signed breathing."""

from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np

from cast import MIRA
from complexion import face
from costume import costume
from cycles import fabric
from head import SOURCE
from inhale import add_inhale
from mandible import neck
from portrait.neckline import adjust
from portrait.source import crew_fit
from proportions import fit_neck
from test_crew import _actor
from test_mandible import _heads


class NecklineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        _, cls.head = _heads("mira", MIRA)
        with patch("complexion.paint", return_value=(None, None, None)):
            cls.top = fit_neck([neck(p) for p in face(cls.head, {})], "mira")

    def test_annotation(self):
        self.assertEqual(crew_fit({"crew": {}}), dict(rise=0, band=0))
        self.assertIsNone(crew_fit({}))
        for value in (-1, 6.1, True, None, "6", np.inf, np.nan):
            with self.assertRaisesRegex(ValueError, "neckSpreadMm"):
                crew_fit(dict(crew=dict(neckSpreadMm=value)))
        self.assertEqual(
            crew_fit(dict(crew=dict(neckSpreadMm=4.5))), dict(rise=0, band=0, neckSpreadMm=4.5)
        )

    def test_attachment(self):
        for part in self.top:
            self.assertIs(part, adjust(part, 0))
        front, top, socket, mouth = (adjust(p, 6) for p in self.top)
        self.assertIs(socket, self.top[2])
        self.assertIs(mouth, self.top[3])
        p = self.top[0]["positions"]
        active = np.any(front["positions"] != p, axis=1)
        self.assertTrue(active.any())
        self.assertFalse(active[(p[:, 1] >= 6.62) | (p[:, 2] >= 0.84)].any())
        common = set(map(tuple, front["positions"])) & set(map(tuple, top["positions"]))
        self.assertEqual(len(common), 48)
        # A wider throat cannot produce a second jaw under the chin.
        self.assertLess(abs(top["positions"] - self.top[1]["positions"]).max(), 0.071)
        for rise, band in ((0, 0), (0, 1), (1, 0), (1, 1)):
            with self.subTest(rise=rise, band=band):
                pieces = costume(self.head, SOURCE["neck"], MIRA.skin, crew=True, rise=rise, band=band)
                parts = fit_neck([neck(p) for p in add_inhale(pieces)], "mira")
                moved = [adjust(p, 6) for p in parts]
                bottom = moved[0]
                cut = bottom["positions"][:47]
                ix = np.linalg.norm(cut[:, None] - top["positions"], axis=2).argmin(axis=1)
                for key in ("positions", "normals"):
                    np.testing.assert_allclose(bottom[key][:47], top[key][ix], rtol=0, atol=1e-10)
                source = SimpleNamespace(actors={"outfit": _actor(moved)})
                model = fabric.tailor(source).actors["outfit"]
                base, delta = model.vertices, model.deltas[0][0]
                _, index = np.unique(base, axis=0, return_inverse=True)
                index = index.reshape(-1)
                faces = np.vstack([p.faces for p in model.parts])
                for s in (-1, 1):
                    posed = base + s * delta
                    welded = np.empty_like(posed)
                    welded[index] = posed
                    np.testing.assert_array_equal(welded[index], posed)
                    a, b, c = posed[faces].transpose(1, 0, 2)
                    area = np.cross(b - a, c - a)
                    normals = model.normals + s * model.deltas[0][1]
                    self.assertGreater((area[:, None] * normals[faces]).sum(axis=2).min(), 0)
