# Why two returned clips drift

This is a post-study diagnostic. The registered run remains 14/16, failed. It uses only one reported corner in each failed reading. It never re-scores the geometry or changes the evidence.

Run `python3 -B diagnose.py /path/to/study`. The argument is the directory containing `report.json`, `Hero` and `Chime`. The script requires the sealed report SHA-256 `23590dd48b8588842aed5f57dc144f98400f8524aff659688087623efdd84b87` and the four GLB digests in that report. It prints JSON to stdout. Exit 0 means both one-corner tests confirm the diagnosis. Exit 1 means disagreement and exit 2 means invalid evidence. The code uses the Python standard library. It does not load Riffglass, Blender or Three.js.

## Observations

The direct Blender evaluation used fractional frames. The default Blender 4.3.2 return instead sampled animations once per frame at 25 Hz. That puts the registered failures halfway between retained keys. Independently decoding the native and returned GLBs gives these Euclidean position differences in mm. All indices are zero-based.

| Clip and selected corner | Earlier 25 Hz key | Missing time | Later 25 Hz key | Clip start | Clip end | All-corner endpoint maximum in registered study |
| --- | --- | --- | --- | --- | --- | --- |
| Hero cruise, triangle 3796 corner 2 | 2080 ms · 0.000392 | 2100 ms · 8.268060 | 2120 ms · 0.001593 | 0.000270 | 0.000270 | 0.007012 |
| Chime ring, triangle 48 corner 1 | 480 ms · 0.000346 | 500 ms · 9.828288 | 520 ms · 0.000346 | 0.000016 | 0.000016 | 0.000016 |

The study compared the pre-export source with the returned file as read by Riffglass. Its maxima are 8.268065 and 9.824581 mm. The independent check starts from the native GLB, so the small differences above include native export and numerical precision. For Chime the native coordinate is 0.003771 mm from the reported source position.

To isolate the sampling effect, keep the native joint hierarchy, bind matrices, weights and geometry. At the missing time, take the midpoint of **local** rotations sampled 20 ms either side using shortest-arc SLERP. Do the same with linear interpolation for the shape weight after evaluating its native cubic tangents. Apply the morph first, then skin. The predicted point lies 0.000978 mm from the Hero return and 0.000352 mm from the Chime return. The diagnostic tolerance for these residuals is 0.01 mm. The original study limit remains 1 mm.

Hero's corner has weight 1 on starboard-tip. Small local rotation differences accumulate along the chain. On Chime the rotation-only change moves that point 10.009681 mm and the weight-only change moves it 0.742049 mm. These distances do not add because the displacements have different directions. The predicted midpoint weight is 0.796262412, close to the actual 0.796262324 and outside the registered 0.8 ± 0.001 target.

Run `python3 -B one_joint.py` for a file-free example. Roll a unit-radius point from 0° at 0 ms to 3° at 100 ms and back to 0° at 200 ms. Linear interpolation gives 2.4° at both 80 and 120 ms. Replacing the peak with that midpoint costs 10.471928 mm. All sampled frame starts still agree exactly.

## Prospective follow-up

Keep the registered report and every failure as published. Freeze any new test separately. Reuse the identical native GLBs for Hero and Chime. Compare only fresh Blender returns, keeping both Hero clips in the file. Use Hero glide as an aligned control. Measure timing, joint hierarchy, shape weights and world-space corners as in the study. A single-corner check alone cannot establish a pass.

| Route | Settings under test | Expected timing coverage |
| --- | --- | --- |
| Preserve action keys | 25 fps, `export_animation_mode="ACTIONS"`, `export_force_sampling=False`, `export_optimize_animation_size=False` | Compatible F-curves retain fractional key frames. Verify this on each channel. |
| Bake at 50 | 50 fps, base 1, defaults including `export_frame_step=1` | Covers all 25 Hero and 3 Chime authored times, 25/49 and 3/19 distinct stored times. |
| Bake at 100 | 100 fps, base 1, same defaults | Covers all authored times, 49/49 Hero and 3/19 Chime stored times. |

Set the frame rate **before import** and keep it through export. A change after import retimes keys already placed in Blender frames. Keep frame zero, all clips, Custom Properties and all other settings fixed. Never snap, fit, shift, or substitute results. Preserve raw timestamps, values and interpolation modes in output metadata. Compare the union of original and returned times within 0.01 ms. Count missing authored keys, missing stored keys and additional samples separately by channel.

The native Hero rotation tracks add some 50 ms subdivisions between 100 ms authored keys. Chime stores a 35° hinge turn in nine equal subintervals per 500 ms, each about 55.556 ms. Neither 50 nor 100 Hz preserves those exact intermediate timestamps. If the objective is preserving both sets of stored times by integer-frame baking, 180 Hz is the lowest common rate for these two clips, up to float32 rounding. A bake still replaces interpolation and can add keys.

For the least expensive single follow-up, choose **50 Hz** to test the missed authored peak hypothesis. For exact key retention, first use the action-key route and inspect every sampler. For either, keep original study clocks and limits. Add a separately reported check at intervening times because the 20 ms study grid aligns with every 50 Hz sample. A common 5 ms secondary grid tests half-steps of both 50 and 100 Hz. Retain the original 1 ms-before-end readings, the endpoint and the Chime 500 ms weight check.

Blender 4.3.2's stock add-on defines `export_force_sampling=True`, `export_frame_step=1` and action mode in `io_scene_gltf2/__init__.py`. The importer places keys using the current frame rate in `blender/imp/animation_node.py` and `animation_weight.py`. The unsampled path in `blender/exp/animation/action.py` can still fall back to baking under `fcurves/channels.py`. The importer maps cubic interpolation to automatic Bézier handles in `blender/imp/animation_utils.py`. Preserving key coordinates alone does not prove the exact original derivatives survived. For an unedited asset requiring byte-exact preservation, retain the original GLB alongside the Blender scene.
