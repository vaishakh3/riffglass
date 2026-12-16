"""Small, deterministic simulations. These tests contain no viewers or recordings."""
import base64
from collections import Counter
from copy import deepcopy
import hashlib
import json
from math import comb
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from panel import FORMAT, encode, freeze, issue, open_study, planning, returns, schedule, unblind, write
from panel_media import digest, STAGES
from panel_score import AREAS, cell_report, report, validate
from panel_stats import inside, interval, right, weighted


def study(n=6, viewers=2, seed=9):
    clips = [{stage: {"media": [f"{i}-{stage}-1", f"{i}-{stage}-2"]} for stage in STAGES} for i in range(n)]
    return {"format": FORMAT, "viewers": viewers, "mode": "pilot", "frames": 120, "reserve": 0,
            "secret": bytes([seed] * 32).hex(),
            "strata": [{"renderer": "native", "shot": "test", "pairs": clips}],
            "diagnostics": [{"kind": "earlier", "round": "still", "clip": {"media": ["X", "Y"]}}]}


def vote(trial, correct=True):
    opposite = "B" if trial["side"] == "A" else "A"
    grades = dict.fromkeys(AREAS[trial["round"]], 1)
    grades["belief"] = 4
    return {"trial": trial["trial"], "answer": trial["side"] if correct else opposite, "guess": None,
            "ratings": {"A": grades.copy(), "B": grades.copy()}, "marks": {"A": {}, "B": {}}}


def packet(session, stamp):
    return {"token": session["token"], "registration": stamp, "format": FORMAT,
            "rows": [vote(t) for t in session["trials"]]}


class Statistics(unittest.TestCase):
    def test_exact_tails_and_interval(self):
        for p in (.1, .5, .9):
            for k in range(13):
                expected = sum(comb(12, j) * p**j * (1-p)**(12-j) for j in range(k, 13))
                self.assertAlmostEqual(right(12, k, p), expected, places=12)
        lo, hi = interval(10, 5, 5)
        self.assertAlmostEqual(lo, .18708602844739852)
        self.assertAlmostEqual(hi, .8129139715526015)
        self.assertAlmostEqual(interval(1, 1, 0)[0], .025)
        self.assertEqual(interval(10, 0, 0), [0, 1])
        self.assertLess(interval(10, 5, 5, 3)[0], lo)

    def test_registered_power_uses_whole_family(self):
        self.assertFalse(inside(interval(588, 294, 294, 3)))
        self.assertTrue(inside(interval(590, 295, 295, 3)))
        exact_tail = sum(comb(590, j) * 45**j * 55**(590-j) for j in range(295, 591)) / 100**590
        self.assertAlmostEqual(right(590, 295, .45), exact_tail, places=12)
        self.assertFalse(planning([600], 0)["adequately_powered"])
        plan = planning([1850], 0)
        self.assertAlmostEqual(plan["joint_power_lower"], .821072780056, places=8)
        self.assertTrue(plan["adequately_powered"])
        self.assertFalse(planning([1850, 1850], 0)["adequately_powered"])
        self.assertFalse(planning([1850], 20)["adequately_powered"])
        self.assertFalse(inside([.45, .54]))
        self.assertFalse(inside([.46, .55]))
        self.assertEqual(weighted([{"n": 2, "interval": [.25, .75]}, {"n": 6, "interval": [0, 1]}]),
                         [.0625, .9375])

    def test_unknown_envelope_covers_every_completion(self):
        lower, upper = interval(29, 12, 10, 6)
        for correct in range(12, 20):
            a, b = interval(29, correct, 29 - correct, 6)
            self.assertLessEqual(lower, a)
            self.assertGreaterEqual(upper, b)


