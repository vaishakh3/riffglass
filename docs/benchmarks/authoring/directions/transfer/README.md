# Changing a campaign and a workshop

After [Breeze](../), the editor needs to understand more ways to ask for the same adjustment. The release bar is to improve the number of usable revisions without increasing the number of wrong edits. A refusal is always safer than an incorrect proposal.

## Fixed before opening the requests

A new author with a separate conversation received [only this brief](instructions.txt). On 15 December 2026 they reported 64 requests and this SHA-256.

```text
425ce75a27438d8fa22571cb1c89d343e33bb0fbd256c681516f02000840fa72
```

The sample has 48 edits (three per control) and 16 refusals. Campaign has 27 edits and nine refusals. Workshop has 21 and seven. Both author and engineer are coding agents from the same model family. These are synthetic examples. The author knows the vocabulary and conditions. Nobody has measured ordinary users here.

- Freeze both inputs, resolver implementations and evaluator before opening the requests. Use the shipping parser at [14d90d3](https://github.com/vaishakh3/riffglass/tree/14d90d316674d7b97ac761bb46b0b1506e829623) as the baseline. Apply both resolvers to each exact same fresh scene, loaded once per arm with no writes, history, calls to a model or retries.
- [Les Heures](../../../../solstice-campaign.md) gets the aliases, presets and hex formats listed in the brief. [Workshop](../../../../workshop.md) uses its authored labels and original values. No control subset selection or example hints. Give the resolver only the request, project and target. Label the two project scores separately. A difference between projects cannot establish the effect of metadata.
- Use the original literal rule (case-insensitive hex, exact plain strings and booleans, absolute numeric tolerance 10⁻⁹). Independently recompile every proposed replacement at the original value span. Verify exact module, control type, identity, source hash, before text and offset. Require exactly one changed value, the correct value after compilation and a correct report of all reachable exports, including branches and settings. A refusal only earns a point where the key is null. Any exception or missing entry fails.
- Report strict edits out of 48, correct refusals out of 16, total correct out of 64, wrong changes, extra changed controls and paired gains and losses. Publish every attempt and any questionable labels with the original score intact. Validate both directions with synthetic tests first. Project loading, resolving, checking a candidate and rendering are different costs. Record timing for resolving under shared load only.
- Aim for at least 12 more correct edits, no wrong or unsolicited proposals and no changed unrelated controls. Keep the first results even if this misses. Any later pass against these requests is a regression check. The [initial 60 Breeze requests](../requests.json) are now development data.
