# How much lip roll fits one face?

On the F in “Maybe Bob prefers blue”, Nari’s neutral lip rotation left a
0.843 mm gap. Applying the full −10.65° target intersected 12 triangle
pairs. Letting the builder select −8.65° for the hold left 0.211 mm
without crossing the incisors. The fixed target overshot on this identity.

![Nari's lower lip and upper incisor at three angles](nari-lip-study.png)

The lines cut the native mesh at x = −2.85 mm, a section selected to show
the crossing. The [measurements](nari-lip-study.json) use all triangles
touching the lip influence and the entire upper arch in 3D. The measured
frame is zero-based 29 at 24 fps. The aligned phone spans samples 55,824
through 61,468 at 48 kHz. The calibrated pose comes from the decoded SDK
capture. The other two retain the decoded shape weights, changing only lip
rotation. The script counts triangle pairs with no separating axis at zero
margin, including touching pairs. This single pose cannot establish
natural speech or continuous safety.

## Repeat the measurement

Use the [presenter setup](../../../benchmarks/presenter/README.md#make-your-first-shot).
Only the optional PNG output needs Matplotlib. Run from the checkout root
with a fresh destination.

```sh
export OPENBLAS_NUM_THREADS=1
p=benchmarks/presenter
r="$p/portrait/fixtures/nari"
m=../nari-section
mkdir "$m"
cp "$p/lines/presenter.rg" "$m/"
sed 's/Portrait("mara")/Portrait("nari")/' "$p/lines/mara-a.rg" > "$m/a.rg"
python3 -B "$p/reconstruct.py" "$r/nari.png" "$r/landmarks.json" "$m/identity" --size 512
python3 -B "$p/read.py" "$m/a.rg" "$m/f" --identity "$m/identity" --labiodental --no-player
node --expose-gc --max-old-space-size=1680 "$p/cycles/sample.mjs" . \
  "$m/f/project" Mira 540 960 1 > "$m/f.bin"
python3 -B "$p/cycles/check_clearance.py" "$m/f.bin"
python3 -B "$p/cycles/lip_section.py" "$m/f/project" "$m/f.bin" > "$m/report.json"
# Optional chart
python3 -m pip install matplotlib
python3 -B "$p/cycles/lip_section.py" "$m/f/project" "$m/f.bin" --chart "$m/section.png"
```

The original capture used the [fictional Nari fixture](../../../benchmarks/presenter/portrait/fixtures/nari/),
the stock Flite voice, a 512-pixel texture and the geometry from `d28b6e7`
with the pitch calibration during development. Replaying the capture with
`1fc8468` gave the same SDK pose audit. The separate clearance pass covered
482 intervals on native and subdivided surfaces at 0.01 mm. Across frames
28–30 the native minima were 0.3666, 0.2105 and 0.3981 mm. The report records
SHA-256 hashes of the identity, alignment, take and SDK stream. Different
assets, build versions or voices can change the hashes and geometry.
