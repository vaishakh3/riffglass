# Saturday market control proposals

A small project exposes 16 controls for a flower cart, a coffee cart and a film. The editor proposes one source change or declines. We checked whether it picked the intended control and value, respected requests to leave other settings alone and reported every affected export.

| Group | Correct edits before → after | Correct refusals before → after | Unsafe proposals before → after |
| --- | ---: | ---: | ---: |
| Original 56 | 20/24 → 24/24 | 32/32 → 32/32 | 0 → 0 |
| Exploratory 24 | 9/12 → 11/12 | 11/12 → 12/12 | 1 → 0 |
| Sign diagnostic 9 | 3/3 → 3/3 | 4/6 → 6/6 | 2 → 0 |

**The recheck is post hoc.** All three groups and their results were available to the editor developers before the final fixes. Keep the rows separate. The follow-ups used earlier outcomes, and two requests in the sign diagnostic repeat earlier cases. These synthetic examples from one project cannot estimate reliability for a user population.

## Who knew what

An independent AI coding agent wrote the project, requests and expected outcomes. For the first group it used SDK documentation and public language examples. It froze the 56 requests before accessing the SDK or seeing any results. The author did not inspect the resolver implementation. After seeing those results, it wrote 12 pairs of similar requests with opposite expected outcomes. After seeing B08, it isolated the wording and sign in nine more cases. Each group had its own freeze before its first run.

The scorer and editor ran locally without model calls. References to “no model” in the original methods concern execution. For each case the scorer passed only the target and request to `proposeControl` on the same unchanged project. The expected outcome stayed in the scorer. No request was retried within a run.

## What changed

- **Original.** The four recovered edits were the alias “hold time” (06), a correction (16), an expressly excluded alternative (17) and an already satisfied height condition (19). Cases 25 and 26 require a refusal because two switches share the alias “lights”, even though only one switch can change. In 28, “Sage” also names more than one preset.
- **Pairs.** The editor now makes the requested edits when the stated height or color already holds (B17 and B19). It still declines B18 and B20 when that condition is false. B03 remains a missed edit. It asks to keep Title at “SATURDAY” while editing End title. The editor deliberately treats the shared word “title” as a possible conflict. We retained the original positive expectation. B04 adds a space just before the closing quote. Both declined, so that pair alone gives no evidence that the editor detected the space.
- **Signs.** The tray starts at +10 cm. “Move tray offset −5cm” could specify a destination of −5 cm or a decrease to +5 cm. The baseline proposed −5 cm with either minus sign and declined the bare plus sign. The recheck declines all three bare forms. Both versions declined all three relative requests with “by” and accepted all three absolute requests with “to”. S02 repeats B08 and S03 repeats 49.

The [frozen scorer](run.mjs) checks the starting controls and consumers, then checks each proposal’s identity, source binding, literal span, units, type, range and affected exports. It uses absolute numeric tolerance 10⁻⁹ in authored units. All emitted proposals passed those checks, including the ambiguous moves. “Unsafe” means a proposal where the frozen expectation required refusal. The study did not apply edits, rebuild the project, inspect pixels or test structured selections.

## Evidence and replay

| Group | Frozen inputs | Original SDK | Matched SDK before fixes | After fixes |
| --- | --- | --- | --- | --- |
| Original | [Method](METHOD.md) · [Cases](suite.json) · [Freeze](freeze.sha256) | [Baseline](baseline.json) | [Precheck](precheck.json) | [Recheck](recheck.json) |
| Pairs | [Method](pairs/METHOD.md) · [Cases](pairs/suite.json) · [Freeze](pairs/freeze.sha256) | [Baseline](pairs/baseline.json) | [Precheck](pairs/precheck.json) | [Recheck](pairs/recheck.json) |
| Signs | [Method](signs/METHOD.md) · [Cases](signs/suite.json) · [Freeze](signs/freeze.sha256) | [Baseline](signs/baseline.json) | [Precheck](signs/precheck.json) | [Recheck](signs/recheck.json) |

The three original runs used the same five recorded SDK file hashes as `7caadc009a5800b7fecbdf91cdc7418789629050`. The working tree had advanced to `7b8bf295` for the first group and `661c88c9` for the follow-ups, with unrelated edits present. The precheck matches `b06b5dbffa9fdacc5a18411dcdaef2370ffc0f9e` and the recheck matches `a8b094414eed08174429483d3b395d450b3cbbc0`. Only the API and project file hashes differ between baseline and precheck. Every recorded row is identical. Of the five files, only `src/control-direction.mjs` differs between precheck and recheck.

| Resolver | SHA-256 |
| --- | --- |
| Before | `cb2a330bd3a7473850deaa30ccdbf6e624d892311fb79b1a034f8ab702267f73` |
| After | `26d16e0b73390d21f2c0f98452a0120d32610089e7ea1ef3cb8d9ed9cf4f5f18` |

From the repository root, check the [archive](archive.sha256) and the three freezes with Node.js 22 or later.

```sh
D=docs/benchmarks/authoring/directions/market
node "$D/check.mjs"
```

We reproduced all nine reports byte for byte on Linux x64 with Node.js 24.22.3. Set `BEFORE`, `MATCHED` and `FIXED` to the directories of trusted SDK checkouts with dependencies installed at the baseline, precheck and recheck revisions above.

```sh
node "$D/check.mjs" baseline "$BEFORE"
node "$D/check.mjs" precheck "$MATCHED"
node "$D/check.mjs" recheck "$FIXED"
```

The methods describe the original folders. This archive shares one [project](project/main.rg) and scorer. [The checker](check.mjs) verifies their bytes, recreates each group in a temporary directory and compares the scorer’s entire output with the selected report. It leaves the stored files untouched. Keep UTF-8 and LF line endings. The hashes detect changes but provide no signature.
