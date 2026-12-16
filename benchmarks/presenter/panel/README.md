# Can viewers distinguish a rendered presenter from a filmed one?

This is an offline protocol and a rehearsal kit for the [realism criteria](../REALISM.md). No independent evaluation has taken place. The included rehearsal draws colour swatches and a quiet test tone. It cannot establish realism.

## Rehearse locally

Use Python 3.11 or later, FFmpeg and FFprobe with libx264 and AAC. No server, Python dependencies or network connection are required. Run from this directory. Put all output in a **new private directory outside any checkout or synced folder**.

```sh
python3 -B -m unittest -v test_panel.py
work="$(mktemp -d)"
python3 -B rehearsal.py "$work/input"
python3 -B panel.py freeze "$work/input/pilot.json" "$work/private"
python3 -B panel.py issue "$work/private" 1 "$work/view.html"
```

For a technical rehearsal, open `view.html` directly in a current browser on a disconnected workstation. Its media is embedded. This one-identity pilot has six scheduled packets, two per stage. The first two slots use stills, then two use silent clips and two use speech. Each packet also contains diagnostic pairs. Use numbered slots from 1 through the count printed by `freeze`. Each issue command writes a new file. Do not give anyone more than one slot.

To rehearse sealing, put only the saved response JSON files in a dedicated directory, for example `$work/answers`. A completely empty directory is valid for testing missingness. Save the registration hash from `freeze`. Save the returns hash from `seal`.

```sh
mkdir -p "$work/answers"
python3 -B panel.py seal "$work/answers" "$work/receipt.json"
python3 -B panel.py score "$work/private" "$work/answers" "$work/receipt.json" \
  REGISTRATION_SHA256 RETURNS_SHA256 > "$work/private/report.json"
```

Replace both uppercase values with the independently recorded hashes. The score command verifies the frozen allocation, software, submitted files and session identifiers. Duplicated, foreign, reordered and malformed returns stop scoring. It retains every scheduled slot in the denominator, including missing packets. Pilot reports always say `pilot_inconclusive`.

## Before any human evaluation

Obtain appropriate ethics and consent review, recording permissions and permission to show each voice, performance and likeness to the specified audience. Recruit adults independently of the builders. Keep identity and consent records with an authorized custodian outside this tool. Do not collect names, demographics, contact information, device logs or free text through the rating interface. A random code is pseudonymous. Protect it accordingly.

Freeze a separate written protocol. Record recruitment and sampling frames, eligibility, exclusions independent of answers, distinct performer counts, permitted uses, retention and destruction dates, display conditions, expected missingness, planned strata, stimulus matching, inference, power and a fixed stopping date. Record treatment of recognition, equipment failure and withdrawals. Complete screening before assignment. No replacement slots, interim looks, selective exclusion or continued collection after seeing results. If an assigned session cannot continue, its missing answers stay unresolved. Do not tune scenes using held-out stimuli or responses.

Use separate roles to maintain double blinding.

1. **Media custodian.** Prepare matched footage and the written protocol. Freeze the study, independently timestamp its registration digest before issuing anything, and keep the ledger, source material and seed sealed. Prepare the packets out of sight of the facilitator. No recruiting, facilitating or scoring by this custodian.
2. **Facilitator and viewers.** Neither receives the ledger, seed, paths, file labels or source assignments. Assign the next numbered packet to each eligible new viewer without inspecting it. Use an isolated offline workstation. Do not discuss a preferred answer. Prevent repeat sessions, discussion across viewers, recording and copying. Store responses separately from any administrative roster.
3. **Blind data manager.** At the registered stop, resolve administrative duplicates against an independent issue log before sealing. Do not inspect source assignments or select among judgments. Preserve deviations, sign the receipt and independently timestamp its digest. Withhold all missing or withdrawn submissions from the answer directory. Report the count without retaining identifiers.
4. **Analyst.** Open the sealed ledger only after the returns are committed. Verify both digests against the external records and run the frozen scoring software. Publish the predeclared aggregates, failed rounds, diagnostics and deviations together. Share no footage, packets, private hashes, slot-level events or raw responses publicly. A failed test requires a fresh holdout, registration and recruitment.

