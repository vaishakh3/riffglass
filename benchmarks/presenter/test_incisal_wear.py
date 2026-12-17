"""Cutting edges, lower contact depth and isolation of the incisal wear study."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np

from check_incisal_wear import compare, coverage, fixed_mouth, same_except_teeth, tooth_motion
from check_lip_timing import GUM, LOWER, TONGUE, UPPER
from cycles.clearance import MARGIN, PAD, boxes, check_pair, mesh, near
from meshfile import glb
from oral import oral


def readings(width):
    centre = np.asarray([0, 6.68, 1.43])
    head = {k: centre for k in (521, 524, 436, 558, 575, 592)}
    head[7196] = centre + [width / 100, 0, 0]
    poses = {
        "open": {i: v - [0, 0.12, 0] for i, v in head.items()},
        "seal": head,
        "smile": head,
    }
    return (
        oral(head, poses, incisor_contours=True),
        oral(head, poses, incisor_contours=True, incisal_wear=True),
    )


def contact_depth(points):
    # Local arc-normal distance to the interproximal notch, 28.6% along
    # the crown. Keep both canines in the five adjacent lower contacts.
    rings = points[: 8 * 242].reshape(8, 242, 3)[:, :240].reshape(8, 10, 24, 3)
    a, b = rings[1:6, 4], rings[2:7, 4]
    direction = np.cross(b[:, 2] - a[:, 10], [0, 1, 0])
    normal = direction / np.linalg.norm(direction, axis=1)[:, None]
    delta = 0.5 * (a[:, 10] + b[:, 2] - a[:, 12] - b[:, 0])
    return np.sum(delta * normal, axis=1)


class WearTests(unittest.TestCase):
    def test_fixed_gingiva_and_hinge(self):
        stock, worn = readings(44.87)
        for base, trial in zip(stock, worn, strict=True):
            for key in ("triangles", "colors"):
                np.testing.assert_array_equal(base[key], trial[key])
            if base["name"] == "OralTongue":
                for name in ("positions", "normals"):
                    np.testing.assert_array_equal(base[name], trial[name])
                for key in ("poses", "poseNormals"):
                    for name, points in base[key].items():
                        np.testing.assert_array_equal(points, trial[key][name])
                continue

            shift = np.linalg.norm(trial["positions"] - base["positions"], axis=1) * 100
            upper = base["name"] == "OralUpper"
            self.assertLessEqual(shift.max(), 0.36 if upper else 1.35)
            # Only the anterior crowns can change. The last two loft rings,
            # buried cap, posterior teeth and continuous cuff stay fixed.
            allowed = np.zeros(len(shift), dtype=bool)
            for i in range(2, 6) if upper else range(1, 7):
                start = i * 242
                allowed[start : start + 8 * 24] = True
                allowed[start + 240] = True
            self.assertFalse(np.any(shift[~allowed]))
            self.assertGreater(np.count_nonzero(shift), 200)
            if upper:
                # Preserve the inner, midline part of each central incisor.
                for tooth, col in ((3, 11), (4, 1)):
                    self.assertEqual(shift[tooth * 242 + col], 0)
            else:
                for key in ("open", "smile"):
                    delta = trial["poses"][key] - base["poses"][key]
                    np.testing.assert_allclose(np.linalg.norm(delta, axis=1) * 100, shift, atol=1e-10)
                    turn = trial["poseNormals"][key]
                    np.testing.assert_allclose(np.linalg.norm(turn, axis=1), 1)

    def test_rounded_contacts_keep_closed_meshes_separate(self):
        # Include both clamps, intermediate widths and the three measured
        # commissure distances of the annotated fixtures, rounded to 0.01 mm.
        for width in (39.97, 42.25, 43.56, 44.10, 45.27, 46.18, 47.49):
            with self.subTest(width=width):
                original, trial = readings(width)
                depth = contact_depth(100 * trial[1]["positions"])
                self.assertTrue((depth > 0.26).all())
                self.assertTrue((depth < contact_depth(100 * original[1]["positions"]) - 0.1).all())
                for old, new in zip(original[:2], trial[:2], strict=True):
                    p, f = new["positions"] * 100, new["triangles"]
                    a, b, c = p[f].transpose(1, 0, 2)
                    normals = np.cross(b - a, c - a)
                    self.assertTrue((np.sum(normals[:, None] * new["normals"][f], axis=2) > 0).all())
                    a, b, c = (old["positions"][f] * 100).transpose(1, 0, 2)
                    baseline = np.cross(b - a, c - a)
                    self.assertTrue((np.sum(normals * baseline, axis=1) > 0).all())
                    static = np.ones((1, 1))
                    crowns = [mesh(p[:, None], f[i * 480 : (i + 1) * 480]) for i in range(8)]
                    for x, y in zip(crowns, crowns[1:]):
                        pairs = near(boxes(x, static), boxes(y, static), 0.15)
                        self.assertGreater(len(pairs), 0)
                        self.assertIsNone(check_pair(x, y, pairs, static, MARGIN + 2 * PAD))

    def test_glb_controls(self):
        stock, trial = readings(44.10)
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "oral.glb"

            def fixed(parts):
                path.write_bytes(glb(parts))
                return fixed_mouth(path)

            control = fixed(stock)
            self.assertEqual(fixed(trial), control)
            # Pigment on a moved tooth, lower cuff, upper premolar and tongue motion.
            for values in (
                trial[1]["colors"][4 * 242],
                trial[1]["positions"][-1],
                trial[0]["positions"][0],
                trial[2]["poses"]["open"][0],
            ):
                original = values.copy()
                values[0] += 1 if values.dtype == np.uint8 else 0.01
                self.assertNotEqual(fixed(trial), control)
                values[:] = original

    def test_detect_missing_or_excessive_crown_change(self):
        stock, trial = readings(44.10)
        with TemporaryDirectory() as tmp:
            left, right = Path(tmp) / "stock.glb", Path(tmp) / "worn.glb"
            left.write_bytes(glb(stock))
            with self.assertRaisesRegex(ValueError, "OralUpper"):
                tooth_motion(left, left)
            right.write_bytes(glb(trial))
            delta = tooth_motion(left, right)
            for name, count in (("OralUpper", 596), ("OralLower", 1158)):
                self.assertEqual(delta[name]["movedVertices"], count)
            trial[1]["positions"][3 * 242 + 3, 1] -= 0.018
            right.write_bytes(glb(trial))
            with self.assertRaisesRegex(ValueError, "OralLower"):
                tooth_motion(left, right)

    def test_controlled_comparison(self):
        original = dict(id="mara", sha256="a", models=dict(face="same", oral=dict(sha256="first")))
        trial = dict(
            original,
            sha256="b",
            dentalProfile="incisal-wear/v1",
            models=dict(face="same", oral=dict(sha256="second")),
        )
        same_except_teeth(original, trial)
        for bad in (
            dict(trial, dentalProfile="unbound"),
            dict(trial, id="simone"),
            dict(trial, models=original["models"]),
            dict(trial, models=dict(trial["models"], face="changed")),
        ):
            with self.assertRaises(ValueError):
                same_except_teeth(original, bad)

    def test_changed_program_and_added_flashes_block_comparison(self):
        a = dict(sha256="a", models=dict(oral=dict(sha256="original")))
        b = dict(sha256="b", dentalProfile="incisal-wear/v1", models=dict(oral=dict(sha256="trial")))
        control = dict(singleExposure=[])
        unchanged = a, control, dict(program="u")
        for after, diagnostic in [
            ((b, control, dict(program="v")), "direction"),
            ((b, dict(singleExposure=[92]), dict(program="u")), "isolated"),
        ]:
            with patch("check_incisal_wear.read_take", side_effect=[unchanged, after]):
                with self.assertRaisesRegex(ValueError, diagnostic):
                    compare([], [])

    def test_visibility_counts_and_lip_seals(self):
        frames = [np.zeros((1, 4), dtype=np.uint8) for _ in range(120)]
        frames[15][:] = [UPPER, LOWER, TONGUE, GUM]
        frames[16][:] = [UPPER, UPPER, TONGUE, TONGUE]
        frames[91][:] = [LOWER, LOWER, LOWER, GUM]
        result = coverage(frames, [10, 14])
        self.assertEqual(result["totals"], dict(upper=3, lower=4, tongue=3, gum=2))
        self.assertEqual(result["singleExposure"], [91])
        self.assertEqual(result["lowerOnlyTrackSingles"], [15, 91])
        frames[92][:] = [TONGUE, 0, 0, 0]
        frames[93][:] = [0, GUM, 0, 0]
        for i in (91, 92, 93):
            with self.assertRaisesRegex(ValueError, "seal"):
                coverage(frames, [i])
        with self.assertRaisesRegex(ValueError, "sample"):
            coverage(frames[:-1], [])


if __name__ == "__main__":
    unittest.main()
