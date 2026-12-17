"""Exercise the four-portrait comparison offline, without detector weights."""

import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import check_detector as check


def inputs(name):
    folder = check.FIXTURES / name
    doc = json.loads((folder / "points.json").read_text(encoding="utf-8"))
    return folder, doc


class Study(unittest.TestCase):
    def test_all_saved_images_and_annotation_digests(self):
        for name in check.CASES:
            with self.subTest(subject=name):
                folder, ann = inputs(name)
                _, meta = check.source.image((folder / (name + ".png")).read_bytes())
                self.assertEqual(ann, check.saved_draft(name, folder / "points.json", meta))
                self.assertEqual(ann["draft"]["version"], "0.10.35")
                if name == "dev":
                    ref = json.loads((folder / "observations.json").read_text(encoding="utf-8"))
                    self.assertEqual(meta["sha256"], ref["sha256"])
                    truth = ref["observations"]
                else:
                    ref = check.source.decode((folder / "landmarks.json").read_bytes())
                    check.source.validate(ref, meta)
                    truth = {k: v["xy"] for k, v in ref["points"].items()}
                measured = check.compare(truth, ann["points"])
                self.assertEqual(measured["draftFit"]["n"], 18)
                self.assertEqual(measured["draftHeld"]["n"], 7)
                self.assertGreater(measured["handIpdPx"], 80)
                self.assertGreater(measured["draftFit"]["meanPx"], 0)
                self.assertNotIn("projectedFit", measured)

    def test_wrong_source_configuration_or_model(self):
        _, ann = inputs("mara")
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "draft.json"
            for change in [
                dict(focalPixels=3800),
                dict(groom="knot"),
                dict(identity="simone"),
                dict(image=dict(ann["image"], sha256="0" * 64)),
                dict(draft=[]),
                dict(draft=dict(ann["draft"], modelSha256="0" * 64)),
                dict(draft=dict(ann["draft"], hairlinePriorCount=True)),
                dict(draft=dict(ann["draft"], wingEvidence=[1, False])),
            ]:
                with self.subTest(fields=tuple(change)):
                    path.write_text(json.dumps(dict(ann, **change)), encoding="utf-8")
                    with self.assertRaises(ValueError):
                        check.saved_draft("mara", path, ann["image"])

    def test_score_is_euclidean_and_normalized_by_the_manual_pupils(self):
        points = inputs("dev")[1]["points"]
        truth = {k: list(v["xy"]) for k, v in points.items()}
        truth.update(rightIris=[400, 100], leftIris=[600, 100])
        table = {k: {"estimated": list(xy)} for k, xy in truth.items()}
        table["lowerLip"]["estimated"] = [x + d for x, d in zip(truth["lowerLip"], (3, 4))]
        report = {"fitted": {"landmarks": table}}
        score = check.compare(truth, points, report, {"lowerLip": table["lowerLip"]})
        self.assertEqual(score["handIpdPx"], 200)
        self.assertAlmostEqual(score["projectedHeld"]["nme"], 5 / (7 * 200))
        self.assertEqual(score["projectedFit"]["meanPx"], 0)
        self.assertEqual(score["pigmentDeltaPx"]["lowerLip"], [3, 4])
        self.assertGreater(score["draftHeld"]["meanPx"], 1)
        for k in ("rightEar", "lowerLip"):
            moved = copy.deepcopy(points)
            moved[k].update(visible=True, confidence=0.5, set="fit")
            with self.assertRaisesRegex(ValueError, "split"):
                check.compare(truth, moved)

    def test_unverified_interval_keeps_draft_measurements(self):
        with patch.object(check, "project", side_effect=check.UnsafeLining("interval")):
            row = check.case("dev", None, check.FIXTURES)
        self.assertEqual(row["rejected"], "interval")
        self.assertEqual(row["draftFit"]["n"], 18)
        self.assertIsNone(row["geometry"])
        self.assertNotIn("projectedHeld", row)
        with patch.object(check, "project", side_effect=ValueError("malformed data")):
            with self.assertRaisesRegex(ValueError, "malformed data"):
                check.case("dev", None, check.FIXTURES)

    def test_reject_unsafe_pose_before_scoring_against_independent_observations(self):
        reads = []
        read = check.source.read_bytes

        def probe(path, *args):
            reads.append(path.name)
            return read(path, *args)

        def reject(rgb, ann):
            self.assertEqual(reads, ["dev.png", "points.json"])
            raise check.UnsafePose("open pose")

        with patch.object(check.source, "read_bytes", probe), patch.object(check, "project", reject):
            row = check.case("dev", None, check.FIXTURES)
        self.assertEqual(reads[-1], "observations.json")
        self.assertEqual(row["rejected"], "open pose")
        self.assertEqual(row["draftFit"]["n"], 18)
        self.assertNotIn("projectedHeld", row)
        self.assertIsNone(row["geometry"])


if __name__ == "__main__":
    unittest.main()