Hash commitments detect changing bytes against a trusted external record. They cannot authenticate consent, prove collection time, prevent an operator from reading the key, or prevent a participant from editing local files. Enforce separation and access control independently. Use encrypted local storage and a clean offline browser profile with sync and extensions disabled. A packet contains recoverable media even after withdrawal. Clear browser data and downloads between sessions. Delete the packet after the session under the approved retention plan.

## Match the stimuli

Use held-out identities and lines. Independently sample distinct fictional performers and distinct consenting filmed adults **within each confirmatory cell**. Multiple takes of one actor, reused faces, duplicated source families, adjacent frames and multiple viewers of one clip cannot supply new independent identities. Repeated source and output hashes are checked, but anonymity and identity independence need a separate material audit.

Match the shot, camera, background, crop, expression, lighting, motion, duration, encoding history and action. A condition code represents a prespecified combination of shot class, lighting, action and any stimulus subgroup. Make each condition requiring its own decision a separate stratum. Keep overlapping subgroup analyses exploratory. Run a fixed, front-facing close-up, a silent expression, then speech. Use the filmed control’s permitted audio for both speech clips, including the programmed lip animation. Record a neutral baseline and a recognizable earlier render as separate diagnostic pairs with fresh controls. Test a stock voice only as an additional diagnostic under matched audio conditions. Never include it in the main speech estimate.

The rehearsal writes a complete example manifest. A real spec uses the following fields.

| Field | Meaning |
| --- | --- |
| `mode` | `pilot` for rehearsal or `registered` for the full protocol |
| `protocol_sha256` | Lowercase SHA-256 of the independently approved protocol, required for registration |
| `width`, `frames` | Registered studies use 1080 × 1920 and 120 frames at 24 fps. Pilots can use smaller 9:16 sizes and shorter clips. |
| `viewers` | Two to eight distinct people per pair. One concealed lane contributes to the accuracy interval. All lanes rate defects. |
| `reserve` | Nonnegative integer upper budget of unresolved primary votes in **each** cell |
| `strata` | Array of objects with `renderer` equal to `native` or `offline`, a neutral `shot` code and `pairs` |
| `pairs` | One entry per independent matched identity block. Each has `still`, `silent` and `speech` arrays in that order of presentation. |
| `diagnostics` | Array of objects with `kind`, `round` and `files`. Registration requires `earlier` and `neutral`. An optional `stock` entry uses the speech round. |

Each input array has the rendered file first and the filmed control second. Speech adds one shared 48 kHz stereo PCM16 WAV. Use relative local filenames under the manifest directory. Use JPEG or PNG stills and upright, square-pixel MP4 or MOV clips at 24 fps beginning at time zero. The packer strips original audio and metadata, normalizes each member with the same encoder settings, and verifies equal coded audio in speech pairs. Audit the final material for embedded labels, timing, visible watermarks and encoding cues. Remuxing or re-encoding cannot undo cues already visible in the pictures.

Use the same `shot` code across render paths to require identical filmed controls, order and WAVs. The paired comparisons use different viewers across paths. Report each path separately. Preserve the ledger, normalized media, external protocol, tool files, Python and encoder versions, registration, signed returns receipt and private aggregate report under the approved retention rules. The frozen media and seed reproduce the allocation without decoding the original sources again.

## Run a session

Fix display size, viewing distance, brightness, audio level, browser version and replay rules before testing. The layout fits each member in the same portrait viewport. A full-resolution source is scaled on screen. Include a separate 1:1 technical inspection for fine defects. Do not infer acuity at native pixel size from this task.

The left and right selectors are A and B. The hidden assignment and first display are independent random bits. The first inspection shows only the assigned member. Complete it before viewing the other. No media autoplays. After both members have been viewed, replay and frame stepping are available. Use Tab, Enter, Space and the native range input’s arrow keys. Skip is available without watching. The viewer can leave before saving.

A viewer may identify A or B, report an indistinguishable pair with or without an optional directional guess, or skip it. Identification locks before ratings. Review each member separately, with no source feedback. Rate visible details, motion and speech where applicable. For a serious issue, pause at the clearest frame and mark it. Frame numbers start at zero. Mark one clearest moment per area, not every repeated frame. A still uses frame zero. Ratings can be omitted without changing identification. Save the anonymous file only after the session ends. A local download is the only export.

