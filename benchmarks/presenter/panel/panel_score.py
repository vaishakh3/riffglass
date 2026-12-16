"""Validate anonymous packets and score preregistered independent lanes."""
from collections import Counter, defaultdict
from itertools import combinations

from panel_media import check, STAGES
from panel_stats import ALPHA, LOW, HIGH, inside, interval, right, weighted

STILL = ("eyes", "skin", "mouth", "hair", "body", "light")
AREAS = {"still": STILL, "silent": STILL + ("movement", "flicker"),
         "speech": STILL + ("movement", "flicker", "voice", "sync")}


def validate(row, trial, frames):
    check(type(row) is dict and set(row) == {"trial", "answer", "guess", "ratings", "marks"} and
          row["trial"] == trial["trial"], "Unexpected or reordered trial")
    answer, guess = row["answer"], row["guess"]
    check(answer in ("A", "B", "same", "skip") and (guess is None or
          (answer == "same" and guess in ("A", "B"))), "Invalid identification or optional guess")
    ratings, marks = row["ratings"], row["marks"]
    if answer == "skip":
        check(ratings == {} and marks == {}, "A skipped comparison cannot carry ratings")
        return
    keys = set(AREAS[trial["round"]])
    check(type(ratings) is dict and type(marks) is dict and
          set(ratings) == set(marks) == {"A", "B"}, "Missing side")
    for side in "AB":
        scores = ratings[side]
        check(type(scores) is dict and set(scores) == keys | {"belief"}, "Invalid rating areas")
        for key, value in scores.items():
            check(type(value) is int and 0 <= value <= (5 if key == "belief" else 3), "Invalid rating")
        issues = {key for key in keys if scores[key] == 3}
        check(type(marks[side]) is dict and set(marks[side]) == issues, "Every serious issue needs a frame")
        limit = 1 if trial["round"] == "still" else frames
        check(all(type(i) is int and 0 <= i < limit for i in marks[side].values()), "Invalid frame")


def classify(trial, row):
    if row is None:
        return "missing"
    if row["answer"] == "skip":
        return "skip"
    if row["answer"] == "same":
        if row["guess"] is None:
            return "same_no_guess"
        return "same_correct" if row["guess"] == trial["side"] else "same_wrong"
    return "correct" if row["answer"] == trial["side"] else "wrong"


def tally(entries, stage):
    """One session contributes at most once to a particular round within a cell."""
    keys = AREAS[stage]
    answered = Counter()
    complete = Counter()
    marks = defaultdict(list)
    scores = {name: {key: [0] * (6 if key == "belief" else 4) for key in (*keys, "belief")}
              for name in ("render", "camera")}
    discordant = {key: [0, 0] for key in keys}
    for primary, trial, row in entries:
        answered[classify(trial, row)] += 1
        if not row or row["answer"] == "skip":
            continue
        if all(all(v.values()) for v in row["ratings"].values()):
            complete[trial["identity"]] += 1
        severe = {}
        for side in "AB":
            source = "render" if side == trial["side"] else "camera"
            for key, value in row["ratings"][side].items():
                scores[source][key][value] += 1
            severe[source] = row["marks"][side]
            for key, frame in severe[source].items():
                marks[(trial["identity"], source, key)].append(frame)
        if primary:
            for key in keys:
                yes, no = row["ratings"][trial["side"]][key], row["ratings"]["B" if trial["side"] == "A" else "A"][key]
                if yes and no and (yes == 3) != (no == 3):
                    discordant[key][0 if yes == 3 else 1] += 1
    events = []
    for (identity, source, key), observations in sorted(marks.items()):
        recurrent = any(abs(a - b) <= 6 for a, b in combinations(observations, 2))
        events.append({"block": identity, "source": source, "area": key,
                       "frames": sorted(observations), "recurrent": recurrent})
    return {"all_votes": dict(answered), "ratings": scores, "serious_events": events,
            "replicated_blocks": sum(n >= 2 for n in complete.values())}, discordant


