# LAM WebRender compatibility check

**The original skin imports with `compactSkin = true`.** Named morph
deltas, bind weights and numerical timing pass independent checks.
This check reads the upstream [ARKit example and expression data][examples]
separately. It never drives, renders, exports or redistributes a subject. No
model weights, external viewer or inference service are involved. There is
no visual comparison, speech synchronization score or browser performance result.

## Reproduce

Run from the Riffglass root with Python 3.10+, NumPy and Node 22+. Use a local
copy of [the pinned asset directory][assets] that you have permission to inspect.
The check verifies exact lengths and SHA-256 digests before parsing. It reads
four named ZIP members into memory and writes only a JSON summary to stdout.

```sh
python3 -B benchmarks/presenter/check_web_render.py --assets /path/to/LAM_WebRender/asset
```

Alternatively use `--fetch` in place of `--assets /path/to/LAM_WebRender/asset`
to read just the two pinned files from GitHub into memory. This optional study
is separate from the default build, tests and presenter. Do not supply
different assets. The parser assumes this exact layout.

## Measured on Riffglass [c4d3b523][base]

Python 3.12.14, NumPy 2.3.5 and Node 24.22.3 on Linux. The output includes hashes
of the fixtures, importer, morph evaluator and resampler. The palette and
named selection checks below use the newer importer.

| Input | Observation | Implication |
| --- | --- | --- |
| `arkit/p2-1.zip` | 4,093,443 bytes. Four payloads total 7,404,409 bytes before compression. | This bundle differs from [the FLAME export][flame] that also needs parameters, a bone tree and weights. |
| `skin.glb` | 20,018 positions, 39,904 triangles, 262 joints. Only positions, joint indices and weights in the base attributes. | Default import reports `RG443` at the [256-joint limit][rig]. The GLB alone cannot recover the splat appearance. |
| Sparse position morphs | 51 distinct finite nonzero arrays. 188,603 affected rows, 720–7,287 per target, 14,085 unique vertices affected. Dense float32 storage would take 12,251,016 bytes before any GPU or triangle expansion. | Numerical differences establish neither anatomical quality nor useful expression intensity. |
| `animation.glb` | 12 clips, each addressing 170 joint names shared with the skin. | Separate skeletal clips are absent from the skin import. No retargeting tested. |
| `offset.ply` and `vertex_order.json` | 20,018 finite rows of 17 floats each and a permutation of 0…20,017. | Matching cardinality does not establish mapping direction, pose fidelity or relighting support. |
| `test_expression_1s.json` | Despite the name, 973 rows of 52 coefficients at exactly `i/30` seconds, from 0 to 32.4. 51 match by name, zero at the same index. The mesh lacks `tongueOut`. | Match by name. Keep the source. No declared fps, source model or audio digest, so this is unsuitable for a [verified performance](EXPRESSIONS.md). |

Only six joints have positive weights. Keeping those and their joint ancestors
reduces the palette to ten. A diagnostic copy in memory remaps indices and
inverse binds while retaining the node tree, verifying every nonzero-weight
slot still references its original node. The importer then returns all 39,904
triangles across ten parts. The [default import][limit] takes the first
eight targets, all for the mouth. It omits `jawOpen`, `mouthClose` and both
blinks. The check emits no converted asset.

## Palette and named selection on Riffglass [d17d61d2](https://github.com/vaishakh3/riffglass/commit/d17d61d2e5d3e725439be1cad81b16dc993eb201)

With `compactSkin = true` the importer accepts the original GLB and keeps
six weighted slots and four ancestors. We compared this path with the
independent in-memory rewrite above. A single digest covers the positions,
triangle boundaries, 170,435 normalized influences at 119,712 corners, joint
indices, rest transforms, fixed parent transforms and inverse binds. Both
paths returned `190036a36a8c238a6bd1c7a6572c91cb441632d04d9525f4f532065a698df9e4`.
See `archive.compactImport`. External animation clips stay separate. Do
not discard their original skeleton or presume that all clips retarget.

Using the original bytes, [explicit selection][select] kept the
following controls together, in request order. Source slots start at zero.

| Control | Source slot | Control | Source slot |
| --- | ---: | --- | ---: |
| `jawOpen` | 26 | `eyeBlinkLeft` | 31 |
| `eyeBlinkRight` | 32 | `mouthSmileRight` | 3 |
| `mouthSmileLeft` | 2 | `mouthClose` | 28 |
| `mouthPucker` | 17 | `browInnerUp` | 43 |

Across seven separate imports of up to eight shapes, all 51 labels, original
slots and lowercase aliases matched. NumPy expanded each sparse accessor in
triangle order before import. The importer returned the same deltas across
all 119,712 corners per shape, including zero offsets. The check compares
SHA-256 digests of little-endian float64 components with signed zero normalized.

For the first batch, [the native mixer][mix] accumulates displacements from
zero. A rest vector and two synthetic mixtures with unequal left and right
weights matched independent NumPy sums exactly, including out-of-order repeats.
The importer returned `RG443` for the missing `tongueOut`, colliding aliases
and a repeated source label in a diagnostic copy. See `archive.namedImport`.

