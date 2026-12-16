# Offline report for the paired layout repair study

[repair-report.mjs](repair-report.mjs) supplements the [frozen protocol](repair-trials/PROTOCOL.md). Use the original engine at `85e1854099f29f0d75b359cd4fb3b012be660748` with its locked dependencies and Node version. The externally recorded freeze SHA-256 is `2454f927f1dc3b28baef3a978880232efe386cb497138067243423a8202b9179`. The adapter adds no inference step.

## Private review

Wait for both profiles’ draft and repair journals to be complete and independently sealed. Supply `ENGINE` as a trusted checkout of the frozen revision and `TOOLS` as the trusted npm project containing node-llama-cpp 3.22.4. Each of `SMALL` and `LARGE` contains `draft/` and `repair/`. Keep them and `REQUESTS` outside the checkout. Use the externally recorded digests for the controls, deck and four reports. Each journal seal is its original `reportSha256`, distinct from the checksum of its saved file.

Run from the checkout containing this adapter, with `OUT` pointing to a separate directory. The verification order prevents scoring a profile while another journal remains unsealed.

```sh
set -eu
adapter=benchmarks/authoring/repair-report.mjs
cat > "$OUT/pins.json" <<EOF
{
  "revision": "$REV",
  "protocolSha256": "$FREEZE_SHA",
  "requestsSha256": "$REQUESTS_SHA",
  "deckSha256": "$DECK_SHA",
  "planSha256": "$PLAN_SHA",
  "reports": [
    {"draftSha256": "$SMALL_DRAFT", "repairSha256": "$SMALL_REPAIR"},
    {"draftSha256": "$LARGE_DRAFT", "repairSha256": "$LARGE_REPAIR"}
  ]
}
EOF
replay_repair() {
  node "$adapter" --pins "$OUT/pins.json" --engine "$ENGINE" --requests "$REQUESTS" \
    --journal "$SMALL" --journal "$LARGE" --tools "$TOOLS" "$@"
}
replay_repair > "$OUT/public.json"
sha256sum "$OUT/public.json"
```

Record that SHA-256 independently as `PUBLIC_SHA`. Run `replay_repair --verify "$OUT/public.json" --sha256 "$PUBLIC_SHA"` to compare the entire private replay with the published bytes. It reconstructs the controls, both prompt schedules, stream receipts, native grammar checks and original grades. It never loads model weights. If a journal is incomplete or unrecoverable, withhold the comparison and account for interrupted sessions separately. A sealed interrupted reservation stays in its denominator. Only complete stream events contribute to the observed lower bound.

## Public verification

Readers need the adapter checkout and its locked dependencies, the public file and its external digest. The following commands check the exact bytes, recompute the tables and decision, and render Markdown. Add `--pins FILE` to compare separate operator pins. Private replay is required to verify the original inputs, meters, grammar acceptance and correctness judgments.

```sh
node benchmarks/authoring/repair-report.mjs --verify public.json --sha256 "$PUBLIC_SHA"
node benchmarks/authoring/repair-report.mjs --verify public.json --sha256 "$PUBLIC_SHA" --tables
```

Case numbers are one-based positions in the shared deck. Generic goes first on odd cases and feedback on even cases. Native audit indices are zero-based, with all twelve drafts before the twenty-four interleaved retries. Each case uses local ordinal labels for groups in its error lists. For example, `2.on` means the support field of the second group encountered among that case’s mismatches. These labels have no meaning across cases or profiles. `altered` records corrected, introduced and retained discrepancies against the requested fields. Changes on impossible requests only describe departures from the witness.

The JSON retains failure stages, the SDK status, pairwise gains and losses, explicit declines, accepted wrong and clear wrong cases, stream meters and session intervals. It omits text, case and group names, individual response hashes, diagnostics, paths and host identifiers. The separate session wall durations include work outside metered turns. The two draft-plus-retry paths each include the initial twelve calls. The 36-turn total bills the shared drafts once. The frozen grader alone supplies the improvement flag. A missed flag is inconclusive.