class Assignment(unittest.TestCase):
    def test_no_pseudoreplication(self):
        for n in (1, 2, 3, 23):
            ledger = study(n, 4)
            sessions = schedule(ledger)
            self.assertEqual(sessions, schedule(ledger))
            self.assertNotEqual(sessions, schedule(study(n, 4, seed=8)))
            self.assertEqual(len(sessions), len({s["token"] for s in sessions}))
            self.assertEqual(len(sessions), n * 4 * 3)
            for s in sessions:
                ids = [t["identity"] for t in s["trials"] if t["kind"] == "main"]
                self.assertEqual(len(ids), 1)
                self.assertEqual(s["trials"][-1]["kind"], "earlier")
            for stage in STAGES:
                observations = [(s, t) for s in sessions for t in s["trials"]
                                if t["kind"] == "main" and t["round"] == stage]
                self.assertEqual(Counter(t["identity"] for _, t in observations), Counter({i: 4 for i in range(n)}))
                self.assertEqual(sorted(t["identity"] for s, t in observations if s["primary"]), list(range(n)))
        self.assertEqual({(t["side"], t["first"]) for s in sessions for t in s["trials"]},
                         {("A", "A"), ("A", "B"), ("B", "A"), ("B", "B")})

    def test_guess_skip_and_missing(self):
        ledger = study()
        sessions = schedule(ledger)
        docs = [packet(s, "stamp") for s in sessions]
        primary = [i for i, s in enumerate(sessions) if s["primary"] and s["trials"][0]["round"] == "still"]
        row = docs[primary[0]]["rows"][0]
        row.update(answer="same", guess=row["answer"])
        docs[primary[1]]["rows"][0].update(answer="same")
        docs[primary[2]]["rows"][0].update(answer="skip", ratings={}, marks={})
        docs.pop(primary[3])
        result = report(ledger, {"power": planning([6], 0)}, "stamp", sessions, docs)
        cell = result["cells"][0]
        self.assertEqual((cell["correct"], cell["wrong"], cell["unresolved"]), (3, 0, 3))
        self.assertEqual(cell["primary_votes"]["same_correct"], 1)
        self.assertEqual(cell["primary_votes"]["same_no_guess"], 1)
        self.assertEqual(result["decision"], "pilot_inconclusive")
        self.assertEqual(len(result["cells"]), 3)
        self.assertEqual(result["missing_sessions"], 1)
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            report(ledger, {"power": planning([6], 0)}, "stamp", sessions, docs + docs[:1])

    def test_invalid_rows_and_markers(self):
        t = next(s["trials"][0] for s in schedule(study()) if s["trials"][0]["round"] == "silent")
        r = vote(t)
        validate(r, t, 120)
        for field in ({"comment": "extra"}, {"trial": "foreign"}, {"guess": "A"}, {"answer": "skip"}):
            with self.assertRaises(ValueError):
                validate({**r, **field}, t, 120)
        r["ratings"]["B"]["eyes"] = 3
        with self.assertRaisesRegex(ValueError, "serious issue"):
            validate(r, t, 120)
        for mark in (-1, 120, True, 2.5):
            r["marks"]["B"]["eyes"] = mark
            with self.assertRaisesRegex(ValueError, "Invalid frame"):
                validate(r, t, 120)
        r["marks"]["B"]["eyes"] = 119
        validate(r, t, 120)

    def test_defect_gates_are_independent_of_balanced_identification(self):
        n = 1850
        group = {"pairs": [None] * n, "renderer": "native", "shot": "test"}
        response = [vote({"round": "silent", "side": "A", "trial": "x"}, k == 0) for k in (0, 1)]
        entries = [(p, {"side": "A", "identity": i}, response[i % 2]) for i in range(n) for p in (True, False)]

        def score(ok=True):
            return cell_report(entries, "silent", group, {"power": planning([n], 0)}, 0, ok)
        self.assertEqual(score()["blocks_support"], [])
        self.assertIn("earlier_render_check", score(False)["blocks_support"])
        for i in range(16):
            p, t, row = entries[i * 2]
            bad = deepcopy(row)
            bad["ratings"]["A"]["eyes"] = 3
            bad["marks"]["A"]["eyes"] = 27
            entries[i * 2] = p, t, bad
        self.assertEqual(score()["adverse_areas"], ["eyes"])
        p, t, row = entries[1]
        bad = deepcopy(row)
        bad["ratings"]["A"]["eyes"] = 3
        bad["marks"]["A"]["eyes"] = 33
        entries[1] = p, t, bad
        self.assertIn("recurring_render_defect", score()["blocks_support"])
        bad["marks"]["A"]["eyes"] = 34
        self.assertNotIn("recurring_render_defect", score()["blocks_support"])


