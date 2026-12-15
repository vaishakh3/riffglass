# Can an orbit show a detail without hiding its surroundings?

Freeze this protocol, runner and synthetic tests before measuring. Use one clean
candidate with both exact-key orbit fitting and part-aware SDK framing. Compare
the ordinary whole-mesh fit and the new detail fit **in the same build**. This
isolates the source edit. It does not measure a historical build or Three.js.

| Static model | Key | Picture | Four bearings |
| --- | --- | --- | --- |
| Waymark from `docs/examples/waymark` | `crown` | 320 × 180 | 75°, 85°, 95°, 105° |
| `composeModel` of `docs/examples/radio.json` | `dial` | 180 × 320 | −15°, −5°, 5°, 15° |
| Two unequal studs behind a shield | `pair/stud` | 240 × 240 | −15°, −5°, 5°, 15° |

The real cases use an off-centre winding key and a dial with a separate pointer.
The control tests two disconnected pieces with one exact key and a known blocker
in the same mesh. Inputs come from `653355aeb4097e758fc5f9fcf857308c6afb1794`
or the literal fixture in the runner. Keep all default controls. No takes,
retuning, alternate angles, retries on a miss or substitutions.

For each model add two one-second orbits at 4 fps, 40° sweep, 6° elevation,
picture aspect and 12% padding per edge. Measure all frame starts at 0, 250,
500 and 750 ms. The detail expression adds only `, part = "…"`. Record both
calls and the extra UTF-8 bytes. The byte count says nothing about authoring time.

## Conditions fixed before the run

- Keep the original editable GLB byte-identical. Every sample must keep the
  entire exported mesh with its keys and materials, one stationary `product`
  at identity, unchanged lighting and the requested camera direction.
- Inspect the same exact part in **both** arms with `film.framing`. Require
  all 24 samples present and no missing part. Check the 12% border and
  0.05–50,000 m depth range against every selected face vertex before clipping
  or occlusion, with 1e−12 tolerance. The SDK must report no outside edges
  and match those bounds to 1e−6. Require zero rays within 5 cm forward depth
  and at least 5 cm from the eye to every piece's axis-aligned bounding box.
  This conservative box test can reject a camera in empty space.
- Report the projected rectangle area as a fraction of the picture separately
  from visible grid coverage. Use 65 × 37 rays, transposed for portrait.
  For **each** real asset, detail median area must reach at least twice whole
  median area and median visible ray count must rise strictly. Use the mean of
  the middle two of four values. Every real detail frame needs at least four
  potential hits and one visible hit. Retain sparse and zero whole-shot counts.
- For **both** shield shots every frame needs ≥4 potential hits, zero visible
  hits and all potential hits attributed to `product` / `shield` with a
  `blocked` flag. Each condition is required. Do not pool assets.

## Reproduce

From a clean committed checkout with dependencies installed, use a fresh path.

```sh
node --test test/detail-orbit-benchmark.test.mjs
node benchmarks/detail-orbit/run.mjs /tmp/detail-orbit.json
```

Archive the first JSON even on failure. A failed case or exception counts as
a miss and gives a nonzero exit. Keep any corrected run separate. These are
sampled geometric checks. They cannot establish continuous collision safety,
perceived quality, final shaded visibility, speed or a general success rate.