def cell_report(entries, stage, group, registration, reserve, diagnostic_ok):
    counts = Counter(classify(t, r) for primary, t, r in entries if primary)
    n = len(group["pairs"])
    check(sum(counts.values()) == n, "Unexpected primary allocation")
    correct = counts["correct"] + counts["same_correct"]
    wrong = counts["wrong"] + counts["same_wrong"]
    unknown = n - correct - wrong
    cells = registration["power"]["cells"]
    bounds = interval(n, correct, wrong, cells)
    summary, discordant = tally(entries, stage)
    recurring = {event["source"] for event in summary["serious_events"] if event["recurrent"]}
    # Separate adverse screen. This never supplies positive evidence of equivalence.
    tests, adverse = {}, []
    for key, (render, camera) in discordant.items():
        p = right(render + camera, render, .5)
        tests[key] = {"render_only": render, "camera_only": camera, "p_one_sided": p}
        if p <= ALPHA / (cells * max(map(len, AREAS.values()))):
            adverse.append(key)
    reasons = []
    if not registration["power"]["adequately_powered"]:
        reasons.append("underpowered_design")
    if unknown > reserve:
        reasons.append("unknown_budget_exceeded")
    if summary["replicated_blocks"] * 100 < 95 * n:
        reasons.append("insufficient_independent_defect_ratings")
    if not diagnostic_ok:
        reasons.append("earlier_render_check")
    if "camera" in recurring:
        reasons.append("recurring_camera_defect")
    if "render" in recurring:
        reasons.append("recurring_render_defect")
    if adverse:
        reasons.append("excess_render_defects")
    if not inside(bounds):
        reasons.append("outside_band" if bounds[0] >= HIGH or bounds[1] <= LOW else "interval_not_contained")
    return {"renderer": group["renderer"], "shot": group["shot"], "round": stage,
            "n": n, "correct": correct, "wrong": wrong, "unresolved": unknown,
            "primary_votes": dict(counts), "interval": bounds, "within_band": inside(bounds),
            "paired_serious": tests, "adverse_areas": adverse, "blocks_support": reasons, **summary}


def report(ledger, registration, stamp, sessions, responses):
    assigned = {s["token"]: s for s in sessions}
    received = {}
    for packet in responses:
        check(type(packet) is dict and set(packet) == {"format", "token", "registration", "rows"} and
              packet["format"] == ledger["format"] and packet["registration"] == stamp, "Wrong study or response format")
        token = packet["token"]
        check(isinstance(token, str) and token in assigned and token not in received,
              "Duplicate or unknown session. Resolve before unblinding.")
        rows, trials = packet["rows"], assigned[token]["trials"]
        check(type(rows) is list and len(rows) == len(trials), "Incomplete packet. Use explicit skips.")
        for row, trial in zip(rows, trials):
            validate(row, trial, ledger["frames"])
        received[token] = rows

    groups = defaultdict(list)
    for session in sessions:
        packet = received.get(session["token"])
        for i, trial in enumerate(session["trials"]):
            key = (session["stratum"], trial["kind"], trial["round"])
            groups[key].append((session["primary"], trial, packet[i] if packet else None))

    cells, diagnostic = [], []
    for g, group in enumerate(ledger["strata"]):
        valid = False
        for item in ledger["diagnostics"]:
            kind, stage = item["kind"], item["round"]
            entries = groups[g, kind, stage]
            summary, _ = tally(entries, stage)
            if kind == "earlier":
                valid = 4 * summary["all_votes"].get("correct", 0) >= 3 * len(entries)
            diagnostic.append({"renderer": group["renderer"], "shot": group["shot"],
                               "kind": kind, "round": stage, "scheduled": len(entries), **summary})
        for stage in STAGES:
            cells.append(cell_report(groups[g, "main", stage], stage, group, registration,
                                     ledger["reserve"], valid))

    combined = []
    for path in sorted({row["renderer"] for row in cells}):
        for stage in (*STAGES, "all"):
            rows = [r for r in cells if r["renderer"] == path and (stage == "all" or stage == r["round"])]
            combined.append({"renderer": path, "round": stage, "weighted_interval": weighted(rows),
                             "all_cells_clear": not any(r["blocks_support"] for r in rows)})
    reasons = {reason for row in cells for reason in row["blocks_support"]}
    if ledger["mode"] == "pilot":
        status = "pilot_inconclusive"
    elif reasons & {"recurring_render_defect", "excess_render_defects", "outside_band"}:
        status = "failed_gate"
    elif reasons:
        status = "inconclusive"
    else:
        status = "equivalent_in_registered_cells_only"
    return {"decision": status, "scheduled_sessions": len(sessions), "submitted_sessions": len(received),
            "missing_sessions": len(sessions) - len(received), "power": registration["power"],
            "cells": cells, "combined": combined, "diagnostics_descriptive_only": diagnostic}
