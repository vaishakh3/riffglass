# Vary the front teeth

Closed lips hide the cutting edges. Add `--incisal-wear` to
[reconstruction](PORTRAIT.md) to try one procedural alternative. Four upper
incisors and six lower teeth get unequal edge heights. The lower crowns also
round into the five gaps between the canines. The change tapers off before
the gum line. The tongue, gums, premolars, upper canines, face and animation
controls stay fixed. Each profile has its own identity digest. The variant
records `dentalProfile: incisal-wear/v1` and uses the existing jaw motion.

## Reproduce the comparison

From the checkout root after [setup](README.md#make-your-first-shot), choose
a new parent folder. Bake each profile once and reuse it for both readings.

```sh
set -e
export OPENBLAS_NUM_THREADS=1
p=benchmarks/presenter
ref=$p/portrait/fixtures/mara
m=../mara-teeth
mkdir "$m"
for profile in stock trial; do
  dir=$m/$profile
  mkdir "$dir"
  wear=
  if [ "$profile" = trial ]; then wear=--incisal-wear; fi
  python3 -B "$p/reconstruct.py" "$ref/mara.png" "$ref/landmarks.json" \
    "$dir/identity" --orbital-support --lower-crease $wear
  for t in a b; do
    python3 -B "$p/read.py" "$p/lines/mara-$t.rg" "$dir/$t" --identity "$dir/identity" \
      --short-vowels --labiodental --tongue-lift --no-player
    node --expose-gc --max-old-space-size=1768 "$p/cycles/sample.mjs" . \
      "$dir/$t/project" Mira 720 1280 1 > "$dir/$t.bin"
  done
  python3 -B "$p/validate_portrait.py" "$dir/a/project" "$dir/b/project" \
    --identity "$dir/identity" --capture "$dir/a.bin" --other-capture "$dir/b.bin"
done
for t in a b; do
  python3 -B "$p/check_incisal_wear.py" \
    --stock "$m/stock/identity" "$m/stock/$t/project" "$m/stock/$t.bin" \
    --trial "$m/trial/identity" "$m/trial/$t/project" "$m/trial/$t.bin" > "$m/$t.json"
  python3 -B "$p/cycles/check_clearance.py" "$m/trial/$t.bin"
done
```

The [comparison](check_incisal_wear.py) checks the speech, alignment,
generated source, other models, oral topology, vertex pigments and unchanged
parts of the mouth. Normals, cavity UVs and jaw deltas can follow the changed
tooth positions. A depth pass counts visible samples on the native triangles
at each of 120 frame starts on a 1080 × 1920 grid, before shading and blur.

## Mara with the stock English voice

| Line | Lower teeth, stock → trial | Upper teeth | Tongue | Gum |
| --- | ---: | ---: | ---: | ---: |
| A · Maybe Bob prefers blue. | 40,358 → 27,957 | 177,993 → 172,448 | 12,884 → 29,688 | 29 → 84 |
| B · We were really early. | 46,510 → 29,585 | 217,810 → 210,772 | 13,333 → 35,318 | 0 → 0 |

The largest vertex shifts were 0.358 mm above and 1.196 mm below. All nine
M/B/P seal frames in A covered the oral geometry. Neither reading gained a
single-frame appearance of the teeth as a whole. Considering the lower row
alone, one isolated sample moved from frame 5 to frame 28 in A. The upper
teeth remained visible at both times.

The trial passed the 0.01 mm continuous clearance check over 482 intervals
in A and 421 in B on the native and subdivided surfaces. At A frames 28–30,
the lower lip came within 0.418, 0.258 and 0.488 mm of the upper row.

In matched 720 × 1280 Cycles crops, A frame 21 shows more tongue behind a
less even lower edge. B frame 24 has a narrower grey band below the upper
incisors. The effect is subtle in the full shot. The upper pair still looks
quite uniform. These two frames and the sample counts cannot establish a
viewer preference or reveal the subject’s actual dentition.
