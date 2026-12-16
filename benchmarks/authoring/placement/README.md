# How much can a named move change?

[Results and reproduction](../../../docs/release/agent-proof/placements/) · [Frozen key and protocol](https://github.com/vaishakh3/riffglass/tree/91618c299cf4f9b574ead989d4374b6180cb2212/benchmarks/authoring/placement)

Predict one edit on each of [16 requests](cases.json) covering nine public projects. These are hand-picked regression cases. A second reader wrote the key from source and the proposed rules, before running these requests. The reader saw the implementation. This measures the host and its checked outputs on known assets. It measures neither model accuracy nor performance on unseen users’ requests.

The source paths refer to unchanged fixtures from [f825fb0](https://github.com/vaishakh3/riffglass/tree/f825fb06ba8075a732c4f67c8abef731374bc9db/docs/release/agent-proof). Start each case separately in the asset template. The host adds the freshly read revision, with no access to the answer key. Keep both the original source and the returned move. The existing `partSheet` can offer literal dimensions and colors but cannot express a change of support or face. Generic source replacement is available and does not require a geometry audit.

## Acceptance

- Eight moves should succeed. Cover all six faces and two branches with followers. For a pass, require the exact moving keys, the signed translation of each within 1 nm per axis, the predicted number of token substitutions and no other source edits. Require a verified support touch on the correct side, no unverified draft contacts or new secondary contacts, and no resizing or unrelated movements.
- Check saved and draft Mesh pictures from the front, quarter, right and back at 192 × 192. Focus visibility on the moved child. Match the saved project, a fresh project after applying the reviewed request, and the respective SDK sheets byte for byte. Record changed pixel counts per view. Require at least one changed view and one changed film frame among the first, quarter, middle and last frames at 256 × 144. Retain the same film duration, frame count and rate. Check both Model and Film in the affected exports.
- Read each editable GLB before and after in Three.js. Measure signed world positions of matching triangle corners with 1 µm tolerance per axis. Require unchanged part identities, topology, normals and finishes, and no Khronos validator errors. Report warnings separately. No saved edit may be applied twice using its original revisions.
- Eight moves should fail. Five are outside the supported source or preservation rules. Three should fail geometric review. Require the listed reason at the indicated step and any listed risk. Refusals must provide no source edits or save request. A missing picture, exception or unsupported result on a positive case counts as a miss.
- Every preview must leave all files intact. Record every discrepancy, including a mistaken prediction, without changing the key. A successful placement validates the selected mesh only. Measure the corresponding film separately.

Report the serialized size of a placement sheet and the child, support and side request, separate from host revisions, replies and media. Compare with the same model’s UTF-8 source and a minimal literal replacement for the changed placement call. Report any cases where the move costs more. Keep model cost, measured host time and artifact sizes separate.
