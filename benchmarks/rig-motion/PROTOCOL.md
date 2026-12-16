# Does a rig keep its motion through GLB?

Earlier checks compared export layouts, bone transforms or bind bounds.
Here each viewer's deformed geometry is compared directly with Riffglass
before export. Score motion only.

## Freeze before export

Use `69ada11f806077c595daa371aff328e7c5d594eb` for the engine, examples,
templates and lockfile. Pin the protocol, runner and synthetic tests by commit
and SHA-256 before measuring. Use Linux x64, Node 24.22.3, Three.js 0.187.0,
gltf-validator 2.0.0-dev.3.10 and stock Blender 4.3.2. Record the host,
settings, versions and SHA-256 of inputs, GLBs and reports. Separate runs
by version.

Build each default Mesh target once in an isolated project. Use the unmodified
`docs/examples/pelagic` for Hero and Grass. For Chime replace the asset
template's `main.rg` with `benchmarks/interchange-chime.rg`. Keep standard
model export, original materials and clip settings.

| Target and file under build | Motion | Period | Joints | Triangles | Times |
| --- | --- | --- | --- | --- | --- |
| Hero · models/hero.glb | cruise, travelling wing stroke | 2400 ms | 17 | 11,296 | 122 |
| Hero · same bytes | glide, reduced amplitude | 4800 ms | 17 | 11,296 | 242 |
| Grass · models/grass.glb | sway, combined pitch and roll | 4800 ms | 4 | 1,872 | 242 |
| Chime · chime.glb | ring, hinge roll and open morph | 1000 ms | 2 | 72 | 52 |

## Four readings per clip

The reference is the evaluated source Mesh at identity. Play only the named
clip in each reader. Keep all clips in the files.

1. Three.js loads the native GLB using GLTFLoader. Play one AnimationMixer
   action once, clamp at the end, update world matrices and read each indexed
   corner with `getVertexPosition` followed by `matrixWorld`.
2. Blender starts empty at 25 fps, base 1, one metre per unit. Enable only
   the named action across armature and shape keys. Mute other tracks. Read
   evaluated mesh triangles including modifiers in world space. Convert
   Blender (x, y, z) to (x, z, −y). Exclude bone display helpers.
3. Riffglass imports the native file through `meshFile` in a clean project.
4. Freshly import the same GLB in Blender at 25 fps. From frame zero export
   all clips together without edits as GLB with Custom Properties enabled
   and other defaults. Read that file through `meshFile` in another clean project.

Sample every 20 ms from zero through the period inclusive, plus 1 ms before
the end. This covers every authored key. Blender frame zero is time zero.
Split milliseconds divided by 40 into frame and subframe. Use exact seconds
elsewhere. Check the final key before wrapping. In Riffglass disable looping
for this sample with `.loopClip(name, false)` on both reference and readback.
Never shift time, rescale motion or fit transforms.

## Pass criteria

- Require zero Khronos errors on native and returned files. Publish every
  warning. Require one skin, the listed counts, joint names and parent links,
  clip names and durations within 0.01 ms. Require both Chime channels.
  At 500 ms `open` must reach 0.8 within 0.001. Record any lost metadata,
  added tracks, resampling or missing material slots.
- In the unanimated bind pose with zero shape weights, pair oriented triangles
  one to one by positions within 0.01 mm per corner. Allow cyclic corner
  permutations and vertex splits. Reject reversed winding and ambiguous or
  unmatched pairs. Freeze correspondence before sampling.
- For each reading require every coordinate finite, maximum Euclidean error
  ≤1 mm, end-to-start displacement ≤1 mm and some corner moving >10 mm
  from its opening pose. Report median, nearest-rank p95 and maximum in mm,
  worst time, triangle and corner, and both positions. Separate 25 fps frame
  starts from intermediate times and the endpoint. Keep both clip peaks
  separate for Hero.
- Success requires 16/16 passing readings, 658 times and 13,705,536 indexed
  corners per reader. Missing tools or samples mean incomplete. Invalid data
  or exceeded limits fail affected readings. Publish failures, continue
  independent checks and retain interruptions. No retries or substitutions.

## Implementation notes

Reuse the scene sampling pattern in `test/pelagic.test.mjs` with `core.sampleScene`
and `meshBuffers` on the posed mesh. Reuse the Node PNG shim in
`benchmarks/interchange.mjs` and dependency graph traversal in
`benchmarks/interchange-blender.py`. Stream one pose at a time. Before freezing,
test corner reordering, axis conversion, a 1.1 mm displacement, a frozen rig,
swapped clips and disabled morph weights on synthetic data.
