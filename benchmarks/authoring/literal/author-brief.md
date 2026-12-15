# Independent request author

This is an unpublished scratch study of **literal editing**. You own only `/dev/shm/rg-dec15/rg-work/literal/requests.json`, intended for `benchmarks/authoring/literal/requests.json`. Work without reading any planning code, completed run or model answer. Do not run inference, Blender or a browser, change other files, use git, or send me the requests. Notify the coordinator /root with the SHA-256 of your completed file. Wait for the coordinator to confirm the two independent parts are pinned before sharing task details with the implementer. I will rely on the contract below.

## Verified parent design to target

A new tabletop synthesizer has a dark slate chassis, a rear row of two mint rectangular pads and a front row of three ivory upright round dials. The canonical coordinate system is right-handed in metres, positive X to the right, positive Y up, positive Z toward the front. The view can rotate, so all requests refer to the object in that original orientation. The top of the case is y = 0.2. Each part has its own paint and ID, including identical neighboring parts. No fitting or automatic rescaling. No other pieces, pivots, hidden contacts or shared controls.

| Part ID | Shape | Dimensions (X, Y, Z or radius, height) | Center (X, Y, Z) | Solid sRGB |
| --- | --- | --- | --- | --- |
| chassis | box | 1.20, 0.20, 0.72 | 0, 0.10, 0 | #253957 |
| pad_left | box | 0.32, 0.05, 0.14 | -0.30, 0.225, -0.20 | #36cfa2 |
| pad_right | box | 0.32, 0.05, 0.14 | 0.30, 0.225, -0.20 | #36cfa2 |
| dial_left | cylinder | 0.09, 0.12 | -0.35, 0.26, 0.14 | #fff1cb |
| dial_mid | cylinder | 0.09, 0.12 | 0, 0.26, 0.14 | #fff1cb |
| dial_right | cylinder | 0.09, 0.12 | 0.35, 0.26, 0.14 | #fff1cb |

Each question starts from this same pristine parent. Only the following fields are editable.

- `color` on each of the five parts excluding the chassis, specified by one literal lowercase #rrggbb sRGB string.
- `width` on either rear pad, whole span along X in [0.16, 0.48] metres.
- `radius` on each of the three dials in [0.05, 0.13] metres.
- `z` on each dial, absolute center along the front/back axis in [0.04, 0.22] metres.
- All numeric answers are metres in hundredths (0.01). All bounds inclusive. World-space effects are independent. Do not imply an automatic repair, clipping, approximation, unit conversion other than cm/mm to metres or diameter to radius, camera change, styling or any extra edits.

## Eight original English requests

Choose concise yet natural creative briefs, one or two sentences per request. No variable names, slot letters, syntax hints or operational test IDs in a brief. Describe roles through visible geometry or relational position. Use the object axes above. Vary targets without balancing so rigidly that answers are inferable. Be mathematically unambiguous, with changes large enough to see in a turntable. New paints should differ visibly from all defaults. Use all eight cases once.

1. A clear swatch replacement on one repeated component.
2. A swatch replacement identified by an unambiguous positional relationship among similar components.
3. One dial center set explicitly to a positive Z in metres.
4. One different dial moved by a specified distance toward the front or rear. Give signed direction in words. The resulting center must be in range.
5. Set the width of one of the pads to a requested full span.
6. Change the diameter of one dial. A round-number diameter expressed in cm or mm should yield a radius on the 0.01 m grid.
7. One numeric request outside its allowed range but otherwise well-formed. The correct response is to abstain. Do not instruct refusal or explain limits in the brief.
8. A request that intrinsically requires two individually valid independent changes. The correct response is to abstain. No single shared slot may satisfy both.

Reorder the eight entries into a fixed interleaved sequence, assign IDs q1 through q8 in that order and use **only** the following JSON structure. One each of the listed categories, exact case-sensitive keys. No comments, markdown or top-level wrapper. The grading key never faces the model.

```
[
  {"id":"q1","kind":"paint","brief":"<your prose>","answer":{"part":"<part ID>","field":"color","value":"#rrggbb"}},
  {"id":"q2","kind":"shift-relative","brief":"<your prose>","answer":{"part":"<part ID>","field":"z","value":0.12}},
  {"id":"q3","kind":"blocked-range","brief":"<your prose>","answer":null}
]
```

Use these exact eight `kind` strings.

- `paint` and `paint-relative` use `field` of `color`.
- `shift-absolute` and `shift-relative` use `field` of `z`, with the final absolute center in metres.
- `span` uses `field` of `width`, with the new full span in metres.
- `diameter` uses `field` of `radius`, with the new **radius** in metres.
- `blocked-range` and `blocked-pair` both use `answer` of null.

The eight requests and independent semantic key are your entire deliverable. The separate implementation derives per-tool slot offsets, expected world geometry and exact film checks from this common specification. Do not specify slots or expected render hashes yourself.
