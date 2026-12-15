# Portable turntables after the original study

This is an interpolation diagnostic using only the first block of the corrected [portable study](../authoring/portable/PROTOCOL.md). It does not revise that study or assign a new winner. The original Blender result, the public 24 Hz control and all original pass criteria remain intact.

## Inputs and controls

Use all three designs and both color variants, from the published Riffglass, Three.js and Blender outputs. Check original GLB hashes, structured inputs, protocol hashes, source reconstruction, inspector and adapter digests. The current compiler may differ. Compare its generated .rg and both default GLBs to the stored per-case hashes. Stop on unexpected drift. Use the same aspect ratio, 48 display frames at 24 Hz, 2-second duration and analytic positive full turn.

For each of six paired cases use the pristine Three.js (five rotation keys) and Blender (49 keys) GLBs, four rebuilt Riffglass GLBs at 1, 2, 4 and 8 subdivisions, and four derivatives made by sampling the frozen Three.js quaternion track at those same intervals. The Riffglass 1× and Three.js 1× bytes must match the original Riffglass and the public 24 Hz control, respectively. Reuse these copies. Require unchanged rest geometry, topology, materials, and all binary bytes preceding the animation data within each family. Report complete GLB and key payload bytes separately. Source and exporter differences preclude attributing total file size to interpolation alone.

## Readback

Run the original validator and Three.js inspector on the motion files without changing them. Sample every face-referenced vertex at 24 Hz in both Three.js r187 and Blender 4.3.2. Preserve the original 0.1 mm trajectory check for the 48 frame starts. Compare the same vertex paths against a positive 7.5° rotation per frame about Y in glTF and Z in Blender, using the reader's own imported world-space rest points. Use the original Blender float32 rotation formula for the frame-start check, and double precision for the extra diagnostics in both readers.

At a separate 1/16-frame grid, keep 48 displayed samples, 705 intermediate samples before frame 47, and 16 tail samples ending at 2 seconds separate. Both endpoint policies are valid. Riffglass holds the last displayed pose and the others continue to 360°. Compare the tail to the corresponding policy. Report sampled maxima and their times, including failures, without assigning new pass thresholds for the fractional probes. Do not pool color edits as independent motions. No movie, pixel, launch-speed, creator-performance or model-inference trials here.
