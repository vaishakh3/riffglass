# Is it worth keeping the saved sheet while an editor stays open?

This experiment compares the existing `previewControl` with a version that keeps the last eligible saved mesh sheet on one open project. It still loads and renders each new draft and checks the saved plan and inputs. The candidate limits the stored key, report, PNG and tile pixels to 2 MiB per project. Measure both the likely benefit on repeated edits and the extra costs when reuse fails.

## Before measuring

Use the [runner](run.mjs) with two isolated, trusted SDK archives. A is [5c6d569](https://github.com/vaishakh3/riffglass/tree/5c6d569a90a818efa8b0c2f8abe357f66d0fa98a). B replaces only `src/control-preview.mjs`. Both file hashes and the digest of the remaining paths and file hashes are pinned, along with the [published copy check](../../docs/benchmarks/preview-control/results.json). Verify the SDK inputs before and after timing. The lockfile is pinned. The installed dependency tree is outside those hashes.

Use Linux, Node 24 and dependencies installed from the base lockfile. From the checkout with this runner, set `candidate` to the path to the candidate module, then choose a single available CPU.

```sh
set -eu
cpu=4
mkdir -p build
d=$(mktemp -d build/preview-sessions.XXXXXX)
mkdir "$d/base"
git archive 5c6d569a90a818efa8b0c2f8abe357f66d0fa98a \
  src kernels package.json package-lock.json templates/asset docs/examples/workshop |
  tar -x -C "$d/base"
cp -R "$d/base" "$d/memo"
cp "$candidate" "$d/memo/src/control-preview.mjs"
run_sessions() {
  taskset -c "$cpu" node --max-old-space-size=128 --max-semi-space-size=4 \
    --v8-pool-size=1 benchmarks/preview-sessions/run.mjs "$@"
}
node --test test/preview-sessions.test.mjs
run_sessions --check-inputs "$d/base" "$d/memo"
run_sessions "$d/base" "$d/memo" "$d/results.json"
run_sessions --verify "$d/results.json"
```

The tests use synthetic data only. Input verification loads no SDK. Timing creates a new file and a sibling `.jsonl` journal. Preserve every journal, including interrupted attempts. Disclose failures, revisions to this protocol and reruns. Keep every pair, including outliers. Use the first complete run. A mismatched output invalidates the candidate. If the runner itself needs repair, register the change before repeating the complete comparison.

## Session design

Use eight paired blocks. Each runs A and B sequentially in separate fresh processes, without SDK filesystem writes. Alternate the first SDK in the sequence A B B A B A A B. Run both projects and both session modes in each process. Each combination of SDK order, project order and session order occurs once. The child flags in the result include the 128 MiB old space and 4 MiB semi-space limits.

In each session, request five `compare: true` previews via exact sheet selections with 80 × 80 tiles. Keep the project on disk unchanged. Each edit is a new proposal against the original source.

| Project | First | Second | Third | Views in order |
| --- | --- | --- | --- | --- |
| Workshop Cup · glaze | `#b64720` | `#61a039` | `#f2be75` | front, quarter |
| CreekCrossing · posts per side | 12 | 4 | 9 | high, front, right, back |

The fourth call repeats the third edit with reversed views. That must invalidate the saved layout. The fifth restores the first edit and its view order. After every call, overwrite the returned saved PNG and change the first view in its report to catch mutable aliases. In retained sessions, open the project and obtain its control sheet once. In disposable sessions repeat that setup for every call. The first preview in each session starts without a saved sheet. There is no warm-up. Later sessions in a process share module and JIT state.

Every one of the 320 previews must agree across SDKs, modes and repeats. Match the entire proposal, full reports including fingerprints, both PNGs and all per-view pixel counts by SHA-256 or exact equality. Recount differences independently by inflating the two PNGs, counting each changed RGBA pixel in a tile once and excluding label bands. Require the first and restored calls to match the published proposals, PNG hashes, pixels and view order. Check the saved PNG on both additional edits. Require distinct revisions and draft hashes for all three values, reversed counts on reversed views, and exact restoration. The offline verifier recomputes the summary and compares each child's proof digest against the retained checks. It cannot reconstruct the images from digests.

## Decision rules

Use process CPU time (user plus system) as primary because this is a shared host. Also report monotonic elapsed time. Time setup and each native preview separately. Session time sums all five preview calls and all required setups. Exclude process startup, SDK import, explicit garbage collection, result checks and mutations. Measure a retained editor's two new same-layout edits by summing calls two and three **within each process**. Keep first-use, reversed and restored layout times separate.

Compare B/A within each block before aggregating. Report medians of raw times and ratios, ratio ranges, wins, ties and the range of median ratios when omitting one block at a time. That sensitivity range has no confidence level. The candidate passes only if all checks succeed and all four gates hold.

- For the two new same-layout edits in retained sessions, median CPU ratio at most 0.85 and at least six wins in eight pairs on at least one project.
- For the same measurement, median CPU ratio at most 1.05 on each project.
- Full-session median CPU ratio at most 1.10 on each project in **both** modes.
- Median within-pair increase in peak process RSS at most 16 MiB.

Peak RSS includes startup, verification and all sessions. Separately sample heap, array buffers and RSS after requested garbage collection before the series, after verification, and after releasing the project. Report B's change since the initial sample minus A's change within each pair. These noisy process measurements include bookkeeping and compiler state. Only retained sessions hold a project at the second sample. Avoid inferring the cache size from RSS or treating a CPU gain as proof of sub-second response. This test covers two mesh examples on one host. Source and asset invalidation, larger sheets and films need separate checks.
