# Lip contacts between displayed frames

If a pose peaks between frames the viewer can miss it, even when every picture in the clip plays correctly. An M in the first read reached a fully closed mouth in the source. Its exported weight at the start or end of a contact fell as low as 0.816 when interpolated from nearby frames. The second line also fell short at all six contact boundaries. Retaining the authored times preserved a seal weight of 1 at all 13 boundaries across both lines.

## Reproduce

Build [Mira and the alternate read](../../../benchmarks/presenter/README.md#try-a-new-line) with the original six-mesh presenter at [952a3ff](https://github.com/vaishakh3/riffglass/tree/952a3ff/benchmarks/presenter). Run the [check](../../../benchmarks/presenter/audit-weights.mjs) from a checkout that supports [motionKeys](../../javascript-api.md).

```sh
node --expose-gc --max-old-space-size=1412 benchmarks/presenter/audit-weights.mjs ../mira
node --expose-gc --max-old-space-size=1412 benchmarks/presenter/audit-weights.mjs ../another-mira
```

The SDK writes two complete animated GLBs from the same project at 648 × 1152. The baseline samples once per 24 fps frame. The other uses `motionKeys: true` at the same frame rate. The additional times are shared by all channels. Both use the same final hold. [Three.js r187](https://github.com/mrdoob/three.js/tree/r187) loads each file through GLTFLoader and evaluates the Face mesh with AnimationMixer. The reference is the live Riffglass timeline evaluated at rational sample times. This test uses the actual speech track and head, plus the complete cast. It compares the seven face weights. It does not measure the distance between teeth or judge speech intelligibility.

| Read | Options | GLB bytes | Time keys including hold | Largest error through frame 119 | Largest error at a displayed frame | Full seals at the distinct contact boundaries |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [Hi](hi-weights.json) | Default | 10,652,352 | 121 | 0.239928 | 0.00000163 | 2/7 |
| Hi | Authored keys | 10,740,652 | 515 | 0.00000282 | 0.00000191 | 7/7 |
| [Be honest](take-weights.json) | Default | 10,652,352 | 121 | 0.246876 | 0.00000199 | 0/6 |
| Be honest | Authored keys | 10,737,064 | 499 | 0.00000321 | 0.00000269 | 6/6 |

The check samples each millisecond in [0, 5 s), every displayed frame and the exact beginning and end of each M, P or B phone. After removing duplicates the reads have 5,087 and 5,085 comparisons. Numbers are maximum absolute differences in unitless shape weights on these times. Both options passed Khronos validation without errors or warnings on all four exports.

**Last frame.** From sample 238,000 through the end at 240,000, both exports hold frame 119. They matched the prescribed hold within 0.000000012. If compared to continuing the live curves, the largest differences over the measured tail are 0.006132 and 0.006802 in both modes. Do not extrapolate the much smaller pre-hold errors to this interval, a different rig, or a full continuous trajectory.

For the precise option the test fails at 0.00002 or greater through frame 119 or at 0.00001 or greater on a closure boundary. This is a regression check designed after observing the stock read. The raw files include hashes, worst times per channel, end behavior, individual contacts and validator notices. The two reads use the same rig and synthetic speaker.
