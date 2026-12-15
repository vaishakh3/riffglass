# Revisiting the released face descriptions

This is a development replay. The reader developer saw the 44 descriptions, answers and initial decisions before starting the revision. Freeze this method and the replay script before changing the reader. The [independent comparison](PROTOCOL.md) remains on its original revisions and keeps its original scores.

Use all 44 records, in order, with the same two tracks and unchanged judge. The control is the revised reader in the original comparison, at `8229d84e022a43dbd808f2d752dd50a379709811`. Substitute only the current `src/brief.mjs` for the second reader. Use the same diagnostic implementation and the original engine. Verify the initial report, case file, author notes, judge, protocol and archived engine by SHA-256. Require each of the 44 control decisions, plans and measurements to reproduce the original record exactly. Stop on any mismatch.

Record net changes, gains, losses, errors, completeness and the revised decision for each case. Keep a development target of recovering previously incorrect layouts and all four missed clarifications with no losses on either track. Review the diagnostic text separately. A generic refusal earns credit under the frozen rule even when it does not explain the requested choice. An increase on these descriptions gives no estimate of results on unseen designs. Test new phrasings and unrelated controls separately. Use no models, renderer or file edits during scoring.

Pass the engine archive from the [original run](PROTOCOL.md#run) as the sole argument to `node benchmarks/authoring/face-trials/recheck.mjs`. The report goes to standard output.
