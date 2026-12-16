# Do the same presenter frames take less work?

Yes on these two software renders. [Reusing projection and lighting buffers](https://github.com/vaishakh3/riffglass/commit/da2134508ca68cd45ad98061c77f07439f6bf8fc) reduced CPU time for 12 measured frame calls from **199.500 to 149.422 seconds**. Each version drew the same six distinct frames twice. All 24 measured calls and eight warmups matched the per-frame reference, including RGBA bytes and PNG digests. Both stereo WAV digests matched. [Results and input hashes](raster.json)

| Actor | First renderer | Original CPU s | Changed CPU s | Change |
| --- | --- | ---: | ---: | ---: |
| Mira | Original | 42.113 | 29.824 | −29.18% |
| Inés | Original | 46.894 | 35.427 | −24.45% |
| Inés | Changed | 61.391 | 46.245 | −24.67% |
| Mira | Changed | 49.102 | 37.926 | −22.76% |

Each entry sums frames 19, 52 and 104. Each renderer started in a fresh Node process with 1,680 MiB of V8 old space. The driver sampled the five-second film at 432 × 768 with a spatial factor of 2 on each axis and one time sample. It loaded the project, prepared the film, estimated cost, mixed the sound and drew frame zero before measuring the three calls to `framePng`. CPU time includes evaluating the scene, drawing and encoding the PNG. The comparison, forced GC and warmup fall outside those three calls. Across both performers, the draw step accounted for 197.814 → 147.462 seconds.

Preparation **regressed** from 80.520 to 83.415 CPU seconds across the four process starts per version. Mira rose from 32.941 to 38.443 seconds. Including preparation, warmup, explicit GC and verification, the accumulated process CPU time fell from 358.275 to 293.598 seconds. The largest process high-water mark was 1,474.06 → 1,360.96 MiB.

The Linux x64 host exposed an EPYC 7763. The process was pinned to CPU 0 on a busy shared machine. Wall time for the measured frames changed from 998.745 to 790.464 seconds. There are only two orders and two development scenes. Treat the timing as a local profile. A full movie, FFmpeg, Cycles, WebGL, WebGPU, a physical GPU and Three.js need separate comparisons.

## What changed

Opaque triangles reuse projection storage. A transparent face retains its own coordinates until its later draw. Material and texture information shared within a visible part is resolved once. Face orientation, generated tangent frames, sampling and light order still depend on the individual surface. Panel callbacks can make nested visibility queries without losing the original reflected direction. [Regression cases](../../../test/software-raster.test.mjs)

## Repeat the comparison

Start in a full Git clone with Node 24.22.3, lockfile dependencies, Python, NumPy 2.3.5, SciPy 1.17.0, Pillow 13.0.0 and Debian `libflite1`. The performer generator is pinned separately because later rigs have changed. Both rebuilt project directories matched the original inputs byte for byte on this host. Use a scratch folder with room for the inputs and temporary checks, and allow at least 2.4 GiB of available RAM. No movie encoder runs in the timed calls.

```sh
set -eu
out=$(mktemp -d)
mkdir -p "$out"/actor "$out"/sdk "$out"/baseline "$out"/checked/src
git archive 385f42ab8019b50a1dc2b62ab8974f41b9fc9731 bin src package.json package-lock.json benchmarks/presenter | tar -C "$out/actor" -xf -
change=da2134508ca68cd45ad98061c77f07439f6bf8fc
git archive "$change" package.json src benchmarks/presenter/web/movie.mjs | tar -C "$out/sdk" -xf -
for d in actor sdk
do
  ln -s "$PWD/node_modules" "$out/$d/node_modules"
done
cp benchmarks/presenter/compare-portraits.mjs "$out/"
for f in graphics.mjs panels.mjs
do
  git show "$change^:src/$f" > "$out/baseline/$f"
  cp "$out/sdk/src/$f" "$out/checked/src/"
done

export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
p="$out/actor/benchmarks/presenter"
line="Be honest. Would you keep this take, or try one more?"
python3 -B "$p/delivery.py" "$out/keep" --line "$line" --emphasis keep --pause-after take=120
python3 -B "$p/delivery.py" "$out/smile" --emphasis smile --pause-after Mira=100
build_actor() {
  python3 -B "$p/build.py" "$out/$1" --performer "$1" --camera phone --delivery "$2" \
    --refine --native-mouth --native-eyes --independent-cheeks --proportions \
    --handheld --jaw-inertia --mandible --probe --speech "$out/$3"
}
build_actor mira candid smile
build_actor ines casual keep
taskset -c 0 node "$out/compare-portraits.mjs" --sdk "$out/sdk" --projects "$out" --blocks 2 > "$out/run.jsonl"
node benchmarks/presenter/summarize-portraits.mjs "$out/run.jsonl" > "$out/summary.json"
```

Choose an available logical CPU if CPU 0 is unavailable. A short smoke test replaces `--blocks 2` with `--size 108x192 --blocks 1 --actors mira --frames 19`. Only a full default run can feed the [summary tool](../../../benchmarks/presenter/summarize-portraits.mjs). It checks both orders, every reference hash, the process totals and the completion record. Compare `sources`, `projects`, `audio` and `images` with the [recorded summary](raster.json) before comparing times. The local journal includes paths, process identifiers and timestamps. The summary keeps the SHA-256 of the journal for verification. Its hash changes on every run.