This checks bind-space arithmetic only. Skinning parity, eye closure and
splat motion remain untested. The source performance stays separate.

## A separate raster test

The [NumPy projection](splats/README.md) carries synthetic ellipsoids on a
moving triangle. The [WebGL2 pass](splats/WEB.md) tests mesh occlusion and
alpha blending against those samples. On Chromium's software WebGL backend,
shuffled seeks repeated exactly. The maximum absolute channel difference
was 4.49 × 10⁻⁷ in a 32-bit float target. This experiment does not decode
the archive, reproduce its deformation model or measure an avatar frame rate.

## Timing

The track's eight gaze channels are zero throughout. Fourteen moving left/right
pairs are identical throughout, including both blinks and both smiles. Only
`browDown` and `browOuterUp` differ between sides. This example cannot evaluate
gaze, independent blinking or asymmetric smiles.

[ExpressionTrack](expression_track.py) samples the 778 display starts at 24 Hz
within the observed range. For each frame `i`, the independent reference uses
`divmod(5*i, 4)` to find the source index and quarter-frame remainder. Across
40,456 coefficients, the maximum absolute error was 2.92 × 10⁻¹⁴. Reverse and
shuffled seeks matched sequential evaluation exactly. Both endpoints held.

583 of the 778 samples fall between source keys. Compared with an ideal
previous-key hold, linear interpolation differed by up to 0.499 in left
blink, 0.101 in jaw opening and 0.095 in pucker. Pinning the left blink
maximum at source index 739 to display frame 591 moved its sample 8.33 ms
earlier and restored 0.0973 of weight, leaving all other values unchanged.
This tests a numerical event, with no anatomical claim about lid contact.

The [demo callback][callback] loops on elapsed time, floors to 30 Hz and
ignores the separate head pose array. The [pinned renderer][renderer]
also advances a mixer from its own clock and can apply calibration in place
(`build/gaussian-splat-renderer-for-lam.module.js`, lines 152419–152458).
The hold calculation above models ideal sampling only. To test a cleared
fictional asset, seek the mixer, camera and expressions explicitly, supply
fresh coefficient objects, then compare actual pictures after shuffled seeks.

## Scope and rights

The [host source][license] is MIT and the package metadata lists MIT. This
does not establish independent permission for a demo likeness, advertising
or third-party assets. The separate LAM reconstruction [source][code] is
Apache-2.0 and its [weights][weights] are CC BY-NC 4.0. Check the relevant
FLAME, dataset and output terms separately. The package bundles Three.js
r173. This is an interoperability study, with no evidence of a speed or
quality advantage over Three.js.

[examples]: https://github.com/aigc3d/LAM_WebRender/tree/12174e944957fc6445f235c5e0ff7e3e16ba209a#-example-files
[assets]: https://github.com/aigc3d/LAM_WebRender/tree/12174e944957fc6445f235c5e0ff7e3e16ba209a/asset
[base]: https://github.com/vaishakh3/riffglass/tree/c4d3b523ce8fdf2ca515c33e64c9f2d61f2c195f
[rig]: https://github.com/vaishakh3/riffglass/blob/c4d3b523ce8fdf2ca515c33e64c9f2d61f2c195f/src/gltf-import.mjs#L395-L402
[limit]: https://github.com/vaishakh3/riffglass/blob/c4d3b523ce8fdf2ca515c33e64c9f2d61f2c195f/src/gltf-import.mjs#L781
[named]: https://github.com/vaishakh3/riffglass/tree/62b4da032dd33b932011f6efafda1a86f10a6ea7
[select]: https://github.com/vaishakh3/riffglass/blob/62b4da032dd33b932011f6efafda1a86f10a6ea7/src/gltf-import.mjs#L569-L591
[mix]: https://github.com/vaishakh3/riffglass/blob/62b4da032dd33b932011f6efafda1a86f10a6ea7/src/shape-motion.mjs#L178-L228
[flame]: https://github.com/aigc3d/LAM/blob/339573649dd93df4cba8093a964e85a80d1b61f3/app_lam.py#L187-L200
[callback]: https://github.com/aigc3d/LAM_WebRender/blob/12174e944957fc6445f235c5e0ff7e3e16ba209a/src/gaussianAvatar.ts#L26-L66
[renderer]: https://registry.npmjs.org/gaussian-splat-renderer-for-lam/0.0.9-alpha.1
[license]: https://github.com/aigc3d/LAM_WebRender/blob/12174e944957fc6445f235c5e0ff7e3e16ba209a/LICENSE
[code]: https://github.com/aigc3d/LAM/blob/339573649dd93df4cba8093a964e85a80d1b61f3/LICENSE
[weights]: https://github.com/aigc3d/LAM/blob/339573649dd93df4cba8093a964e85a80d1b61f3/LICENSE_WEIGHT
