# Can a compiler note help repair one line?

With a generic error, Qwen2.5-Coder 1.5B repaired **0 of 6** modules and
7B repaired **1 of 6**. Adding one compiler note raised those counts to
**2 of 6** and **5 of 6** respectively. The note preserved every existing
pass. All 24 calls finished normally.

Each model saw the same six defects twice in fresh contexts. The note was
the only prompt change within each pair. Each arm went first on three
tasks. Both used seed 17, one answer per task and the same one-line grammar.
The [original protocol](PROTOCOL.md)
fixed the order, budget and scoring before inference. Every line that
compiled also matched the reference mesh and all 12 evaluated film frames.

| Qwen | Feedback | Passed | Compiled | Input tokens | Output tokens |
| --- | --- | ---: | ---: | ---: | ---: |
| 1.5B | generic | 0/6 | 0/6 | 1617 | 102 |
| 1.5B | guided | 2/6 | 2/6 | 1781 | 117 |
| 7B | generic | 1/6 | 1/6 | 1617 | 110 |
| 7B | guided | 5/6 | 5/6 | 1781 | 122 |

| Case | 1.5B generic | 1.5B guided | 7B generic | 7B guided |
| --- | --- | --- | --- | --- |
| dial | RG101 | RG101 | RG101 | pass |
| stamp | RG101 | RG101 | pass | pass |
| vane | RG101 | RG101 | RG101 | RG101 |
| cabin | RG101 | pass | RG207 | pass |
| flag | RG205 | RG205 | RG205 | pass |
| case | RG205 | pass | RG205 | pass |

Codes describe the returned line. RG101 is a syntax error, RG205 marks an
unknown name or method here, and RG207 rejected adding two meshes.

## What changed

- Both models fixed **cabin** with `merge([shell, roof])` and **case** with
  `sceneShot(stage, 1s)` only in the guided arm. The generic answers
  separated the two meshes with a comma or plus sign and invented a
  `toClip` method for the scene.
- On **flag**, the generic answers tried nonexistent mesh methods. With the
  note, 7B supplied `object3d("flag", Model, center)`. The 1.5B model copied
  the placeholder `at` as an undefined name. Its error code stayed RG205.
- On **dial**, only guided 7B replaced colons with equals signs.
  The 1.5B model repeated the broken line twice. On **stamp**, 7B used
  `let` both times and 1.5B kept `const`.
- Neither model fixed **vane**. Each gave identical answers across arms.
  The 1.5B model kept the colons. The 7B model reordered the arguments but
  still wrote parameter types at the call site.

The notes added 164 input tokens per model across the six tasks. Output
grew by 15 tokens for 1.5B and 12 for 7B. Both sizes used Q4_K_M weights
on two CPU threads. This public pilot covers six selected defects at one
seed. It cannot estimate success on new tasks. A note can supply most of
a repair, and the checker accepts a limited set of constructors. It
compares scene values without rendering or exporting.

## Check the evidence

The [archive](journals.json.gz) contains 100 original UTF-8 files. Each
run keeps the manifest, report, prompts, streams, answers and scored rows.
The [reader](journals.mjs) verifies the frozen plan, protocol and original
report hashes before extraction. The [test](../../../../test/call-trials-evidence.test.mjs)
checks the tables above and rejects changed or missing records.

Use Node 24.22.3 from this repository. The frozen verifier replays the
answers offline without model weights. Installation needs the packages
from the pinned lockfile.

    node --test test/call-trials-evidence.test.mjs
    rev=0ad626bbf547fcdb494f896a56546b530f9d00b6
    tmp=$(mktemp -d)
    mkdir "$tmp/frozen"
    git archive "$rev" src package.json package-lock.json templates/asset docs/examples \
      benchmarks/authoring test/call-trials.test.mjs | tar -x -C "$tmp/frozen"
    (cd "$tmp/frozen" && npm ci --ignore-scripts)
    node docs/release/agent-proof/call-trials/journals.mjs --unpack "$tmp/runs"
    for model in q15 q7; do
      node "$tmp/frozen/benchmarks/authoring/call-trials/run.mjs" \
        --revision "$rev" --verify --out "$tmp/runs/$model"
    done

Compare the two printed `reportSha256` values with the constants in the
reader. To rebuild the archive, copy `journals.mjs` and `PROTOCOL.md` into
a fresh directory and run that copy with `--pack "$tmp/runs"`. The hashes
detect changed records but cannot independently establish model origin.
