# Do compiler notes help a model repair a call?

One run is **six paired repairs, 12 reserved calls per model**. This is a
small, public diagnostic pilot. Freeze this directory and the tests before
either model runs. Retain every slot, including failures.

## Design

The source, goal, failing line, system message, grammar, seed and decoding
settings are identical within each pair. The generic arm sees the first
formatted error from 3d70f210c1850cd9730c47c293869d6436df1555, immediately
before ed2c969. The guided arm gets the same output plus the current
compiler's one note. Preflight checks the exact heading, location, excerpt
and caret and compiles each reference repair. No prior compiler installation
is needed. Case IDs, reference solutions, checks and earlier responses stay
out of the messages. Generic goes first on dial, vane and flag. Guided goes
first on stamp, cabin and case.

Both registered Qwen2.5-Coder-Instruct Q4_K_M sizes (1.5B and 7B) use
node-llama-cpp 3.22.4, CPU, two threads, fresh context, serial requests,
seed 17, temperature 0.25, top-k 40, top-p 0.95. The shared runner caps
each call at 6,000 input tokens, 1,200 output tokens, 8,192 total context
and 900 seconds. The same grammar permits a single line of 1–144 printable
ASCII characters. There is no second attempt or dialogue.

## Outcome

The primary outcome is the count passing **out of six per arm per model**.
Report both, generic only, guided only and neither by case, plus the
compilation count, statuses and observed token totals. Only normal stops
qualify. A candidate must be a single immutable binding of the original
name without commentary. The checker overlays just that line in memory and
compiles the module. It plans only names, strings, numbers, lists and calls
to box, cylinder, fin, merge, point3, object3d and sceneShot. Stamp must
still refer to its amount parameter. Other valid constructions can score
unsupported. The compiled count includes in-scope lines that type-check but
fail evaluation or the semantic check, and unsupported expressions that
type-check. An invalid envelope never receives compilation credit.

A pass requires the reference mesh, part and triangle counts, one-second
duration, 12 fps and **all 12 evaluated scene samples** to match. Comparison
uses SHA-256 of serialized runtime values, including order, names, motion and
camera. Equivalent positional or named arguments can pass. The checker
does not render, export or judge aesthetics. Hash equality can reject
visually equivalent representations. Two cases cover colon syntax. The
others cover local binding, list assembly, node placement and scene duration.
These deliberately selected failures and one seed cannot estimate broad
authoring performance or statistical significance. The notes add tokens and
may supply a near-literal repair. This comparison measures the entire note.

## Reproduce

Use a clean checkout of the frozen commit, Node 24 and npm ci. Supply the
trusted local npm project containing the pinned binding and the two verified
local GGUF paths. OUT must already exist outside the checkout. Use fresh
subdirectories. The revision is a supplied label, so record the actual
checkout SHA. The manifest also binds the SDK, study sources, template
manifests, lockfile, Node version, profiles, schedule and reference digests.

    trial=benchmarks/authoring/call-trials/run.mjs
    rev=$(git rev-parse HEAD)
    node --test test/call-trials.test.mjs
    node "$trial" --revision "$rev" --plan > "$OUT/plan.json"
    node "$trial" --revision "$rev" --tools "$TOOLS" --weights "$GGUF_1_5B" --out "$OUT/q15"
    node "$trial" --revision "$rev" --tools "$TOOLS" --weights "$GGUF_7B" --out "$OUT/q7"
    node "$trial" --revision "$rev" --verify --out "$OUT/q15"
    node "$trial" --revision "$rev" --verify --out "$OUT/q7"

If interrupted, append --resume to the exact inference command. A reserved
turn with no final answer becomes an interruption. Only complete stream
events contribute to its lower bound. Unknown calls remain explicit.
A run with fewer observed calls than slots must disclose that gap.

Archive the **whole directory**. Each turn retains input.json (reservation
and raw prompt), stream.jsonl when created, answer.json (returned text,
stop, errors and meter), and row.json (score and hashes). The runtime counts
the final prompt token in generation. Observed input adds it back when
output is positive. Preserve the raw meter and separate prompt and response
tokenization. Results include session timings and the paired summary.
Verification rebuilds the prompts and fingerprints, checks the sealed
report, replays all answers and recomputes the summary without the model.
Keep the printed report hash separately. Local hashes detect drift but
cannot independently prove model origin or prevent wholesale replacement.