class OfflineWorkflow(unittest.TestCase):
    def test_paired_paths_and_disjoint_cohorts(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            spec = {**study(1), "diagnostics": [], "width": 72, "strata": []}
            for path in ("native", "offline"):
                pair = {s: [path + s, "control-" + s] + (["voice"] if s == "speech" else []) for s in STAGES}
                spec["strata"].append({"renderer": path, "shot": "test", "pairs": [pair]})

            def stub(_, names, stage, width, frames, store):
                return {"media": names[:2], "source": names}

            with patch("panel.prepare_pair", stub):
                file = root / "paired.json"
                write(file, encode(spec))
                registration = freeze(file, root / "paired", bytes(32))
                self.assertEqual(registration["sessions"], 12)
                sessions = schedule(open_study(root / "paired")[0])
                self.assertEqual([s["trials"][0]["round"] for s in sessions],
                                 [stage for stage in STAGES for _ in range(4)])
                self.assertEqual(len({s["token"] for s in sessions}), 12)
                spec["strata"][1]["pairs"][0]["speech"][2] = "different-voice"
                file.write_bytes(encode(spec))
                with self.assertRaisesRegex(ValueError, "Control media differ"):
                    freeze(file, root / "unmatched", bytes(32))
                spec["strata"][1]["pairs"][0]["speech"][2] = "voice"
                spec["strata"][1]["pairs"][0]["silent"].reverse()
                file.write_bytes(encode(spec))
                with self.assertRaisesRegex(ValueError, "reused"):
                    freeze(file, root / "swapped", bytes(32))

    def test_blind_bundle_and_seal(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            raw = study(1)
            spec = {**raw, "diagnostics": [], "width": 72}
            spec["strata"][0]["pairs"] = [{s: ["x-" + s, "y-" + s] for s in STAGES}]
            write(root / "spec.json", encode(spec))

            def stub(_, names, stage, width, frames, store):
                blobs = [name.encode() for name in names]
                for b in blobs:
                    write(store / digest(b), b)
                return {"media": list(map(digest, blobs)), "source": list(map(digest, blobs))}

            private = root / "private"
            with patch("panel.prepare_pair", stub):
                prepared = freeze(root / "spec.json", private, bytes(32))
            ledger, _, stamp = open_study(private)
            self.assertEqual(stamp, prepared["registration_sha256"])
            page = root / "blind.html"
            issue(private, 1, page)
            text = page.read_text(encoding="utf8")
            payload = json.loads(text.split('id="packet">')[1].split("</script>")[0])
            self.assertEqual(set(payload), {"format", "registration", "token", "frames", "trials"})
            self.assertEqual(set(payload["trials"][0]), {"A", "B", "trial", "round", "first"})
            self.assertNotIn(ledger["secret"], text)
            script = text.split("<script>")[1].split("</script>")[0].encode()
            self.assertIn("sha256-" + base64.b64encode(hashlib.sha256(script).digest()).decode(), text)
            self.assertIn("connect-src 'none'", text)
            folder = root / "answers"
            folder.mkdir()
            answer = folder / "one.json"
            write(answer, encode(packet(schedule(ledger)[0], stamp)))
            _, frozen = returns(folder)
            receipt = root / "receipt.json"
            write(receipt, encode(frozen))
            keys = (private, folder, receipt, stamp, frozen["returns_sha256"])
            self.assertEqual(unblind(*keys)["decision"], "pilot_inconclusive")
            answer.write_bytes(answer.read_bytes() + b" ")
            with self.assertRaisesRegex(ValueError, "changed"):
                unblind(*keys)
            for f in (private / "media").iterdir():
                f.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "differs"):
                issue(private, 1, root / "changed.html")


if __name__ == "__main__":
    unittest.main()
