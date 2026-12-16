"""Check eyelash contact and coverage when the two canthi change position."""

from pathlib import Path
from types import SimpleNamespace
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from check_lash_radius import _spans
from lashes import _Row


class LashRowTest(unittest.TestCase):
    def test_upper_fan_preserves_roots_length_and_lower_groom(self):
        v = np.array([[-0.06, 0.70, 0.13], [0.06, 0.70, 0.13], [0.06, 0.78, 0.13], [-0.06, 0.78, 0.13]])
        tri = np.array([[0, 1, 2], [0, 2, 3]])
        turn = np.array([[0.8, 0, 0.6], [0, 1, 0], [-0.6, 0, 0.8]])
        for side in (-1, 1):
            seam = np.array([[side * x, 0.727, 0.13] for x in np.linspace(0.016, 0.043, 15)])
            args = v, tri, seam, side
            old_rng = np.random.default_rng(630521)
            new_rng = np.random.default_rng(630521)
            for upper in (True, False):
                old = _Row(*args, upper, old_rng, sockets=True)
                new = _Row(*args, upper, new_rng, sockets=True, lash_fan=True)
                for key in ("faces", "weights", "layer", "angle", "curl", "length", "radius", "pigment"):
                    np.testing.assert_array_equal(getattr(new, key), getattr(old, key))
                for blink in (0, 0.5, 1):
                    a = old.curves(v @ turn.T, turn, blink)
                    b = new.curves(v @ turn.T, turn, blink)
                    np.testing.assert_array_equal(a[:, 0], b[:, 0])
                    np.testing.assert_array_equal(a[:, :, 1], b[:, :, 1])
                    arc = np.linalg.norm(np.diff(b, axis=1), axis=-1).sum(1)
                    np.testing.assert_allclose(arc, new.length, atol=1e-12)
                    if upper:
                        self.assertGreater(abs(a - b).max(), 0.0001)
                        self.assertLess(abs(a - b).max(), 0.0015)
                    else:
                        np.testing.assert_array_equal(a, b)
                if upper:
                    # Retain a strong temporal sweep while reducing abrupt
                    # variations between neighbouring follicle directions.
                    self.assertGreater(side * (new.fan[-1] - new.fan[0]), 0.8)
                    self.assertLess(np.std(np.diff(new.fan)), 0.7 * np.std(np.diff(old.fan)))
                    self.assertGreater(np.std(np.diff(new.fan)), 0)
            self.assertEqual(old_rng.random(), new_rng.random())

    def test_portrait_attachments_follow_lid_through_closure(self):
        v = np.array([[-0.06, 0.70, 0.13], [0.06, 0.70, 0.13], [0.06, 0.78, 0.13], [-0.06, 0.78, 0.13]])
        tri = np.array([[0, 1, 2], [0, 2, 3]])
        turn = np.array([[0.8, 0, 0.6], [0, 1, 0], [-0.6, 0, 0.8]])
        stock, groom, brush = [np.random.default_rng(n) for n in (630521, 630521, 630540)]
        for side in (-1, 1):
            seam = np.array([[side * x, 0.727, 0.13] for x in np.linspace(0.016, 0.043, 15)])
            for upper in (True, False):
                args = v, tri, seam, side, upper
                old = _Row(*args, stock, sockets=True, lash_fan=True)
                row = _Row(*args, groom, sockets=True, lash_fan=True, portrait_rng=brush)
                for key in ("faces", "weights", "layer"):
                    np.testing.assert_array_equal(getattr(row, key), getattr(old, key))
                self.assertTrue(np.all((row.radius > 0) & (row.radius <= 85e-6)))
                self.assertTrue(np.all(np.diff(row.radius, axis=1) < 0))
                self.assertGreater(np.std(row.radius[:, 7] / row.radius[:, 0]), 0.03)
                rest = row.curves(v, np.eye(3), 0)
                for blink in (1.0, 0.38, 0.0):
                    posed = v.copy()
                    posed[:, 1] -= blink * (0.006 - 0.02 * v[:, 0])
                    a = row.curves(posed @ turn.T, turn, blink)
                    b = old.curves(posed @ turn.T, turn, blink)
                    np.testing.assert_array_equal(a[:, 0], b[:, 0])
                    if blink == 0:
                        np.testing.assert_allclose(a, rest @ turn.T, atol=1e-12)
                    self.assertGreater(np.linalg.norm(a[:, -1] - b[:, -1], axis=-1).mean(), 0.0003)
                    arc = np.linalg.norm(np.diff(a, axis=1), axis=-1).sum(axis=1)
                    np.testing.assert_allclose(arc, row.length, atol=1e-12)
                if not upper:
                    # In fitted lids the medial fold can tilt 33 degrees toward
                    # the lash. The deeper row must exit it on the first span.
                    v_fold = v.copy()
                    slope = np.tan(np.deg2rad(33))
                    v_fold[:, 2] -= (v[:, 1] - 0.727) * slope
                    p = row.curves(v_fold, np.eye(3), 1)
                    medial = (np.abs(p[:, 0, 0]) < 0.031) & (row.layer == 1)
                    self.assertGreater(medial.sum(), 3)
                    signed = p[medial, :, 2] - 0.13 + (p[medial, :, 1] - 0.727) * slope
                    self.assertTrue(np.all(signed[:, 0] < 0))
                    self.assertTrue(np.all(signed[:, 1] > 0))
        self.assertEqual(stock.random(), groom.random())

    def test_lower_fan_fades_toward_the_duct_without_widening_between_controls(self):
        v = np.array([[-0.06, 0.70, 0.13], [0.06, 0.70, 0.13], [0.06, 0.78, 0.13], [-0.06, 0.78, 0.13]])
        tri = np.array([[0, 1, 2], [0, 2, 3]])
        for side in (-1, 1):
            seam = np.array([[side * x, 0.727, 0.13] for x in np.linspace(0.016, 0.043, 15)])

            def lower(brush):
                return _Row(
                    v, tri, seam, side, False, np.random.default_rng(630521), sockets=True, portrait_rng=brush
                )

            stock = lower(None)
            # Force the two limiting tuft stiffnesses. The old full-width
            # portrait profile then has a known radius at every control.
            for stiff in (0.0, 1.0):
                row = lower(SimpleNamespace(random=lambda n: np.full(n, stiff)))
                points = row.curves(v, np.eye(3), 0)
                x = (side * points[:, 0, 0] - 0.016) / 0.027
                u = np.linspace(0, 1, row.radius.shape[1])
                before = 1.29 * stock.radius[:, :1] * (1 - 0.975 * u ** (1.88 + 1.36 * stiff))
                scale = row.radius[:, 0] / before[:, 0]
                self.assertLess(scale[x < 0.47].max(), 0.5)
                self.assertGreater(np.count_nonzero((scale > 0.5) & (scale < 0.95)), 2)
                np.testing.assert_array_equal(row.radius[x >= 0.68], before[x >= 0.68])
                np.testing.assert_allclose(row.radius, before * scale[:, None], rtol=1e-14)
                # Bézier handles bound the continuous radius, including
                # float rounding when the keys are sent to Blender.
                old, new = [_spans(points, r.astype("f").astype(float))[..., 3] for r in (before, row.radius)]
                self.assertTrue(np.all((new > 0) & (new <= old)))

    def test_inner_fan_clears_brow_overhang(self):
        # Approximate the slope of the fold above Simone's inner lash tufts
        # in the second reading. A steeply lifted tip can re-enter the skin.
        v = np.array([[-0.06, 0.70, 0.13], [0.06, 0.70, 0.13], [0.06, 0.78, 0.13], [-0.06, 0.78, 0.13]])
        tri = np.array([[0, 1, 2], [0, 2, 3]])
        seam = np.array([[-x, 0.727, 0.13] for x in np.linspace(0.016, 0.043, 15)])
        row = _Row(
            v,
            tri,
            seam,
            -1,
            True,
            np.random.default_rng(630521),
            sockets=True,
            lash_fan=True,
            portrait_rng=np.random.default_rng(630540),
        )
        p = row.curves(v, np.eye(3), 0)
        inner = p[np.abs(p[:, 0, 0]) < 0.0268]
        self.assertGreater(len(inner), 30)
        # The tangent plane passes 2 mm behind each root in this stress case.
        normal = np.array([0.0, -0.88, 0.40])
        clearance = 0.002 + (inner - inner[:, :1]) @ (normal / np.linalg.norm(normal))
        self.assertGreater(clearance.min(), 0.00008)

    def test_shift_and_stretch(self):
        v = np.array([[-0.06, 0.70, 0.13], [0.06, 0.70, 0.13], [0.06, 0.78, 0.13], [-0.06, 0.78, 0.13]])
        tri = np.array([[0, 1, 2], [0, 2, 3]])
        for side in (-1, 1):
            for upper in (False, True):
                roots = []
                for inner, width in ((0.015, 0.028), (0.017, 0.026)):
                    seam = np.array(
                        [[side * x, 0.727, 0.13] for x in np.linspace(inner, inner + width, 12)]
                    )
                    row = _Row(v, tri, seam, side, upper, np.random.default_rng(990), sockets=True)
                    x = side * row.curves(v, np.eye(3), 0)[:, 0, 0]
                    roots.append((x - inner) / width)
                    posed = v + [0, -0.004, 0.0002]
                    expected = np.einsum("ij,ijk->ik", row.weights, posed[row.faces])
                    np.testing.assert_allclose(
                        row.curves(posed, np.eye(3), 1)[:, 0], expected - [0, 0, 0.000046], atol=1e-12
                    )
                np.testing.assert_allclose(*roots, atol=1e-12)
                self.assertGreater(roots[0].min(), 0.15 if upper else 0.41)
                self.assertLess(roots[0].min(), 0.19 if upper else 0.47)
                self.assertGreater(roots[0].max(), 0.89)
                self.assertLess(roots[0].max(), 0.97)


if __name__ == "__main__":
    unittest.main()