## Decisions and uncertainty

The primary estimand is directional correctness for a randomly sampled viewer and matched identity in each renderer × condition × round cell. Do not interpret lack of statistical significance as equivalence. The following rules are fixed in the scoring code.

* **Independent units.** A secret 256-bit seed drives domain-separated HMAC-SHA256 order, side and first-display draws. Use different viewers for still, silent and speech cohorts in that order. Within a cohort, randomize slot order across all strata, identities and lanes. Every identity occurs once per lane per round. Each viewer judges one main pair before any diagnostics. This prevents reactions to an earlier identity from carrying over to another main judgment. One hidden lane is designated before seeing any answers. Its within-cell observations use distinct viewers and distinct identity blocks exactly once. Other lanes are replication for defect checks. Never substitute a secondary vote for a missing primary one.
* **Dependence.** Within-cell exact binomial inference assumes independent, identically sampled viewer–identity matches from the registered population. Different rounds reuse identities. Their viewers are distinct. Paths may share matched controls. Bonferroni coverage does not assume independence across cells. If the within-cell assumptions fail, withhold the population claim even if the numerical gates clear.
* **Incomplete answers.** Directional responses and voluntary directional guesses count as correct or wrong. Retain indistinguishable counts separately. An unguessed tie, abstention or missing slot is unresolved. Let `n` be the planned primary count, `c` known correct and `w` known wrong. Take the union of exact two-sided Clopper–Pearson intervals for all completions from `c` to `n − w` correct. With `J` cells, each tail is `0.05 / (2J)`. The lower endpoint uses `c` successes and the upper endpoint uses `n − w`. This bounds every possible completion without imputing a coin toss. The implementation inverts binomial sums by bisection and uses a small inward numerical guard at 45% and 55%.
* **Power.** Let `k` be the minimum known count required in each direction. For any loss of at most `u` votes, the complete data pass the interval gate whenever `k + u ≤ X ≤ n − k − u`. Sum this exact binomial probability at chance and bound joint power below by one minus the sum of failure probabilities across cells. Registration requires at least 80% for this discrimination gate. Realized power for the full study may be lower because quality gates can fail. The calculation assumes the unresolved reserve holds.
* **Defects.** At least 95% of blocks in each cell require two independent complete sets of ratings. A serious issue reported by two viewers on the same member and area within six frames triggers a gate. A repeated camera defect calls the control into question. A repeated rendered defect fails the presentation. A second, paired screen looks for excess serious issues on the rendered side among primary ratings. For each area use the exact one-sided binomial sign test on discordant, jointly rated pairs. Flag `p ≤ 0.05 / (10J)` as an adverse result. This is a separate conservative screening family. It can block support and supplies no positive equivalence evidence.
* **Checks and reporting.** At least 75% of all assigned viewers per stratum must identify the earlier render directly. Diagnostic repetitions of that clip do not become independent evidence. Report earlier, neutral and optional stock controls separately. No accuracy-dependent viewer exclusions are allowed. Ratings histograms use 0 for unrated, then 1 for no problem, 2 for minor and 3 for serious. Overall believability uses 1–5. The combined intervals are weighted averages of simultaneous endpoints, weighted by registered block counts. They cannot rescue a failed cell.
* **Gate.** Every simultaneous interval must lie strictly inside 45–55%. A wholly disjoint interval or a rendered defect flag fails the gate. An overlapping boundary, too many unresolved votes, an underpowered design, a problematic camera control, failed diagnostic or insufficient replication is inconclusive. A pilot cannot pass. A positive result supports only the registered cells under these sampling and viewing assumptions.

To plan three rounds in one condition, try `python3 -B panel.py plan 2000 --reserve 5`. A perfectly balanced vote first fits at 590 independent identities, with very little power. At 2,000 identities, five unresolved votes reserved per cell and two lanes, the discrimination power bound is about 81% and **12,000 distinct viewers** are needed. These are design calculations. No such sample has been collected. For multiple renderer/condition strata give one count per stratum, for example `python3 -B panel.py plan 2500 2500`. The tool deliberately exposes the cost of a narrow simultaneous equivalence claim.
